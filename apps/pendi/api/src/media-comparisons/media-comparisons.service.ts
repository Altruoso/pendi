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

/** Members past the cap are the most recently joined: the cut follows the same
 *  `joinedAt` order the response is already in, and never re-orders it. */
const PROGRESS_MEMBER_CAP = 50;

const PROGRESS_FANOUT = 6;

/**
 * `items.map(fn)` with at most `limit` in flight, results in order.
 *
 * A twin of the tracker comparison service's, deliberately duplicated rather
 * than shared: importing it from `tracker-comparisons.service.ts` would drag
 * that whole service and its dependencies into this module's graph to borrow
 * twelve lines.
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
 * follow side by side, and how far each of them has got. Argued in
 * docs/WATCHING-TOGETHER.md; the consent rules it inherits are
 * docs/COMPARISONS.md's, reached through `comparison-audience.ts` and
 * {@link MediaComparisonFanoutService} rather than restated, so the reads and
 * the fan-out can never answer "who is in this" differently.
 *
 * **Membership is not consent — the relationship is.** Every read re-derives
 * who is still a friend / still in the circle. Nothing is deleted when one ends,
 * so the comparison goes dormant and comes back intact.
 *
 * Deliberately NOT here: an LLM tool. Agreeing to show somebody how far through
 * a story you are is a consent-bearing social act, and the one thing it should
 * stay is deliberate.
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

  /** A comparison whose relationship has lapsed is simply absent — dormant, not
   *  deleted, and back the moment the friendship or circle membership is. */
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

  /**
   * **The subject is DERIVED from `mediaId` and never restated by the client** —
   * a request carrying both the row id and the identity would have two sources
   * for one fact and no way to be right when they disagreed.
   *
   * The `scope`/`audienceId` pairing is enforced HERE because the shared schema
   * ships no `.refine()`: a refinement makes its derived `.omit()`/`.partial()`
   * shapes throw at import, taking the API down invisibly to `tsc` (AI.md).
   *
   * `inviteAs` does not apply to the CREATOR, who is always a participant, which
   * stops a comparison ever existing with nobody having agreed to be seen.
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
      // A friend-scope comparison's audience IS its member rows, which is what
      // lets it grow by invitation later.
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
        // On the PENDING row, so what was offered is settled before it is
        // answered and a form knows whether to ask for a copy.
        kind: inviteAs,
        joinedAt: at,
      });
    }

    const memberRows = await this.members.listByComparison(row.id);
    await this.fanout.changed(row, memberRows, { actor: userId });
    void this.pushInvited(userId, row, invitees, inviteAs);
    return this.reload(row, userId);
  }

  /**
   * Refresh the shared DISPLAY of the title — steward only.
   *
   * **The title's IDENTITY is unreachable from here, and that is the point.**
   * `UpdateMediaComparisonRequest` carries no `mediaKind`, `provider` or
   * `externalId`, so no body can repoint this comparison at a different title
   * and retarget every other member's consent at something they never agreed to
   * watch.
   *
   * Absent leaves the stored value alone; an explicit `null` clears it.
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
      // Re-gated HERE because this is a SECOND door onto a url every member's
      // client puts in an href/src: the snapshot taken at creation came through
      // `TrackedMediaRepository`'s https check, a steward's correction does not,
      // and a `javascript:` or `data:` URI would otherwise reach the whole
      // comparison from a field nobody thinks of as an input.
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
    // `ctx.live` was resolved BEFORE the rows went: once they are gone there is
    // nobody left to work out who needed telling.
    const reachable = await this.fanout.visibleIds(userId, ctx.live);
    this.fanout.emitTo(
      [...reachable].filter((uid) => uid !== userId),
      id,
    );
  }

  /**
   * Invite more people — steward only, and only from the audience the comparison
   * already has: an accepted friend of theirs, or a fellow member of its circle.
   *
   * An id that does not qualify is skipped in SILENCE rather than refused. A
   * per-id error would answer "does this account exist" and "are these two
   * friends" for anybody who wanted to ask.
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
    // A blocked pair is not drawn into a shared arrangement about anybody's
    // progress — skipped silently with every other id that does not qualify.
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

  /**
   * The BODY decides which kind of member you become: a copy makes you a
   * participant whatever you were invited as, and no copy keeps a watcher
   * watching. **No copy while invited to PARTICIPATE is refused** — an empty body
   * must never quietly convert somebody into a watcher, and the same test closes
   * the downgrade, since withdrawing your own progress while reading everybody
   * else's changes what they agreed to. The honest exit is {@link leave}.
   */
  async accept(
    userId: string,
    id: string,
    req: AcceptMediaComparisonRequest,
  ): Promise<MediaComparison> {
    const ctx = await this.loadForMember(userId, id);
    // Off the BODY, not off the invitation: sending a copy is the upgrade, and
    // it is the only thing that moves anybody's kind.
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
   * Point your member row at your own copy, becoming a participant in the same
   * act. Untracking a title and adding it back mints a NEW row id, so a binding
   * can dangle and re-binding is the repair. No inverse, deliberately: a
   * participant who is done leaves.
   *
   * **An unanswered invitation is refused here**, because
   * {@link MediaComparisonMemberRepository.bind} writes `kind: 'participant'` in
   * the same statement as the media row — right for somebody already in, and on a
   * PENDING row it would take the watcher door away from somebody invited to
   * watch, putting their position on show without them agreeing to be seen.
   *
   * Ownership AND the title are re-checked here, not only on accept: the bind
   * decides whose progress the others see, and a row for a different title would
   * quietly make this comparison about two stories.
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

  /** The row goes; there is no `declined` state, because a record of who said no
   *  serves nobody. */
  decline(userId: string, id: string): Promise<void> {
    return this.exit(userId, id);
  }

  leave(userId: string, id: string): Promise<void> {
    return this.exit(userId, id);
  }

  private async exit(userId: string, id: string): Promise<void> {
    const ctx = await this.loadForMember(userId, id);
    // Gated on the CREATOR's row rather than on who is currently steward: an
    // heir never asked to look after this, and cornering them into "delete it or
    // stay forever" would be a worse trap than the one stewardship undoes.
    if (ctx.me.role === 'owner') {
      throw new BadRequestException(
        'You started this one — delete it rather than leaving it behind.',
      );
    }
    await this.members.remove(id, userId);
    const memberRows = await this.members.listByComparison(id);
    // `also` puts the leaver back on the list: their own devices have to drop
    // the comparison, and they are no longer in the rows.
    await this.fanout.changed(ctx.comparison, memberRows, {
      actor: userId,
      also: [userId],
    });
  }

  /**
   * Where each participant is in the title, and who is in the comparison.
   *
   * A participant who bound their copy and marked nothing still appears with
   * `watched: 0` — leaving them out would read as having left. A WATCHER is
   * absent entirely but still carried on `comparison.members`, so the two arrays
   * differ in length AND order and must be joined on `userId`, never zipped.
   *
   * **`total` is PER MEMBER and nothing reconciles it:** each row snapshotted the
   * catalog when it was added, so a season announced since moves only the newer.
   *
   * **THE ORDER IS `joinedAt`, THEN USER ID, AND NEVER POSITION.** The subject is
   * identical by construction here, unlike a tracker comparison, so nothing in
   * the data stops a leaderboard except this line.
   *
   * **And a refusal this method cannot enforce: a position PAST THE VIEWER'S OWN
   * is revealed on ask, not at rest** — a rendering question
   * docs/WATCHING-TOGETHER.md assigns to the client, because withholding the
   * numbers per-viewer would gut the feature. Two fields leak along that axis in
   * a way their names hide: `completedAt` is gated on the run being CLOSED, so
   * its mere presence tells a viewer three episodes in that the story has an
   * ending, and `total` publishes a run length the viewer's own row may not
   * carry.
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
          // The predicate, never `kind === 'participant'` — the stored column is
          // absent on legacy rows and all of those are participants.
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
   * A row that is GONE leaves the member present with nothing to show; dropping
   * them would read as having left, which is the one thing absence must never
   * mean here. A read that FAILED is treated the same way — both are "nothing to
   * say right now", and there is no band or axis for the difference to swing.
   *
   * `lastWatchedDay` is not read for a dangling binding: the capture rows are
   * keyed by the media row's id, so any that survive describe a record the member
   * no longer has.
   */
  private async readProgress(
    userId: string,
    mediaId: string,
  ): Promise<MediaComparisonMemberProgress> {
    const row = await this.tracked.byId(userId, mediaId).catch(() => null);
    if (!row) return { userId, watched: 0 };

    const marked = row.watchedEpisodes ?? [];
    // `Math.max()` of an empty list is -Infinity, and 0 is a real episode
    // number, so the empty case is branched rather than defaulted.
    const furthest = marked.length ? Math.max(...marked) : undefined;
    // Unconstrained on the row; the wire field is `.positive()`, and a 0 or a
    // negative here is a bad catalog answer rather than a run of no length.
    const total = row.meta?.episodes;
    const lastWatchedDay = await this.counters
      .lastDay(userId, 'media', mediaId)
      .catch(() => undefined);

    return {
      userId,
      // The LENGTH of the set, not its largest entry: people skip, and a
      // largest-entry count would claim every episode below it was watched.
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
   * Whether a binding still names a copy this person has — "a pointer is stored"
   * and "there is a copy" are two different facts, and only this asks the second.
   *
   * **It fails OPEN, the opposite of {@link readProgress}'s rule and
   * deliberately so:** `false` here is a positive claim that somebody's copy is
   * off their playlist, and a database that could not answer is no evidence for
   * it. The repository returns `null` for a missing row without throwing, so a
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

  /**
   * Which of the viewer's friends also have this title and are open to company on
   * it — a question about other people's private data. All four clauses of
   * docs/WATCHING-TOGETHER.md §"Finding each other" are enforced: the first two
   * here, because no repository over `tracked_media` can see a friendship, and
   * the rest inside {@link TrackedMediaRepository.openCompanions}.
   *
   * **The answer carries no progress and must never grow any.** Where somebody
   * has got to is what a comparison is FOR, and a comparison is accepted first.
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

    // Clause 2 first, failing CLOSED: a block list that cannot be read ends the
    // request rather than letting clause 1 build a set nothing narrows.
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
    // cannot answer without an already-consented candidate set.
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
   * **From the VIEWER's own memberships, not
   * {@link MediaComparisonRepository.listByTitle}**, which computes the same
   * intersection but loads every comparison about the title across the whole
   * deployment to throw all but a handful away.
   *
   * NOTE: that leaves `listByTitle` with no production caller and
   * `media_comparison_title` maintained for nobody — docs/WATCHING-TOGETHER.md
   * §Storage still describes the path the code stopped taking.
   *
   * The viewer's own row must be ACCEPTED; the OTHER side may be pending, which
   * is exactly the case this field exists to stop being invited again.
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
        // `byIds` orders by `createdAt`, so two comparisons with the same person
        // about the same title resolve to the older — the one in use.
        if (!out.has(m.user)) out.set(m.user, row.id);
      }
    }
    return out;
  }

  /**
   * Load a comparison for somebody who must be in it, with both audiences and
   * the current steward already resolved.
   *
   * A non-member, a comparison that does not exist, and a member whose
   * relationship has lapsed all get the SAME "not found": saying "no such id" to
   * one caller and "not yours" to another is how an id becomes an oracle.
   *
   * A block does NOT cost somebody their membership — `live` still contains
   * them. What they lose is the other party, and that is `visible`'s job.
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

  /** Whoever currently looks after it — {@link stewardOf}, not always the person
   *  who started it. */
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
   * **When a comparison is given, the TITLE is checked too**, or a member could
   * bind their copy of something else and the comparison would be about two
   * different stories. `comparison` is deliberately absent on {@link create},
   * where the row IS what decides the title.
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
   * custom cover is a `library_item` they own, resolved into `imageUrl` at the
   * WIRE layer, so snapshotting a wire row here would publish one person's
   * private library asset to everybody in the comparison. Hence
   * `TrackedMediaRepository.byId` and not `LibraryService.withCover`.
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
    // The same answer whether they are not a friend, have not accepted yet, or
    // have no account: none of those is anybody's business.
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
   * Suppressing the push alone would not be enough — the invitation ROW still
   * lands, so a blocked person finds a pending arrangement about the blocker's
   * progress in their list. Symmetric, so nothing here answers "do these two
   * have a block".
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

  /** Fails closed: an unreadable block list answers "blocked". */
  private async isBlockedWith(
    userId: string,
    otherId: string,
  ): Promise<boolean> {
    const blocked = await this.blocks
      .blockedEitherWayIds(userId)
      .catch(() => [otherId]);
    return blocked.includes(otherId);
  }

  /**
   * The comparison as THIS viewer may see it. Members they may not see are
   * absent, whether their consent lapsed or a block stands between the two, and
   * nobody is told which.
   *
   * `mediaId` is filled in on the viewer's OWN row only — another member's media
   * id is a handle on their private playlist. `kind` is expressly NOT confined
   * that way: anybody whose progress is in this is owed who receives it.
   *
   * **The viewer's own binding is RESOLVED, not merely reported**, because a
   * member row keeps its `media` pointer when the copy behind it is untracked;
   * reporting the column would tell somebody their binding is fine while it names
   * a row that is gone. Resolving EVERYBODY's would cost a point read per member
   * on every read including `list`, for a distinction the viewer cannot act on.
   *
   * `owner` is the stored CREATOR, historical and constant whoever is asking.
   * `role: 'owner'` is stewardship and appears **only on the viewer's OWN row**,
   * or a viewer seeing it nowhere could deduce that the steward is live, accepted
   * and hidden from them — which can only mean a block.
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
      // Viewer-independent: sorting stewardship to the top would move the
      // viewer's own row around depending on who they are. Ties break by display
      // NAME here and by USER ID in `progress` — which is why the two arrays
      // must be joined on `userId` and never zipped.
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

  /**
   * **The block filter here is not redundant with anything.**
   * `NotificationsService` states that it does not know the social graph and
   * that callers hand it an already-filtered recipient set, so deleting this
   * starts sending invitations to people who blocked the sender. Per-category
   * prefs and quiet hours ARE its job, and are not re-implemented here.
   *
   * **`kind: 'mediaComparison'` and `entityId` must move together.**
   * `PushNotificationData.kind`'s `comparison` value resolves `entityId` against
   * the TRACKER comparison table; `mediaComparison` resolves it against this
   * one. The kind without the id lands on the `/social` fallback, where
   * watching-together is not surfaced at all, and the id under the other kind
   * addresses the wrong table. `media-comparisons.service.spec.ts` pins the pair.
   *
   * `invitedAs` has to be read: telling somebody invited to WATCH to go and bind
   * a copy invents a task they do not have.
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
   * The current steward, not the stored creator, so the notice reaches somebody
   * who can still open the thing it is about. Nothing else notifies: a friend
   * marking an episode is something to find when you look, not a buzz.
   *
   * The block filter and the `kind`/`entityId` pairing are load-bearing for the
   * same reasons as {@link pushInvited}'s.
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
