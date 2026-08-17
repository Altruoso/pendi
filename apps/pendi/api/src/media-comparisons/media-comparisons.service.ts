import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  isComparisonParticipant,
  type AcceptMediaComparisonRequest,
  type BindMediaComparisonRequest,
  type ComparisonMemberKind,
  type ComparisonRole,
  type CreateMediaComparisonRequest,
  type InviteToComparisonRequest,
  type MediaCompanion,
  type MediaCompanionsResponse,
  type MediaComparison,
  type MediaComparisonMember,
  type MediaComparisonMemberProgress,
  type MediaComparisonProgressResponse,
  type TrackedMedia,
  type UpdateMediaComparisonRequest,
} from '@pendi/types';
import {
  ActivityCounterRepository,
  CircleMembershipRepository,
  FriendshipRepository,
  MediaComparisonMemberRepository,
  MediaComparisonRepository,
  TrackedMediaRepository,
  UserBlockRepository,
  UserRepository,
  type MediaComparisonMemberRow,
  type MediaComparisonRow,
} from '@pendi/data';
import { UserResolver } from '../db/user-resolver.service';
import { NotificationsService } from '../notifications/notifications.service';
import { stewardOf } from '../tracker-comparisons/comparison-audience';
import { MediaComparisonFanoutService } from './media-comparison-fanout.service';

const nowIso = (): string => new Date().toISOString();

/**
 * How many members one progress request will read.
 *
 * Fifty, matching the tracker comparison's series cap and the ceiling on a
 * single invite, which puts it well past any circle that exists. Members past
 * the cap are the most recently joined — the earliest rows (starting with the
 * creator, who joins at creation) are the ones kept, so the cut follows the
 * same `joinedAt` order the response is already in and never re-orders it.
 */
const PROGRESS_MEMBER_CAP = 50;

/** How many of those member reads are in flight at once. Each participant costs
 *  two indexed point reads (their own row, and the last capture day), so this is
 *  cheaper per member than the tracker series' — but an uncapped fan-out is
 *  still an uncapped fan-out, and bounded concurrency turns one slow request
 *  into a slow request rather than into a burst. */
const PROGRESS_FANOUT = 6;

/**
 * `items.map(fn)` with at most `limit` in flight, results in order.
 *
 * A twin of the tracker comparison service's, deliberately duplicated rather
 * than shared: the only honest home for it would be a new app-wide util module,
 * and importing it from `tracker-comparisons.service.ts` would drag that whole
 * service — and its tracker/notification dependencies — into this module's
 * graph to borrow twelve lines. `comparison-audience.ts` is the file these two
 * features DO share, and it is about consent, not concurrency.
 */
async function gatherCapped<T, R>(
  limit: number,
  items: readonly T[],
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return out;
}

/**
 * Watching something together — one TITLE two friends, or a circle, agreed to
 * follow side by side, and how far each of them has got.
 *
 * **This is the tracker comparison's consent machinery over a different
 * subject, and it is the SAME machinery rather than a parallel copy of it.**
 * `stewardOf` is imported from `comparison-audience.ts` and the two audience
 * rules — `liveMemberIds`, `visibleMemberIds` — are reached through
 * {@link MediaComparisonFanoutService}, which wraps that same file so the reads
 * and the fan-out can never answer "who is in this" differently; the enums, the
 * member kinds and
 * `isComparisonParticipant` are imported from `@pendi/types`. Everything
 * docs/COMPARISONS.md argues holds here word for word, and the gates are the
 * same three:
 *
 *  1. **You bind only your OWN media row** ({@link requireOwnMedia}), and only
 *     one for THIS comparison's title. That is the gate that, if it leaked,
 *     would turn a shared title into a way to read a stranger's private
 *     playlist by id.
 *  2. **You read only a comparison you are a member of**, and you read its
 *     PROGRESS only once you have accepted.
 *  3. **Membership is not consent — the relationship is.** Every read
 *     re-derives who is still a friend / still in the circle, and who they may
 *     see of it. Nothing is deleted when a relationship ends, so the comparison
 *     goes dormant and comes back intact if it resumes.
 *
 * What is genuinely different from a tracker comparison, and where all the new
 * code is (docs/WATCHING-TOGETHER.md argues each):
 *
 *  - **The title's identity lives on the COMPARISON** — `provider` +
 *    `externalId`, copied flat off the creator's row — so a member's binding is
 *    a pointer into their own library rather than a choice of subject. The
 *    identity is not editable by anyone, ever: {@link update} can reach the
 *    display snapshot and nothing else.
 *  - **Progress is a POSITION, not a series**, so there is no window, no `tz`
 *    and no band. {@link progress} answers where each participant is.
 *  - **Discovery** ({@link companions}) is a surface a tracker comparison has
 *    no analogue of, because a playlist is private and "who else is watching
 *    this" is a question about other people's private data.
 *
 * **Nobody here is ahead or behind.** This is the most rankable shape the
 * comparison family has shipped — the subject is identical by construction, so
 * `furthest` and `watched` sort cleanly across members and the leaderboard
 * writes itself unless it is refused in words. It is refused in
 * {@link progress}, which orders by `joinedAt` and never by position, and in
 * `MediaComparisonMemberProgress`, which argues it for every consumer.
 *
 * Deliberately NOT here: an LLM tool. AI.md requires a manual path for every
 * capability and never requires a tool on top; agreeing to show somebody how
 * far through a story you are is a consent-bearing social act, and the one
 * thing it should stay is deliberate.
 */
@Injectable()
export class MediaComparisonsService {
  constructor(
    private readonly comparisons: MediaComparisonRepository,
    private readonly members: MediaComparisonMemberRepository,
    private readonly friendships: FriendshipRepository,
    private readonly circleMembers: CircleMembershipRepository,
    private readonly tracked: TrackedMediaRepository,
    private readonly counters: ActivityCounterRepository,
    private readonly userResolver: UserResolver,
    private readonly users: UserRepository,
    private readonly blocks: UserBlockRepository,
    private readonly fanout: MediaComparisonFanoutService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  // ── Reads ──────────────────────────────────────────────────────────────────

  /** Every title the caller is currently watching with somebody. A comparison
   *  whose relationship has lapsed is simply absent — dormant, not deleted, and
   *  back in this list the moment the friendship or the circle membership is. */
  async list(userId: string): Promise<MediaComparison[]> {
    const mine = await this.members.listByUser(userId);
    const rows = await this.comparisons.byIds(mine.map((m) => m.comparison));
    const out: MediaComparison[] = [];
    for (const row of rows) {
      const memberRows = await this.members.listByComparison(row.id);
      const live = await this.fanout.liveIds(row, memberRows);
      if (!live.has(userId)) continue;
      out.push(await this.wireOf(row, memberRows, live, userId));
    }
    return out;
  }

  async get(userId: string, id: string): Promise<MediaComparison> {
    const ctx = await this.loadForMember(userId, id);
    return this.toWire(
      ctx.comparison,
      ctx.memberRows,
      ctx.visible,
      userId,
      ctx.steward,
    );
  }

  // ── Starting one ───────────────────────────────────────────────────────────

  /**
   * Start watching a title with somebody, binding your own copy in the same act
   * — a comparison whose creator is not tracking the title does not exist, so
   * the two are one request.
   *
   * **The subject is DERIVED from `mediaId` and never restated by the client.**
   * `mediaKind`, `provider`, `externalId`, `title`, `imageUrl` and `url` are all
   * read off the caller's own bound row, because a request carrying both the row
   * id and the identity would have two sources for one fact and no way to be
   * right when they disagreed.
   *
   * `scope` decides what `audienceId` means, and this method is where that is
   * enforced — the shared schema deliberately ships no `.refine()` (a refinement
   * would make the derived `.omit()`/`.partial()` shapes throw at import, take
   * the API down, and stay invisible to `tsc`), so the rule is code.
   *
   * `inviteAs` says what the people being INVITED join as, one kind for the
   * whole invitation. It does not apply to the CREATOR, who is always a
   * participant — `mediaId` is required and binding it is half of what starting
   * one means, which is what stops a comparison ever existing with nobody having
   * agreed to be seen.
   */
  async create(
    userId: string,
    req: CreateMediaComparisonRequest,
  ): Promise<MediaComparison> {
    const media = await this.requireOwnMedia(userId, req.mediaId);

    const invitees =
      req.scope === 'circle'
        ? await this.circleAudience(userId, req.audienceId)
        : [await this.friendAudience(userId, req.audienceId)];

    const at = nowIso();
    const row = await this.comparisons.createRow({
      owner: userId,
      scope: req.scope,
      // Only a circle has an id to carry: a friend-scope comparison's audience
      // IS its member rows, which is what lets it grow by invitation later.
      ...(req.scope === 'circle' ? { audienceId: req.audienceId } : {}),
      mediaKind: media.kind,
      provider: media.provider,
      externalId: media.externalId,
      ...this.displaySnapshot(media),
      createdAt: at,
    });
    await this.members.add({
      comparison: row.id,
      user: userId,
      media: req.mediaId,
      status: 'accepted',
      role: 'owner',
      // Always, and not from `inviteAs`: see the method doc.
      kind: 'participant',
      joinedAt: at,
    });
    const inviteAs: ComparisonMemberKind = req.inviteAs ?? 'participant';
    for (const invitee of invitees) {
      await this.members.add({
        comparison: row.id,
        user: invitee,
        status: 'pending',
        role: 'member',
        // Recorded on the PENDING row, so what was offered is settled before it
        // is answered — a form reads it to decide whether to ask for a copy,
        // rather than building one that can only be refused.
        kind: inviteAs,
        joinedAt: at,
      });
    }

    const memberRows = await this.members.listByComparison(row.id);
    await this.fanout.changed(row, memberRows, { actor: userId });
    void this.pushInvited(userId, row, invitees, inviteAs);
    return this.reload(row, userId);
  }

  // ── Owning one ─────────────────────────────────────────────────────────────

  /**
   * Refresh the shared DISPLAY of the title — steward only.
   *
   * **The identity is unreachable from here, and that is the point.**
   * `UpdateMediaComparisonRequest` carries no `mediaKind`, `provider` or
   * `externalId`, so there is no body that could repoint this comparison at a
   * different title and retarget every other member's consent at something they
   * never agreed to watch. What is left is the snapshot: a title that was wrong
   * or has since been better romanised, and art the creator's row did not have.
   *
   * Absent leaves the stored value alone; an explicit `null` clears it. The
   * repository stores the null and strips it again on read.
   */
  async update(
    userId: string,
    id: string,
    req: UpdateMediaComparisonRequest,
  ): Promise<MediaComparison> {
    const ctx = await this.loadForMember(userId, id);
    this.requireSteward(ctx, userId);

    const data: Parameters<MediaComparisonRepository['patch']>[1] = {};
    if (req.title !== undefined) {
      const title = req.title.trim();
      if (!title) {
        throw new BadRequestException('Give it the name you know it by.');
      }
      data.title = title;
    }
    if (req.imageUrl !== undefined) {
      // https-only, exactly as `TrackedMediaRepository.track`/`setImage` gate
      // the art they store — and it has to be re-gated HERE, because this is a
      // second door onto an image url that every member's client will put in an
      // href/src. The snapshot taken at creation came through that choke
      // already; a steward's correction does not, so a `javascript:` or `data:`
      // URI would otherwise reach every member of the comparison from a field
      // nobody thinks of as an input. Refused rather than silently dropped:
      // somebody typed this, so telling them is kinder than a no-op.
      if (req.imageUrl !== null && !req.imageUrl.startsWith('https://')) {
        throw new BadRequestException('Cover art needs to be an https link.');
      }
      data.imageUrl = req.imageUrl;
    }
    if (!Object.keys(data).length) {
      return this.toWire(
        ctx.comparison,
        ctx.memberRows,
        ctx.visible,
        userId,
        ctx.steward,
      );
    }
    data.updatedAt = nowIso();

    const updated = (await this.comparisons.patch(id, data)) ?? ctx.comparison;
    await this.fanout.changed(updated, ctx.memberRows, { actor: userId });
    return this.toWire(
      updated,
      ctx.memberRows,
      ctx.visible,
      userId,
      ctx.steward,
    );
  }

  async remove(userId: string, id: string): Promise<void> {
    const ctx = await this.loadForMember(userId, id);
    this.requireSteward(ctx, userId);
    // Member rows first — the comparison row is the only thing that names them.
    await this.members.removeAllForComparison(id);
    await this.comparisons.remove(id);
    // Resolved BEFORE the rows went: once they are gone there is nobody left to
    // work out who needed telling. Blocks are applied here as everywhere else,
    // via the same visible-set filter the reads use.
    const reachable = await this.fanout.visibleIds(userId, ctx.live);
    this.fanout.emitTo(
      [...reachable].filter((uid) => uid !== userId),
      id,
    );
  }

  /**
   * Invite more people. Steward only ({@link stewardOf} — not necessarily the
   * creator), and only from the audience the comparison already has: an accepted
   * friend of theirs, or a fellow member of its circle.
   *
   * An id that does not qualify is skipped in silence rather than refused. A
   * per-id error would answer "does this account exist" and "are these two
   * people friends" for anybody who wanted to ask, which is the same reason a
   * friend request to an unknown address reports success.
   *
   * `inviteAs` covers everybody named in one call, because an invitation is one
   * act; invite twice to add some of each. It only ever lands on a NEW row —
   * somebody already in the comparison is skipped above, so this can never
   * restate what an existing member is.
   */
  async invite(
    userId: string,
    id: string,
    req: InviteToComparisonRequest,
  ): Promise<MediaComparison> {
    const ctx = await this.loadForMember(userId, id);
    this.requireSteward(ctx, userId);
    const already = new Set(ctx.memberRows.map((m) => m.user));

    const at = nowIso();
    const inviteAs: ComparisonMemberKind = req.inviteAs ?? 'participant';
    const added: string[] = [];
    // Same rule as starting one: a blocked pair is not drawn into a shared
    // arrangement about anybody's progress. Skipped in silence with every other
    // id that does not qualify, so it stays non-revealing.
    const blocked = new Set(await this.blocks.blockedEitherWayIds(userId));
    for (const target of new Set(req.userIds)) {
      if (target === userId || already.has(target) || blocked.has(target)) {
        continue;
      }
      const ok =
        ctx.comparison.scope === 'circle'
          ? !!(await this.circleMembers
              .get(ctx.comparison.audienceId ?? '', target)
              .catch(() => null))
          : (await this.friendships.between(userId, target).catch(() => null))
              ?.status === 'accepted';
      if (!ok) continue;
      await this.members.add({
        comparison: id,
        user: target,
        status: 'pending',
        role: 'member',
        kind: inviteAs,
        joinedAt: at,
      });
      added.push(target);
    }

    const memberRows = await this.members.listByComparison(id);
    if (added.length) {
      await this.fanout.changed(ctx.comparison, memberRows, { actor: userId });
      void this.pushInvited(userId, ctx.comparison, added, inviteAs);
    }
    return this.reload(ctx.comparison, userId);
  }

  // ── Being in one ───────────────────────────────────────────────────────────

  /**
   * Accept an invitation to watch a title together.
   *
   * What the body carries decides which kind of member you become, and the
   * pairing against what you were INVITED as is checked HERE rather than by a
   * `.refine()` on {@link AcceptMediaComparisonRequest} — a refinement makes
   * that schema's derived shapes throw at module evaluation, which takes the API
   * down at import and is invisible to `tsc` (see AI.md). The whole table:
   *
   *  - **A copy, whoever you are** — you join as a participant and your progress
   *    on this title is what the others see. Somebody invited to WATCH who sends
   *    one has made the upgrade, which is theirs to make and needs no promotion
   *    step ({@link MediaComparisonMemberRepository.acceptWithMedia} writes the
   *    media and the kind in one statement, so no window exists in which a bound
   *    copy and a watching kind are both true).
   *  - **No copy, invited to watch** — you join as a watcher: you will see how
   *    far the participants have got and show none of your own.
   *  - **No copy, invited to participate** — refused. An empty body must never
   *    quietly convert somebody into a watcher; the arrangement the inviter
   *    offered does not change because a field was missing.
   *
   * That last row also closes the DOWNGRADE, since an already-accepted
   * participant is a participant by this test: asking to stop showing your
   * progress while carrying on reading everyone else's changes the arrangement
   * they agreed to, and the honest exit is {@link leave}.
   *
   * Accepting again settles rather than erroring — with a copy it is a rebind,
   * and a watcher who taps twice is already watching.
   */
  async accept(
    userId: string,
    id: string,
    req: AcceptMediaComparisonRequest,
  ): Promise<MediaComparison> {
    const ctx = await this.loadForMember(userId, id);
    // What they are becoming, which is what the steward is told about below.
    // Read off the BODY, not off the invitation: sending a copy is the upgrade,
    // and it is the only thing that moves anybody's kind.
    const joinedAs: ComparisonMemberKind =
      req.mediaId === undefined ? 'watcher' : 'participant';

    if (req.mediaId !== undefined) {
      await this.requireOwnMedia(userId, req.mediaId, ctx.comparison);
      if (ctx.me.status === 'accepted') {
        return this.bind(userId, id, { mediaId: req.mediaId });
      }
      await this.members.acceptWithMedia(id, userId, req.mediaId, nowIso());
    } else {
      if (isComparisonParticipant(ctx.me.kind)) {
        throw new BadRequestException(
          ctx.me.status === 'accepted'
            ? 'You are already watching this one together. If you would rather stop, you can leave it.'
            : 'Point this at your own copy of the title whenever you are ready.',
        );
      }
      if (ctx.me.status === 'accepted') {
        // Already watching, and nothing in the body asks for anything else.
        return this.reload(ctx.comparison, userId);
      }
      await this.members.acceptWithoutMedia(id, userId, nowIso());
    }

    const memberRows = await this.members.listByComparison(id);
    await this.fanout.changed(ctx.comparison, memberRows, { actor: userId });
    void this.pushJoined(userId, ctx.comparison, ctx.steward, joinedAs);
    return this.reload(ctx.comparison, userId);
  }

  /**
   * Point your member row at your own copy of the title — and, if you were only
   * watching, become a participant in the same act.
   *
   * **There is nothing to CHOOSE here, and that is what makes this different
   * from the tracker comparison's bind.** `tracked_media_unique` is UNIQUE on
   * `(user, provider, externalId)`, so a person has at most one row for a title
   * and the picker this mirrors collapses to a confirmation. The call still
   * exists, and is still validated, for the reason that outlives the
   * convenience: untracking a title and adding it back mints a NEW row id, so a
   * binding can genuinely dangle, and re-binding is the repair.
   *
   * **This is something a MEMBER does, so an unanswered invitation is refused
   * here.** {@link MediaComparisonMemberRepository.bind} writes
   * `kind: 'participant'` in the same statement as the media row, which is right
   * for somebody who is already in and wrong for a PENDING row: that row records
   * what was OFFERED until it is answered, and overwriting it would take the
   * watcher door away from somebody who was invited to watch — converting them
   * into a member whose position is on show without them ever agreeing to be
   * seen. Refusing costs that person nothing, because binding never touches
   * `status`: a pending bind left them exactly as pending as it found them, out
   * of the progress list and out of {@link progress} itself. The one act that
   * settles the arrangement is {@link accept}, and it carries a `mediaId` of its
   * own.
   *
   * Ownership AND the title are re-checked here and not just on accept: the bind
   * is the only thing that decides whose progress the others see, and a row for
   * a different title would quietly make this comparison about two different
   * stories.
   *
   * There is deliberately no inverse, and no shape that could express one —
   * `BindMediaComparisonRequest.mediaId` is required, so "unbind" cannot be
   * spelt. A participant who is done leaves. A participant whose row was DELETED
   * has not downgraded either: their row still says participant, and
   * {@link progress} reports them with nothing to show, which is the truth.
   */
  async bind(
    userId: string,
    id: string,
    req: BindMediaComparisonRequest,
  ): Promise<MediaComparison> {
    const ctx = await this.loadForMember(userId, id);
    if (ctx.me.status !== 'accepted') {
      throw new BadRequestException(
        'Accept the invitation first — your copy can come with it.',
      );
    }
    await this.requireOwnMedia(userId, req.mediaId, ctx.comparison);
    await this.members.bind(id, userId, req.mediaId);

    const memberRows = await this.members.listByComparison(id);
    await this.fanout.changed(ctx.comparison, memberRows, { actor: userId });
    return this.reload(ctx.comparison, userId);
  }

  /** Turn down an invitation. The row goes; there is no `declined` state,
   *  because a record of who said no serves nobody. */
  decline(userId: string, id: string): Promise<void> {
    return this.exit(userId, id);
  }

  /** Step out of one you had accepted. Same act on the same row as declining, so
   *  they share a path — the person who STARTED it is the one it is not open to,
   *  mirroring circles: they delete instead. */
  leave(userId: string, id: string): Promise<void> {
    return this.exit(userId, id);
  }

  private async exit(userId: string, id: string): Promise<void> {
    const ctx = await this.loadForMember(userId, id);
    // Gated on the CREATOR's row rather than on who is currently steward: an
    // heir never asked to look after this, and cornering them into "delete it or
    // stay forever" would be a worse trap than the one stewardship exists to
    // undo. When they go, stewardship simply moves on.
    if (ctx.me.role === 'owner') {
      throw new BadRequestException(
        'You started this one — delete it rather than leaving it behind.',
      );
    }
    await this.members.remove(id, userId);
    const memberRows = await this.members.listByComparison(id);
    // `also` puts the leaver back on the list exactly once: their own devices
    // have to drop the comparison, and they are no longer in the rows.
    await this.fanout.changed(ctx.comparison, memberRows, {
      actor: userId,
      also: [userId],
    });
  }

  // ── Where everybody has got to ─────────────────────────────────────────────

  /**
   * Where each participant is in the title, and who is in the comparison.
   *
   * Only ACCEPTED PARTICIPANTS with a bound copy whom THIS viewer may see are
   * read — live consent, minus anyone on either side of a block with them. A
   * participant who bound their copy and has marked nothing still appears, with
   * `watched: 0` and no `furthest`: they are in the comparison, and leaving them
   * out would read as having left it.
   *
   * A WATCHER is absent from this array entirely. They bound nothing, so they
   * have no position, and their absence is what they accepted rather than a gap
   * to explain. `comparison.members` still carries them, because anybody whose
   * progress is in this is owed the knowledge of who receives it — which is also
   * why the two arrays differ in length and in order and must be joined on
   * `userId`, never zipped by index.
   *
   * **`total` is PER MEMBER and nothing reconciles it.** Each row snapshotted
   * the catalog when it was added, so a season announced since moves only the
   * newer one: one run seen at two moments, not a disagreement to resolve. No
   * comparison-level total is stored or computed, because it would go stale
   * independently of both rows with nobody who owns refreshing it.
   *
   * **THE ORDER IS `joinedAt`, THEN USER ID, AND NEVER POSITION.** Sorting this
   * array by `furthest` or `watched` is a ranking whichever direction it runs.
   * The subject is identical by construction here — unlike a tracker comparison,
   * where `memberCriterion` refuses to convert between members' units — so
   * nothing in the data stops a leaderboard except this line and the refusal
   * `MediaComparisonMemberProgress` publishes to every client.
   *
   * **AND THE SECOND REFUSAL, WHICH THIS METHOD CANNOT ENFORCE EITHER: a
   * member's position PAST THE VIEWER'S OWN IS REVEALED ON ASK, NOT AT REST.**
   * This is the only place `furthest`, `completedAt` and `total` cross the wire,
   * so it is the right place to say what a consumer must not do with them. The
   * server deliberately sends the honest numbers to everyone who consented —
   * withholding them per-viewer would gut the feature, and the whole point is
   * that two people can find out where the other is. What it cannot do is decide
   * WHEN to say them out loud, which is a rendering question, so
   * docs/WATCHING-TOGETHER.md assigns it to the client precisely because the
   * wire shape cannot carry it. A viewer on episode 3 should see that their
   * companion is further along without being shown the number, with the number
   * one deliberate tap away — the courtesy a person extends in conversation. At
   * or behind the viewer's own point there is nothing to protect and everything
   * shows.
   *
   * Two of these fields leak along that axis in a way their names hide, and both
   * are sent anyway because neither can be withheld without destroying it:
   *
   *  - **`completedAt` discloses more than "they finished".** Completion is
   *    gated on the run being closed (`meta.releaseStatus`), so its mere
   *    PRESENCE tells a viewer three episodes in that this story is over and HAS
   *    an ending — a structural spoiler nobody typed.
   *  - **`total` publishes a run length the viewer's own row may not carry**,
   *    arriving from somebody else's snapshot. Learning that the thing you are
   *    four chapters into runs to exactly twelve is a real, if mild, disclosure
   *    about its shape.
   *
   * A surface that prints every number at rest is complete, passes every test in
   * this file, and is wrong.
   */
  async progress(
    userId: string,
    id: string,
  ): Promise<MediaComparisonProgressResponse> {
    const ctx = await this.loadForMember(userId, id);
    if (ctx.me.status !== 'accepted') {
      throw new ForbiddenException(
        'Accept the invitation to see how everyone is getting on.',
      );
    }

    const participants = ctx.memberRows
      .filter(
        (m) =>
          m.status === 'accepted' &&
          // Through the predicate, never `kind === 'participant'`: the column is
          // absent on every row stored without one, and all of those are
          // participants. Comparing the field would drop them from the very list
          // they are the subject of, with nothing for a type checker to notice.
          isComparisonParticipant(m.kind) &&
          m.media &&
          ctx.visible.has(m.user),
      )
      .sort(
        (a, b) =>
          a.joinedAt.localeCompare(b.joinedAt) || a.user.localeCompare(b.user),
      )
      .slice(0, PROGRESS_MEMBER_CAP);

    const progress = await gatherCapped(PROGRESS_FANOUT, participants, (m) =>
      this.readProgress(m.user, m.media as string),
    );

    return {
      comparison: await this.toWire(
        ctx.comparison,
        ctx.memberRows,
        ctx.visible,
        userId,
        ctx.steward,
      ),
      progress,
    };
  }

  /**
   * One participant's position, read from their OWN row and the shared capture
   * table.
   *
   * A row that is GONE — untracked, or untracked and re-added under a new id —
   * leaves the member present with nothing to show, exactly as a deleted tracker
   * leaves a participant with an empty series. Dropping them instead would read
   * as having left, which is the one thing absence must never mean here. A read
   * that FAILED is treated the same way, and unlike the tracker chart there is
   * nothing here that needs to tell the two apart: there is no band, no axis and
   * no vote for either of them to swing, so both answers are simply "nothing to
   * say about them right now".
   *
   * `lastWatchedDay` is not read for a binding that dangles. The capture rows are
   * keyed by the media row's id, so any that survive describe a record the member
   * no longer has — reporting a day for it would put activity against something
   * that is not on their playlist.
   */
  private async readProgress(
    userId: string,
    mediaId: string,
  ): Promise<MediaComparisonMemberProgress> {
    const row = await this.tracked.byId(userId, mediaId).catch(() => null);
    if (!row) return { userId, watched: 0 };

    const marked = row.watchedEpisodes ?? [];
    // `Math.max()` of an empty list is -Infinity, and 0 is a real episode
    // number, so the empty case is branched rather than defaulted: `furthest` is
    // ABSENT when nothing is marked and never 0.
    const furthest = marked.length ? Math.max(...marked) : undefined;
    // Positive only. `meta.episodes` is nullable and unconstrained on the row,
    // and the wire field is `.positive()` — a 0 or a negative there is a bad
    // catalog answer, not a run of no length.
    const total = row.meta?.episodes;
    const lastWatchedDay = await this.counters
      .lastDay(userId, 'media', mediaId)
      .catch(() => undefined);

    return {
      userId,
      // The LENGTH of the set, not its largest entry: people skip and people
      // rewatch, and a largest-entry count would claim every episode below it
      // had been watched.
      watched: marked.length,
      ...(furthest !== undefined ? { furthest } : {}),
      ...(typeof total === 'number' && Number.isInteger(total) && total > 0
        ? { total }
        : {}),
      ...(row.completedAt ? { completedAt: row.completedAt } : {}),
      ...(lastWatchedDay ? { lastWatchedDay } : {}),
    };
  }

  /**
   * Whether a binding still names a copy this person has.
   *
   * The read behind {@link toWire}'s resolved `hasBound`. Untracking a title
   * leaves the membership row's `media` pointer aimed at a row that is gone, and
   * adding the title back mints a NEW id rather than restoring the old one — so
   * "a pointer is stored" and "there is a copy" are two different facts, and
   * only this asks the second one.
   *
   * **It fails OPEN, which is the opposite of {@link readProgress}'s rule and
   * deliberately so.** There, a row that is gone and a read that failed are both
   * "nothing to say about them right now", and neither claims anything. Here
   * `false` is a positive claim — that somebody's copy is not on their playlist
   * — and a database that could not answer is no evidence for it. The
   * repository returns `null` for a row that is not there without throwing, so a
   * throw is infrastructure and nothing else.
   */
  private async bindingLives(
    userId: string,
    mediaId: string,
  ): Promise<boolean> {
    try {
      return (await this.tracked.byId(userId, mediaId)) !== null;
    } catch {
      return true;
    }
  }

  // ── Finding out you are watching the same thing ────────────────────────────

  /**
   * Which of the viewer's friends also have this title and are open to company
   * on it — the step BEFORE any comparison exists.
   *
   * **This is a question about other people's private data, and all four clauses
   * of docs/WATCHING-TOGETHER.md §"Finding each other" are enforced:**
   *
   *  1. **The candidate set is the viewer's ACCEPTED friendships, and nothing
   *     wider.** Built here, from the friendship rows — not "everyone tracking
   *     this" filtered down, so the widest possible answer is a subset of people
   *     the viewer already knows. This clause is the API's because no repository
   *     over `tracked_media` can see a friendship.
   *  2. **Blocks are excluded in both directions, and the read fails CLOSED.**
   *     Also the API's, for the same reason. If the block list cannot be read
   *     the answer is empty, rather than a list computed without it.
   *  3. **Both sides opted in, per title** — enforced inside
   *     {@link TrackedMediaRepository.openCompanions}, which takes the viewer's
   *     own id and answers with an empty list unless their own row for the title
   *     comes back open.
   *  4. **The viewer tracks the title** — falls out of clause 3, since somebody
   *     with no row cannot come back open.
   *
   * **The answer carries no progress and must never grow any.** Where somebody
   * has got to is what a comparison is FOR, and a comparison is accepted before
   * it is read.
   *
   * An empty list is the ordinary answer and the commonest one — nobody is
   * watching this, or nobody has opted in. It is never an error, and a surface
   * meeting one should offer the toggle warmly rather than report a failure.
   */
  async companions(
    userId: string,
    provider: string,
    externalId: string,
  ): Promise<MediaCompanionsResponse> {
    const empty: MediaCompanionsResponse = {
      provider,
      externalId,
      companions: [],
    };
    if (!provider || !externalId) return empty;

    // Clause 2 first, and failing CLOSED: a block list that cannot be read ends
    // the request here rather than letting clause 1 build a candidate set the
    // block filter never got to narrow.
    const blocked = await this.blocks
      .blockedEitherWayIds(userId)
      .catch(() => null);
    if (!blocked) return empty;
    const hidden = new Set(blocked);

    // Clause 1: accepted friendships, and nothing wider.
    const candidates = (await this.friendships.listFor(userId))
      .filter((f) => f.status === 'accepted')
      .map((f) => (f.requester === userId ? f.addressee : f.requester))
      .filter((id) => id !== userId && !hidden.has(id));
    if (!candidates.length) return empty;

    // Clauses 3 and 4 belong to the repository, whose signature is the gate: it
    // cannot answer without being handed an already-consented candidate set.
    const openIds = await this.openCompanionIds(
      provider,
      externalId,
      userId,
      candidates,
    );
    if (!openIds.length) return empty;

    const existing = await this.existingComparisons(
      userId,
      provider,
      externalId,
    );
    const users = await this.userResolver.resolve(openIds);
    const companions: MediaCompanion[] = openIds
      .flatMap((id) => {
        const user = users.get(id);
        if (!user) return [];
        const comparisonId = existing.get(id);
        return [{ user, ...(comparisonId ? { comparisonId } : {}) }];
      })
      .sort((a, b) => a.user.name.localeCompare(b.user.name));

    return { provider, externalId, companions };
  }

  /** Clauses 3 and 4, failing closed on an unreadable playlist exactly as the
   *  block read does — an outage must not turn "we cannot tell" into a list. */
  private async openCompanionIds(
    provider: string,
    externalId: string,
    viewerId: string,
    candidates: string[],
  ): Promise<string[]> {
    return this.tracked
      .openCompanions(provider, externalId, viewerId, candidates)
      .catch(() => []);
  }

  /**
   * For each friend, a comparison about this title the viewer could open — so a
   * discovery surface offers "open" rather than inviting somebody twice.
   *
   * **Read from the VIEWER's own memberships, not from
   * {@link MediaComparisonRepository.listByTitle}.** The two compute the same
   * intersection — same set, and both underlying reads order by `createdAt ASC`,
   * so even the older-wins tie-break below is identical — and `listByTitle` is
   * the route docs/WATCHING-TOGETHER.md names for it. But it returns every
   * comparison about the title across the whole deployment: for a popular one
   * that is a large read whose only purpose is to be thrown away down to the
   * handful the viewer is in. Starting from `listByUser` is bounded by the
   * viewer's own comparisons, uses the index that leads with `user`, and never
   * loads a row about people they have nothing to do with.
   *
   * **The consequence, stated because it is invisible from here and costs
   * something real:** this was `listByTitle`'s only intended production caller,
   * so the method now has none, and `media_comparison_title` (schema.ts) is an
   * index maintained on every write to serve a read nobody performs. That is the
   * exact cost WATCHING-TOGETHER.md refuses one bullet later, when it declines a
   * narrow `media_comparison_member_user` for indexing a prefix of a composite
   * "and being maintained on every write for nothing".
   *
   * Two statements in that document are therefore now false — §Storage's
   * justification of the index, and "Dedupe is the service's job, through
   * `listByTitle` intersected with the caller's own membership". Both the doc and
   * the schema are foundation territory, so this track did not edit either; it is
   * raised in the hand-off. Whoever reconciles it should decide between dropping
   * the index and the method, or keeping them for a future read that genuinely
   * starts from a title — not leave the doc describing a path the code stopped
   * taking.
   *
   * The viewer's own row must be ACCEPTED. A comparison they were invited to and
   * have not answered is deliberately absent, which is what `MediaCompanion`
   * publishes: there is nothing to "open" until they have said yes, and the
   * invitation is answered somewhere else. The other side may be pending —
   * that is exactly the case this field exists to stop being invited again.
   *
   * Consent is re-derived here like everywhere else: a comparison whose
   * relationship has lapsed is not offered, and a companion hidden by a block
   * cannot be reached (they are already out of the candidate list) .
   */
  private async existingComparisons(
    userId: string,
    provider: string,
    externalId: string,
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const mine = await this.members.listByUser(userId);
    const accepted = mine.filter((m) => m.status === 'accepted');
    if (!accepted.length) return out;
    const rows = await this.comparisons.byIds(
      accepted.map((m) => m.comparison),
    );
    for (const row of rows) {
      if (row.provider !== provider || row.externalId !== externalId) continue;
      const memberRows = await this.members.listByComparison(row.id);
      const live = await this.fanout.liveIds(row, memberRows);
      if (!live.has(userId)) continue;
      const visible = await this.fanout.visibleIds(userId, live);
      for (const m of memberRows) {
        if (m.user === userId || !visible.has(m.user)) continue;
        // First one wins, and `byIds` orders by `createdAt` — so two
        // comparisons with the same person about the same title resolve to the
        // older, which is the one they have been using.
        if (!out.has(m.user)) out.set(m.user, row.id);
      }
    }
    return out;
  }

  // ── Consent ────────────────────────────────────────────────────────────────

  /**
   * Load a comparison for somebody who must be in it, with both audiences and
   * the current steward already resolved.
   *
   * A caller who is not a member, a comparison that does not exist, and a member
   * whose relationship has lapsed all get the SAME "not found" — the first
   * because a comparison they are not in is none of their business, the second
   * because saying "no such id" to one caller and "not yours" to another is how
   * an id becomes an oracle, and the third because a dormant comparison is
   * genuinely not there for them until the friendship or the circle membership
   * comes back.
   *
   * A block does NOT cost somebody their membership: `live` still contains them,
   * so they keep the comparison and everyone else in it. What they lose is the
   * other party, and that is `visible`'s job.
   */
  private async loadForMember(
    userId: string,
    id: string,
  ): Promise<MediaComparisonContext> {
    const comparison = await this.comparisons.byId(id);
    if (!comparison) throw new NotFoundException('No such comparison');
    const memberRows = await this.members.listByComparison(id);
    const me = memberRows.find((m) => m.user === userId);
    if (!me) throw new NotFoundException('No such comparison');
    const live = await this.fanout.liveIds(comparison, memberRows);
    if (!live.has(userId)) throw new NotFoundException('No such comparison');
    const visible = await this.fanout.visibleIds(userId, live);
    return {
      comparison,
      memberRows,
      me,
      live,
      visible,
      steward: stewardOf(comparison, memberRows, live),
    };
  }

  /** Read a comparison back for one viewer after a write. */
  private async reload(
    comparison: MediaComparisonRow,
    viewerId: string,
  ): Promise<MediaComparison> {
    const memberRows = await this.members.listByComparison(comparison.id);
    const live = await this.fanout.liveIds(comparison, memberRows);
    return this.wireOf(comparison, memberRows, live, viewerId);
  }

  private async wireOf(
    comparison: MediaComparisonRow,
    memberRows: MediaComparisonMemberRow[],
    live: Set<string>,
    viewerId: string,
  ): Promise<MediaComparison> {
    const visible = await this.fanout.visibleIds(viewerId, live);
    return this.toWire(
      comparison,
      memberRows,
      visible,
      viewerId,
      stewardOf(comparison, memberRows, live),
    );
  }

  /** Refreshing the display and inviting belong to whoever currently looks after
   *  the comparison — see {@link stewardOf} for why that is not always the
   *  person who started it. */
  private requireSteward(ctx: MediaComparisonContext, userId: string): void {
    if (ctx.steward !== userId) {
      throw new ForbiddenException(
        'Whoever looks after this one changes its details.',
      );
    }
  }

  /**
   * The single gate that keeps this feature from being a way to read somebody
   * else's playlist: a `tracked_media` id only means anything when the caller
   * owns it. `TrackedMediaRepository.byId` is scoped by user, so a row that is
   * not theirs is indistinguishable from one that does not exist.
   *
   * **When a comparison is given, the TITLE is checked too, and that second half
   * is not optional.** Ownership alone would let a member bind their copy of
   * something else entirely — the comparison would then be about two different
   * stories, and every other member's `progress` entry would be answering a
   * question nobody asked. `(provider, externalId)` is the identity, and neither
   * half of it identifies anything alone, so both are compared.
   *
   * It is deliberately NOT given on {@link create}, where there is no comparison
   * yet and the row IS what decides the title.
   */
  private async requireOwnMedia(
    userId: string,
    mediaId: string,
    comparison?: Pick<MediaComparisonRow, 'provider' | 'externalId'>,
  ): Promise<TrackedMedia> {
    const row = await this.tracked.byId(userId, mediaId);
    if (!row) {
      throw new BadRequestException(
        'Pick the copy of this on your own playlist.',
      );
    }
    if (
      comparison &&
      (row.provider !== comparison.provider ||
        row.externalId !== comparison.externalId)
    ) {
      throw new BadRequestException(
        'That is a different title from the one this is about.',
      );
    }
    return row;
  }

  /**
   * The shared display, snapshotted off the creator's own row.
   *
   * **`imageUrl` is the STORED column and never a resolved one.** A member's
   * custom cover is a `library_item` they own, linked through
   * `TrackedMedia.coverItemId` and resolved into `imageUrl` at the WIRE layer —
   * so snapshotting a wire row here would publish one person's private library
   * asset to everybody in the comparison. `TrackedMediaRepository.byId` returns
   * the stored row and `LibraryService.withCover` is what resolves; this reads
   * the former, which is the whole reason it does not go through the latter.
   */
  private displaySnapshot(
    media: TrackedMedia,
  ): Pick<MediaComparisonRow, 'title' | 'imageUrl' | 'url'> {
    return {
      title: media.title,
      ...(media.imageUrl ? { imageUrl: media.imageUrl } : {}),
      ...(media.url ? { url: media.url } : {}),
    };
  }

  /** Which accepted friend a friend-scope comparison is being started with. */
  private async friendAudience(
    userId: string,
    audienceId: string,
  ): Promise<string> {
    if (audienceId === userId) {
      throw new BadRequestException(
        'Watching together needs somebody else in it too.',
      );
    }
    const edge = await this.friendships.between(userId, audienceId);
    // Deliberately the same answer whether they are not a friend, have not
    // accepted yet, or have no account: none of those is anybody's business.
    if (edge?.status !== 'accepted') {
      throw new BadRequestException(
        'You can watch things with people you are already friends with.',
      );
    }
    // Blocking severs the friendship, so this is normally unreachable — but
    // `ModerationService.block` swallows a failed sever, and a surviving edge
    // must not become a way to start a shared arrangement with somebody you
    // blocked. Same message, so it still reveals nothing.
    if (await this.isBlockedWith(userId, audienceId)) {
      throw new BadRequestException(
        'You can watch things with people you are already friends with.',
      );
    }
    return audienceId;
  }

  /**
   * Everyone else in a circle the caller is actually in, minus anyone on either
   * side of a block with them.
   *
   * Suppressing the push alone would not be enough: without this the invitation
   * ROW still lands, so a blocked person finds a pending arrangement about the
   * blocker's progress sitting in their list. The filter is symmetric, so
   * nothing here answers "do these two have a block".
   */
  private async circleAudience(
    userId: string,
    audienceId: string,
  ): Promise<string[]> {
    const mine = await this.circleMembers.get(audienceId, userId);
    if (!mine) {
      throw new BadRequestException(
        'You can start this in a circle you are part of.',
      );
    }
    const blocked = new Set(await this.blocks.blockedEitherWayIds(userId));
    return (await this.circleMembers.listByCircle(audienceId))
      .map((m) => m.user)
      .filter((uid) => uid !== userId && !blocked.has(uid));
  }

  /** Whether a block stands between these two, in either direction. */
  private async isBlockedWith(
    userId: string,
    otherId: string,
  ): Promise<boolean> {
    const blocked = await this.blocks
      .blockedEitherWayIds(userId)
      .catch(() => [otherId]);
    return blocked.includes(otherId);
  }

  // ── Wire shape ─────────────────────────────────────────────────────────────

  /**
   * The comparison as THIS viewer may see it — the same three projections the
   * tracker comparison makes, for the same reasons, over a different subject.
   *
   * Members the viewer may not see are absent, whether because their consent
   * lapsed (dormant, not removed) or because a block stands between the two of
   * them. Nobody is told which.
   *
   * `mediaId` is filled in on the viewer's OWN row only. Another member's media
   * id addresses a record in their private playlist, and handing it out would
   * turn a shared title into a handle on the library behind it; everyone else's
   * row carries `hasBound` and nothing more.
   *
   * **And the viewer's own binding is RESOLVED, not merely reported.** A member
   * row keeps its `media` pointer when the copy behind it is untracked — the
   * dangle docs/WATCHING-TOGETHER.md describes, and the state
   * `BindMediaComparisonRequest` exists to repair — so a stored pointer is not
   * the same fact as a copy on the playlist. Reporting the column would tell
   * somebody their binding is fine while it names a row that is gone, and hide
   * the one repair only they can make. So their own row is read: `hasBound`
   * false and no `mediaId` when the pointer no longer resolves.
   *
   * **Only their own**, and that asymmetry is a cost decision stated rather than
   * hidden. Resolving everybody's would put a point read per member on every
   * comparison read including `list`, to draw a distinction on other people's
   * rows that the viewer cannot act on — you can only re-bind your own copy.
   * So a member whose copy is gone still reads as `hasBound: true` to everyone
   * else, which `MediaComparisonMember` documents as "has not started" rather
   * than "does not have this on their playlist". That remainder is written down
   * in docs/WATCHING-TOGETHER.md; it is not closed here.
   *
   * `kind` is expressly NOT confined that way, and must not be. Anybody whose
   * progress is in this is owed the knowledge of who receives it, and a watcher
   * the participants cannot pick out is the exact shape this feature exists to
   * avoid. It is normalised through {@link isComparisonParticipant} on the way
   * out, because the stored column is absent on rows written without one and the
   * wire field has no absent case for two clients to read differently.
   *
   * And the two fields that say who may ACT are split. `owner` carries the
   * stored CREATOR — a historical fact, constant whoever is asking, so it
   * supports no inference about who is currently present. `role: 'owner'`
   * carries stewardship and **only ever on the viewer's OWN row**: marking a
   * visible steward who is somebody else would let an accepted viewer who sees
   * no `role: 'owner'` anywhere deduce that the steward is live, accepted and
   * hidden from them — which can only mean a block. Confining the flag makes its
   * absence mean the same thing for everybody.
   *
   * This split IS the published contract, not an implementation detail of it:
   * `MediaComparison.owner`, `ComparisonRole` and `MediaComparisonMember` each
   * state it from the consumer's side.
   */
  private async toWire(
    row: MediaComparisonRow,
    memberRows: readonly MediaComparisonMemberRow[],
    visible: ReadonlySet<string>,
    viewerId: string,
    steward: string,
  ): Promise<MediaComparison> {
    const shown = memberRows.filter((m) => visible.has(m.user));
    const users = await this.userResolver.resolve(shown.map((m) => m.user));
    // One read per call to this method at most, and only when the viewer has a
    // pointer to check — so `list` pays one per comparison, not one per member.
    const myMedia = shown.find((m) => m.user === viewerId)?.media;
    const mineLives = myMedia
      ? await this.bindingLives(viewerId, myMedia)
      : false;
    const members: MediaComparisonMember[] = shown
      .flatMap((m) => {
        const user = users.get(m.user);
        if (!user) return [];
        return [
          {
            user,
            status: m.status,
            kind: (isComparisonParticipant(m.kind)
              ? 'participant'
              : 'watcher') as ComparisonMemberKind,
            role: (m.user === viewerId && m.user === steward
              ? 'owner'
              : 'member') as ComparisonRole,
            joinedAt: m.joinedAt,
            hasBound: m.user === viewerId ? mineLives : !!m.media,
            ...(m.user === viewerId && m.media && mineLives
              ? { mediaId: m.media }
              : {}),
          },
        ];
      })
      // Viewer-independent order: sorting stewardship to the top would move the
      // viewer's own row around depending on who they are. Ties break by display
      // NAME here and by USER ID in `progress` — which is exactly why the two
      // arrays must be joined on `userId` and never zipped.
      .sort(
        (a, b) =>
          a.joinedAt.localeCompare(b.joinedAt) ||
          a.user.name.localeCompare(b.user.name),
      );
    return {
      id: row.id,
      scope: row.scope,
      ...(row.audienceId ? { audienceId: row.audienceId } : {}),
      owner: row.owner,
      mediaKind: row.mediaKind,
      provider: row.provider,
      externalId: row.externalId,
      title: row.title,
      ...(row.imageUrl ? { imageUrl: row.imageUrl } : {}),
      ...(row.url ? { url: row.url } : {}),
      createdAt: row.createdAt,
      ...(row.updatedAt ? { updatedAt: row.updatedAt } : {}),
      members,
    };
  }

  // ── Notifications ──────────────────────────────────────────────────────────

  /**
   * Somebody was invited to watch a title with someone. One person reaching out
   * to another about a thing they both do — so it rides the `comparisons`
   * category, which is on by default for the same reason friend requests are.
   *
   * Per-category prefs and quiet hours are the notifications service's job and
   * are not re-implemented here. **Blocks are NOT** — that layer states plainly
   * that it does not know the social graph and that callers hand it an
   * already-filtered recipient set, so the filter below is the only thing
   * standing between a blocked pair and a push. It is not redundant with
   * anything; deleting it starts sending these to people who blocked the sender.
   *
   * Best-effort by contract: a push that cannot be sent never fails the
   * invitation that prompted it.
   *
   * **`kind: 'mediaComparison'` carries the comparison's id, and the pairing is
   * the whole contract.** `PushNotificationData.kind` is a closed enum in
   * `@pendi/types` whose `comparison` value resolves `entityId` against the
   * TRACKER comparison table (`/social/compare/<entityId>`); `mediaComparison`
   * is the separate value that resolves it against THIS one, tapping through to
   * `/social/watch/<entityId>` in all three routers. Sending the id under the
   * wrong kind would deep-link every invitation into a lookup against the wrong
   * rows, which is why the id was withheld until this value existed.
   *
   * So the two must move together, and a future edit must not separate them:
   * the kind without the id lands on the `/social` fallback — the people-only
   * tab, with the invitation nowhere in sight, since watching-together is not
   * surfaced on that root — and the id without the kind addresses the wrong
   * table. `media-comparisons.service.spec.ts` pins the pair.
   *
   * `invitedAs` is what everybody on this list was offered — one kind per
   * invitation, so one body. It has to be read: telling somebody invited to
   * WATCH to go and bind a copy invents a task they do not have and
   * misdescribes what they are being asked for, which is the one thing an
   * invitation must get right.
   */
  private async pushInvited(
    actorId: string,
    row: MediaComparisonRow,
    recipientIds: readonly string[],
    invitedAs: ComparisonMemberKind,
  ): Promise<void> {
    if (!this.notifications || !recipientIds.length) return;
    try {
      const blocked = new Set(await this.blocks.blockedEitherWayIds(actorId));
      const recipients = recipientIds.filter(
        (id) => id !== actorId && !blocked.has(id),
      );
      if (!recipients.length) return;
      const who = (await this.users.publicById(actorId))?.name || 'Someone';
      await this.notifications.notifyUsers(
        recipients,
        {
          title: `${who} would like to watch ${row.title} with you`,
          body: isComparisonParticipant(invitedAs)
            ? 'Share where you are up to whenever you are ready.'
            : 'Nothing of yours to share — you would just be seeing how it goes.',
          data: {
            kind: 'mediaComparison',
            actorId,
            entityId: row.id,
            collapseKey: `media-comparison-invite-${row.id}`,
          },
        },
        'comparisons',
      );
    } catch {
      /* best-effort */
    }
  }

  /**
   * Tell whoever looks after it that somebody joined — the current steward, not
   * the stored creator, so the notice reaches a person who can still open the
   * thing it is about. Nothing else notifies: a friend marking an episode is
   * something to find when you look, not a buzz.
   *
   * `joinedAs` is what they became, so the notice describes what actually
   * happened: a participant's position starts appearing, and a watcher's does
   * not. Promising a steward somebody to follow along with who is never going to
   * appear is both false and a small unkindness to the person who only offered
   * to watch.
   *
   * The block filter, and the `kind`/`entityId` pairing, are load-bearing for
   * the same reasons as {@link pushInvited}'s.
   */
  private async pushJoined(
    actorId: string,
    row: MediaComparisonRow,
    steward: string,
    joinedAs: ComparisonMemberKind,
  ): Promise<void> {
    if (!this.notifications || steward === actorId) return;
    try {
      const blocked = new Set(await this.blocks.blockedEitherWayIds(actorId));
      if (blocked.has(steward)) return;
      const who = (await this.users.publicById(actorId))?.name || 'Someone';
      await this.notifications.notifyUsers(
        [steward],
        {
          title: `${who} is watching ${row.title} with you`,
          body: isComparisonParticipant(joinedAs)
            ? 'You will see how far along they are now.'
            : 'They are following along now.',
          data: {
            kind: 'mediaComparison',
            actorId,
            entityId: row.id,
            collapseKey: `media-comparison-joined-${row.id}-${actorId}`,
          },
        },
        'comparisons',
      );
    } catch {
      /* best-effort */
    }
  }
}

/** A comparison loaded for one person, with both audiences resolved. `live` is
 *  who is in it at all; `visible` is who THIS person may see of them. */
interface MediaComparisonContext {
  comparison: MediaComparisonRow;
  memberRows: MediaComparisonMemberRow[];
  me: MediaComparisonMemberRow;
  live: Set<string>;
  visible: Set<string>;
  steward: string;
}
