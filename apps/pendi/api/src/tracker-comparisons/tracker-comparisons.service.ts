import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  fractionBand,
  isComparisonParticipant,
  median,
  memberCriterion,
  robustBand,
  type AcceptComparisonRequest,
  type BindComparisonTrackerRequest,
  type ComparisonMember,
  type ComparisonMemberKind,
  type ComparisonMemberSeries,
  type ComparisonOutlierPoint,
  type ComparisonRole,
  type ComparisonSeriesResponse,
  type CreateComparisonRequest,
  type InviteToComparisonRequest,
  type TrackerComparison,
  type UpdateComparisonRequest,
} from '@pendi/types';
import {
  CircleMembershipRepository,
  ComparisonMemberRepository,
  FriendshipRepository,
  TrackerComparisonRepository,
  TrackerRepository,
  UserBlockRepository,
  UserRepository,
  type ComparisonMemberRow,
  type TrackerComparisonRow,
} from '@pendi/data';
import { UserResolver } from '../db/user-resolver.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TrackerService } from '../tracker/tracker.service';
import { ComparisonFanoutService } from './comparison-fanout.service';

const nowIso = (): string => new Date().toISOString();
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * How many members one series request will read.
 *
 * Fifty, matching the ceiling on a single invite, which puts it well past any
 * circle that exists and makes the truncation practically unreachable. It is
 * still a hard stop rather than a soft one: a series request fans out into one
 * tracker read per member, and derived trackers turn each of those into real
 * work, so an unbounded population is an unbounded request. Members past the
 * cap are the most recently joined — the earliest rows (starting with the
 * owner, who joins at creation) are the ones kept.
 */
const SERIES_MEMBER_CAP = 50;

/** How many of those member reads are in flight at once. The same reasoning as
 *  the availability matrix's fan-out cap: bounded concurrency turns one slow
 *  request into a slow request, rather than into a burst. */
const SERIES_FANOUT = 6;

/** Longest window a single series request may cover. A year and a bit — enough
 *  for "this year so far" plus any timezone slack, and short of the read that
 *  would derive five years of somebody's rhythms in one go. */
const MAX_WINDOW_DAYS = 400;

/** `items.map(fn)` with at most `limit` in flight, results in order. */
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
 * Tracker comparisons — one named metric two friends, or a circle, agreed to
 * watch side by side.
 *
 * Everything here is an answer to one question: who currently consents to being
 * in this picture. Three separate gates, and none of them is redundant:
 *
 *  1. **You bind only your OWN tracker.** Checked on create, on every accept
 *     that carries one, and on every rebind. This is the gate that, if it
 *     leaked, would turn a shared metric into a way to read a stranger's
 *     private series by id.
 *  2. **You read only a comparison you are a member of**, and you read its
 *     SERIES only once you have accepted.
 *  3. **Membership is not consent — the relationship is.** Every read
 *     re-derives who is still a friend / still in the circle
 *     ({@link liveMemberIds}), and who they may see of it
 *     ({@link visibleMemberIds}, which is what makes a block stop the numbers
 *     and not merely the pushes). Nothing is deleted when a relationship ends,
 *     so the comparison goes dormant and comes back intact if it resumes —
 *     including everything logged in between, which is a consent gap this
 *     layer cannot close alone. See {@link liveMemberIds}: a UI surface owes a
 *     resumption its own visible moment.
 *
 * A fourth rule sits beside those three rather than inside them, because it
 * decides what is IN the picture rather than who may look at it: every member
 * is a participant or a watcher ({@link ComparisonMemberKind}). Both arrive by
 * the same door — somebody offered, and they accepted — so nobody is watched
 * who did not offer and nobody watches who did not accept. Only one direction
 * moves, watcher → participant, and only by that person binding a tracker of
 * their own ({@link bind}); there is no downgrade, so nobody is left logging
 * for an audience that quietly stopped contributing. The kinds change who
 * appears in {@link series} and nothing at all about who may read it.
 *
 * Deliberately NOT here: an LLM tool. AI.md requires a manual path for every
 * capability and never requires a tool on top; a comparison invite is a
 * consent-bearing social act, and the one thing it should stay is deliberate.
 */
@Injectable()
export class TrackerComparisonsService {
  constructor(
    private readonly comparisons: TrackerComparisonRepository,
    private readonly members: ComparisonMemberRepository,
    private readonly friendships: FriendshipRepository,
    private readonly circleMembers: CircleMembershipRepository,
    private readonly trackers: TrackerRepository,
    private readonly trackerService: TrackerService,
    private readonly userResolver: UserResolver,
    private readonly users: UserRepository,
    private readonly blocks: UserBlockRepository,
    private readonly fanout: ComparisonFanoutService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  // ── Reads ──────────────────────────────────────────────────────────────────

  /** Every comparison the caller is currently in. A comparison whose
   *  relationship has lapsed is simply absent — dormant, not deleted, and back
   *  in this list the moment the friendship or the circle membership is. */
  async list(userId: string): Promise<TrackerComparison[]> {
    const mine = await this.members.listByUser(userId);
    const rows = await this.comparisons.byIds(mine.map((m) => m.comparison));
    const out: TrackerComparison[] = [];
    for (const row of rows) {
      const memberRows = await this.members.listByComparison(row.id);
      const live = await this.fanout.liveIds(row, memberRows);
      if (!live.has(userId)) continue;
      out.push(await this.wireOf(row, memberRows, live, userId));
    }
    return out;
  }

  async get(userId: string, id: string): Promise<TrackerComparison> {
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
   * Start a comparison and bind your own tracker in the same act.
   *
   * `scope` decides what `audienceId` means, and this method is where that is
   * enforced — the shared schema deliberately ships no `.refine()` (a
   * refinement would make the derived `.pick()`/`.partial()` shapes throw at
   * import), so the rule is code rather than a type.
   *
   * `inviteAs` says what the people being INVITED join as, one kind for the
   * whole invitation. It does not apply to the CREATOR, who is always a
   * participant — `trackerId` is required and binding it is half of what
   * starting a comparison means, which is what stops one ever existing with
   * nobody having agreed to be seen.
   */
  async create(
    userId: string,
    req: CreateComparisonRequest,
  ): Promise<TrackerComparison> {
    await this.requireOwnTracker(userId, req.trackerId);
    const name = req.name.trim();
    if (!name)
      throw new BadRequestException('Give it a name you will know it by.');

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
      name,
      ...(req.unit ? { unit: req.unit } : {}),
      ...(req.emoji ? { emoji: req.emoji } : {}),
      ...(req.target !== undefined ? { target: req.target } : {}),
      createdAt: at,
    });
    await this.members.add({
      comparison: row.id,
      user: userId,
      tracker: req.trackerId,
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
        // is answered — a form reads it to decide whether to ask for a tracker,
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

  async update(
    userId: string,
    id: string,
    req: UpdateComparisonRequest,
  ): Promise<TrackerComparison> {
    const ctx = await this.loadForMember(userId, id);
    this.requireSteward(ctx, userId);

    // Absent leaves the stored value; an explicit null clears it. The
    // repository stores the null and strips it again on read.
    const data: Parameters<TrackerComparisonRepository['patch']>[1] = {};
    if (req.name !== undefined) {
      const name = req.name.trim();
      if (!name) {
        throw new BadRequestException('Give it a name you will know it by.');
      }
      data.name = name;
    }
    if (req.unit !== undefined) data.unit = req.unit;
    if (req.emoji !== undefined) data.emoji = req.emoji;
    if (req.target !== undefined) data.target = req.target;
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
   * creator), and only from the audience the comparison already has: an
   * accepted friend of theirs, or a fellow member of its circle.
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
  ): Promise<TrackerComparison> {
    const ctx = await this.loadForMember(userId, id);
    this.requireSteward(ctx, userId);
    const already = new Set(ctx.memberRows.map((m) => m.user));

    const at = nowIso();
    const inviteAs: ComparisonMemberKind = req.inviteAs ?? 'participant';
    const added: string[] = [];
    // Same rule as starting one: a blocked pair is not drawn into a shared
    // arrangement about anybody's daily numbers. Skipped in silence with every
    // other id that does not qualify, so it stays non-revealing.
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
   * Accept an invitation.
   *
   * What the body carries decides which kind of member you become, and the
   * pairing against what you were INVITED as is checked HERE rather than by a
   * `.refine()` on {@link AcceptComparisonRequest} — a refinement makes that
   * schema's derived `.omit()`/`.partial()` shapes throw at module evaluation,
   * which takes the API down at import and is invisible to `tsc` (see AI.md).
   * The whole table:
   *
   *  - **A tracker, whoever you are** — you join as a participant and that
   *    series of yours is the one that counts here. Somebody invited to WATCH
   *    who sends one has made the upgrade, which is theirs to make and needs no
   *    promotion step ({@link ComparisonMemberRepository.acceptWithTracker}
   *    writes the tracker and the kind in one statement, so no window exists in
   *    which a bound tracker and a watching kind are both true).
   *  - **No tracker, invited to watch** — you join as a watcher: you will see
   *    the participants' days and contribute none of your own.
   *  - **No tracker, invited to participate** — refused. An empty body must
   *    never quietly convert somebody into a watcher; the arrangement the
   *    inviter offered does not change because a field was missing.
   *
   * That last row also closes the DOWNGRADE, since an already-accepted
   * participant is a participant by this test: asking to stop contributing
   * while carrying on reading changes the arrangement everybody else agreed to,
   * and the honest exit is {@link leave}. See {@link ComparisonMemberKind}.
   *
   * Accepting again settles rather than erroring — with a tracker it is a
   * rebind, and a watcher who taps twice is already watching.
   */
  async accept(
    userId: string,
    id: string,
    req: AcceptComparisonRequest,
  ): Promise<TrackerComparison> {
    const ctx = await this.loadForMember(userId, id);
    // What they are becoming, which is what the steward is told about below.
    // Read off the BODY, not off the invitation: sending a tracker is the
    // upgrade, and it is the only thing that moves anybody's kind.
    const joinedAs: ComparisonMemberKind =
      req.trackerId === undefined ? 'watcher' : 'participant';

    if (req.trackerId !== undefined) {
      await this.requireOwnTracker(userId, req.trackerId);
      if (ctx.me.status === 'accepted') {
        return this.bind(userId, id, { trackerId: req.trackerId });
      }
      await this.members.acceptWithTracker(id, userId, req.trackerId, nowIso());
    } else {
      if (isComparisonParticipant(ctx.me.kind)) {
        throw new BadRequestException(
          ctx.me.status === 'accepted'
            ? 'You are already comparing here. If you would rather stop, you can leave it.'
            : 'Pick one of your own trackers to compare alongside everyone.',
        );
      }
      if (ctx.me.status === 'accepted') {
        // Already watching, and nothing in the body asks for anything else.
        return this.reload(ctx.comparison, userId);
      }
      await this.members.acceptWithoutTracker(id, userId, nowIso());
    }

    const memberRows = await this.members.listByComparison(id);
    await this.fanout.changed(ctx.comparison, memberRows, { actor: userId });
    void this.pushJoined(userId, ctx.comparison, ctx.steward, joinedAs);
    return this.reload(ctx.comparison, userId);
  }

  /**
   * Swap which of your own trackers feeds this comparison — and, if you were
   * only watching, become a participant in the same act.
   *
   * Ownership is re-checked here and not just on accept: the bind is the ONLY
   * thing that decides whose series other people see.
   *
   * There is deliberately no inverse, and no shape that could express one —
   * {@link BindComparisonTrackerRequest}'s `trackerId` is required, so
   * "unbind" cannot be spelt. A participant who is done leaves
   * ({@link leave}); they do not stay on reading while everybody else goes on
   * logging for them. A participant whose tracker was DELETED has not
   * downgraded either: their row still says participant and their series is
   * simply empty, which {@link readSeries} treats as the truth it is.
   */
  async bind(
    userId: string,
    id: string,
    req: BindComparisonTrackerRequest,
  ): Promise<TrackerComparison> {
    const ctx = await this.loadForMember(userId, id);
    await this.requireOwnTracker(userId, req.trackerId);
    await this.members.bind(id, userId, req.trackerId);

    const memberRows = await this.members.listByComparison(id);
    await this.fanout.changed(ctx.comparison, memberRows, { actor: userId });
    return this.reload(ctx.comparison, userId);
  }

  /** Turn down an invitation. The row goes; there is no `declined` state,
   *  because a record of who said no serves nobody. */
  decline(userId: string, id: string): Promise<void> {
    return this.exit(userId, id);
  }

  /** Step out of a comparison you had accepted. Same act on the same row as
   *  declining, so they share a path — the person who STARTED it is the one it
   *  is not open to, mirroring circles: they delete instead. */
  leave(userId: string, id: string): Promise<void> {
    return this.exit(userId, id);
  }

  private async exit(userId: string, id: string): Promise<void> {
    const ctx = await this.loadForMember(userId, id);
    // Gated on the CREATOR's row rather than on who is currently steward: an
    // heir (see {@link stewardOf}) never asked to look after this, and cornering
    // them into "delete it or stay forever" would be a worse trap than the one
    // stewardship exists to undo. When they go, stewardship simply moves on.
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

  // ── The chart ──────────────────────────────────────────────────────────────

  /**
   * Everyone's numbers over one window, plus the band the chart draws itself
   * around.
   *
   * Only ACCEPTED PARTICIPANTS with a bound tracker whom THIS viewer may see
   * are read — live consent, minus anyone on either side of a block with them,
   * so two people who blocked each other in a shared circle get charts that
   * leave the other out. A participant who has bound something and logged
   * nothing still appears, with empty counts — they are in the comparison, and
   * leaving them out would read as having left it.
   *
   * A WATCHER is absent from every part of this: no entry here, nothing in the
   * cloud the band is fitted to, no outlier point. They bound nothing, so they
   * have no days, and their absence is what they accepted rather than a gap to
   * explain. One participant and any number of watchers is a whole answer, not
   * a half-loaded one. `members` on the comparison below still carries them,
   * because anybody whose days are in the chart is owed the knowledge of who
   * receives them.
   *
   * Nothing non-positive ever reaches the statistics. A stored 0 means
   * un-logged, not "did none of this", and `robust-stats.ts` cannot tell the
   * two apart: feed it the zeros and it brands whoever simply has not logged
   * yet as the odd one out, and drags the whole band toward the floor.
   *
   * **Every member carries their OWN completion criterion, and the chart has
   * two axes because of it.** `memberCriterion` resolves each participant's
   * `unit` and `goal` from the tracker they bound, falling back to the
   * comparison's shared pair where their own tracker names none — never
   * re-derived here, and never re-derived by a client. When there is at least
   * one DRAWABLE participant and every one of them has a goal, the cloud is
   * normalised by each contributor's own goal and the band comes back stamped
   * `fraction`, so eight of twelve cups and three of eight litres are the same
   * height and neither was converted into the other. Otherwise it is `value`,
   * exactly as it always was: somebody who has set no goal is not dropped from
   * the picture so the rest can have a tidier axis.
   *
   * "Drawable" excludes a participant whose bound tracker no longer EXISTS.
   * They have an empty series forever, so holding the whole group in value mode
   * on their behalf would be deciding a chart's shape on a record that is gone.
   * A goal-less participant whose tracker is LIVE does hold it, even with
   * nothing logged: the axis has to be able to accommodate any day they might
   * log, which is why the test is on the tracker and not on the days. The
   * consequence is worth stating, because it is the property that keeps a chart
   * from lurching under people: the axis can change on a membership, a binding
   * or a goal — never on somebody logging.
   *
   * **There is a fourth mover, and it is the one nobody chose: a tracker read
   * that FAILS.** It takes that member's criterion out of this one response, so
   * an axis anchored on them falls back to `value` until the read succeeds
   * again. Stability across that is not claimed and is not available — see the
   * gate itself, which says what the choice does buy.
   *
   * **With NOBODY drawable the stamp is `value`, and that is a truth claim
   * rather than a safety one.** A comparison whose every bound tracker has been
   * deleted has no goals anywhere — nothing was divided by anything, so calling
   * the result fractions of each contributor's own day would describe a
   * computation that did not happen, and the 1.0 finished-day line a renderer
   * draws from it would refer to nobody. `ComparisonAxis` names value mode the
   * fallback for exactly "no goal to be a fraction of"; no goals at all is the
   * furthest case of it, not an exception to it.
   *
   * **And the axis is PER-VIEWER, exactly as the band is**, for exactly the
   * same reason: the participant set is. A block hides a goal-less member from
   * one viewer and not another, so the two honestly receive different axes for
   * the same comparison and window. Nothing may cache one viewer's band — or
   * now, one viewer's axis — as though it were canonical.
   */
  async series(
    userId: string,
    id: string,
    from: string,
    to: string,
    tzOffsetMin: number,
  ): Promise<ComparisonSeriesResponse> {
    if (!DAY.test(from) || !DAY.test(to)) {
      throw new BadRequestException('from and to are dates, as YYYY-MM-DD');
    }
    if (from > to) {
      throw new BadRequestException('from comes before to');
    }
    if (spanInDays(from, to) > MAX_WINDOW_DAYS) {
      throw new BadRequestException(
        `A comparison covers up to ${MAX_WINDOW_DAYS} days at a time.`,
      );
    }
    const ctx = await this.loadForMember(userId, id);
    if (ctx.me.status !== 'accepted') {
      throw new ForbiddenException('Accept the invitation to see the chart.');
    }

    const participants = ctx.memberRows
      .filter(
        (m) =>
          m.status === 'accepted' &&
          // Through the predicate, never `kind === 'participant'`: the column
          // is absent on every row written before watchers existed, and all of
          // those are participants. Comparing the field would drop them from
          // the very chart they have been logging into, with nothing for a type
          // checker to notice.
          isComparisonParticipant(m.kind) &&
          m.tracker &&
          ctx.visible.has(m.user),
      )
      .sort(
        (a, b) =>
          a.joinedAt.localeCompare(b.joinedAt) || a.user.localeCompare(b.user),
      )
      .slice(0, SERIES_MEMBER_CAP);

    const readings = await gatherCapped(SERIES_FANOUT, participants, (m) =>
      this.readSeries(m.user, m.tracker as string, from, to, tzOffsetMin),
    );

    const series: ComparisonMemberSeries[] = participants.map((m, i) => {
      const found = readings[i];
      const values = Object.values(found.counts);
      // `memberCriterion` is the whole rule and this is its only call site: a
      // second derivation anywhere — here, in a client, in a row renderer —
      // would be a second answer to "what is this person's day".
      //
      // It is not asked at all about a tracker that could not be READ. Its
      // deleted-tracker rule hands out the shared default, which is the right
      // answer for a tracker that is genuinely gone and a guess dressed as an
      // answer for one that is simply unreachable this second — their real
      // target may be sitting on it. Absent is the honest wire for that.
      const criterion: { unit?: string; goal?: number } =
        found.tracker === 'unreadable'
          ? {}
          : memberCriterion(
              found.tracker === 'deleted' ? null : found.tracker,
              ctx.comparison,
            );
      return {
        userId: m.user,
        counts: found.counts,
        typical: median(values),
        total: values.reduce((sum, v) => sum + v, 0),
        // Filled in below: it is a comparison against the band, which does not
        // exist until every member has been read.
        aboveAxis: false,
        ...(criterion.unit !== undefined ? { unit: criterion.unit } : {}),
        ...(criterion.goal !== undefined ? { goal: criterion.goal } : {}),
      };
    });

    // WHICH AXIS — see the method doc. All-or-nothing, and value mode is the
    // fallback: one member without a goal of their own takes the whole chart
    // back to raw numbers rather than being left out of it.
    //
    // Only a member whose tracker is GONE sits outside this vote. A tracker
    // that could not be READ leaves its owner in it with nothing to offer,
    // which is a vote for value mode.
    //
    // **That does not hold the axis still across a failed read, and no policy
    // available here would.** A member who was anchoring fraction mode stops
    // anchoring it while their tracker is unreachable, so the axis drops for
    // that response and returns on the next. What the choice buys is the
    // DIRECTION of the flip, not its absence: refusing to resolve a criterion
    // can only ever fall back to the mode that claims nothing, and can never
    // manufacture fraction mode on a guess. Calling the failure a deletion
    // would do exactly that wherever a shared target stands ready to fill the
    // gap — the member leaves the vote, the chart stays in fractions, and their
    // row prints a goal nobody set. It fails toward the axis that claims less.
    const drawable = series.filter((_, i) => readings[i].tracker !== 'deleted');
    const fraction =
      drawable.length > 0 && drawable.every((s) => s.goal !== undefined);

    // The band is fitted to the per-(member, day) CLOUD, not to the members'
    // typicals: one enormous day must not rescale everyone's ordinary one into
    // the floor of the chart, and banding the summaries instead would draw a
    // materially different picture. In fraction mode each member's days are
    // divided by their OWN goal on the way in, so the cloud is multiples of a
    // finished day rather than a heap of incommensurable numbers.
    const cloud: number[] = [];
    for (const s of series) {
      const scale = axisScale(s, fraction);
      if (scale === undefined) continue;
      for (const value of Object.values(s.counts)) cloud.push(value / scale);
    }
    const band = fraction
      ? fractionBand(cloud)
      : robustBand(cloud, {
          ...(ctx.comparison.target !== undefined
            ? { target: ctx.comparison.target }
            : {}),
        });

    const outlierPoints: ComparisonOutlierPoint[] = [];
    for (const s of series) {
      const scale = axisScale(s, fraction);
      // `typical / goal`, and deliberately NOT a second median over normalised
      // values: the two agree only up to floating-point rounding, so a verdict
      // landing within an ULP of `axisMax` could flip between them. The wire
      // `typical` divided by the wire `goal` is the authoritative one — see
      // `fractionBand` in @pendi/types.
      s.aboveAxis = scale !== undefined && s.typical / scale > band.axisMax;
      for (const [day, value] of Object.entries(s.counts)) {
        if (scale !== undefined && value / scale > band.axisMax) {
          // The verdict is taken on the band's axis; the number is the RAW one
          // this person logged, in their own unit, in both modes. What they
          // read is what they did, never a fraction of it.
          outlierPoints.push({ userId: s.userId, day, value });
        }
      }
    }
    outlierPoints.sort(
      (a, b) => a.day.localeCompare(b.day) || a.userId.localeCompare(b.userId),
    );

    return {
      comparison: await this.toWire(
        ctx.comparison,
        ctx.memberRows,
        ctx.visible,
        userId,
        ctx.steward,
      ),
      from,
      to,
      series,
      band,
      outlierPoints,
    };
  }

  /**
   * One member's positive days in the window, and the tracker they came from.
   *
   * **The tracker comes back WITH the days because two decisions need it and
   * neither is worth a second read.** Its `unit` and `target` resolve this
   * member's completion criterion ({@link memberCriterion}), and whether it is
   * there at all decides whether they are DRAWABLE — a member whose tracker is
   * gone has an empty series forever and does not get to hold the whole chart
   * in value mode.
   *
   * **A tracker that is MISSING and a read that FAILED are different answers,
   * and this is the method that has to tell them apart.** The repository
   * returns `null` for a row that is not there without throwing, so a throw is
   * infrastructure and nothing else. Both leave the member with nothing to
   * show — that much was always true and is not an error — but only the first
   * is knowledge about them. See {@link MemberReading}, and {@link series} for
   * what the axis does with each.
   *
   * `derived` trackers go through {@link TrackerService.series}, which is what
   * makes a comparison built on rhythms, media or messages work at all —
   * nothing is stored for those, the series is computed on read. Manual and
   * external trackers read their stored counts.
   */
  private async readSeries(
    userId: string,
    trackerId: string,
    from: string,
    to: string,
    tzOffsetMin: number,
  ): Promise<MemberReading> {
    const tracker = await this.trackers
      .get(userId, trackerId)
      .then((t) => t ?? ('deleted' as const))
      .catch(() => 'unreadable' as const);
    if (typeof tracker === 'string') return { tracker, counts: {} };
    const raw =
      tracker.source === 'derived'
        ? await this.trackerService
            .series(userId, trackerId, from, to, tzOffsetMin)
            .catch(() => ({}) as Record<string, number>)
        : tracker.data.counts;
    const out: Record<string, number> = {};
    for (const [day, value] of Object.entries(raw ?? {})) {
      if (!DAY.test(day) || day < from || day > to) continue;
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      // Non-positive is un-logged. See the method doc: this filter is the one
      // that keeps absence from being read as a low score.
      if (value <= 0) continue;
      out[day] = value;
    }
    return { tracker, counts: out };
  }

  // ── Consent ────────────────────────────────────────────────────────────────

  /**
   * Load a comparison for somebody who must be in it, with both audiences and
   * the current steward already resolved.
   *
   * A caller who is not a member, and a member whose relationship has lapsed,
   * both get the SAME "not found" — the first because a comparison they are not
   * in is none of their business, the second because a dormant comparison is
   * genuinely not there for them until the friendship or the circle membership
   * comes back.
   *
   * A block does NOT cost somebody their membership: `live` still contains
   * them, so they keep the comparison and everyone else in it. What they lose
   * is the other party, and that is `visible`'s job.
   */
  private async loadForMember(
    userId: string,
    id: string,
  ): Promise<ComparisonContext> {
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
    comparison: TrackerComparisonRow,
    viewerId: string,
  ): Promise<TrackerComparison> {
    const memberRows = await this.members.listByComparison(comparison.id);
    const live = await this.fanout.liveIds(comparison, memberRows);
    return this.wireOf(comparison, memberRows, live, viewerId);
  }

  private async wireOf(
    comparison: TrackerComparisonRow,
    memberRows: ComparisonMemberRow[],
    live: Set<string>,
    viewerId: string,
  ): Promise<TrackerComparison> {
    const visible = await this.fanout.visibleIds(viewerId, live);
    return this.toWire(
      comparison,
      memberRows,
      visible,
      viewerId,
      stewardOf(comparison, memberRows, live),
    );
  }

  /**
   * Renaming, retargeting, inviting and deleting belong to whoever currently
   * looks after the comparison — see {@link stewardOf} for why that is not
   * always the person who started it.
   */
  private requireSteward(ctx: ComparisonContext, userId: string): void {
    if (ctx.steward !== userId) {
      throw new ForbiddenException(
        'Whoever looks after this comparison changes its details.',
      );
    }
  }

  /** The single gate that keeps this feature from being a way to read someone
   *  else's private series: a tracker id only means anything when the caller
   *  owns it. `TrackerRepository.get` is scoped by user, so a tracker that is
   *  not theirs is indistinguishable from one that does not exist. */
  private async requireOwnTracker(
    userId: string,
    trackerId: string,
  ): Promise<void> {
    const tracker = await this.trackers.get(userId, trackerId);
    if (!tracker) {
      throw new BadRequestException('Pick one of your own trackers for this.');
    }
  }

  /** Which accepted friend a friend-scope comparison is being started with. */
  private async friendAudience(
    userId: string,
    audienceId: string,
  ): Promise<string> {
    if (audienceId === userId) {
      throw new BadRequestException(
        'A comparison needs somebody else in it too.',
      );
    }
    const edge = await this.friendships.between(userId, audienceId);
    // Deliberately the same answer whether they are not a friend, have not
    // accepted yet, or have no account: none of those is anybody's business.
    if (edge?.status !== 'accepted') {
      throw new BadRequestException(
        'You can compare with people you are already friends with.',
      );
    }
    // Blocking severs the friendship, so this is normally unreachable — but
    // `ModerationService.block` swallows a failed sever, and a surviving edge
    // must not become a way to start a shared arrangement with somebody you
    // blocked. Same message, so it still reveals nothing.
    if (await this.isBlockedWith(userId, audienceId)) {
      throw new BadRequestException(
        'You can compare with people you are already friends with.',
      );
    }
    return audienceId;
  }

  /**
   * Everyone else in a circle the caller is actually in, minus anyone on either
   * side of a block with them.
   *
   * Suppressing the push and the ping was not enough on its own: without this
   * the invitation ROW still lands, so a blocked person finds a pending
   * arrangement about the blocker's daily numbers sitting in their list. If you
   * have blocked someone you should not be drawing them into that, and the same
   * holds from their side, which is why the filter is symmetric.
   *
   * `CreateComparisonRequest` states this exclusion as part of what a circle
   * scope means. (`InviteToComparisonRequest`'s "only ever offered to someone
   * the inviter already shares a friendship or a circle with" needed no change —
   * it states a necessary condition, and this only narrows it further.)
   */
  private async circleAudience(
    userId: string,
    audienceId: string,
  ): Promise<string[]> {
    const mine = await this.circleMembers.get(audienceId, userId);
    if (!mine) {
      throw new BadRequestException(
        'You can start a comparison in a circle you are part of.',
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
   * The comparison as THIS viewer may see it.
   *
   * Three projections happen here and all are load-bearing.
   *
   * Members the viewer may not see are absent — whether because their consent
   * lapsed (dormant, not removed) or because a block stands between the two of
   * them. Nobody is told which.
   *
   * `trackerId` is filled in on the viewer's OWN row only: another member's
   * tracker id addresses a record in their private tracker list, so everyone
   * else's row carries `hasBound` and nothing more.
   *
   * `kind` is expressly NOT confined that way, and must not be. Anybody whose
   * days are in this chart is owed the knowledge of who receives them, and a
   * watcher the participants cannot pick out is the exact shape this feature
   * exists to avoid — so every member the viewer may see at all carries their
   * real kind. It is normalised through {@link isComparisonParticipant} on the
   * way out, because the stored column is absent on every row that predates
   * watchers and the wire field has no absent case for two clients to read
   * differently.
   *
   * And the two fields that say who may ACT are split, because putting the
   * current steward in `owner` leaked the thing `visible` exists to hide.
   *
   * `owner` carries the stored CREATOR. That is a historical fact, constant
   * whoever is asking and whether or not that person is still live, so it
   * supports no inference about who is currently present. Naming the steward
   * there did: with a block between the viewer and the steward, the steward
   * vanishes from `members` while their id ships in `owner` — an id the viewer
   * already holds, because it is in their own block list — so the payload
   * announced that the person they blocked is still here and running the thing.
   *
   * `role: 'owner'` carries stewardship, and **only ever on the viewer's OWN
   * row**, exactly as `trackerId` is. Marking a visible steward who is somebody
   * else re-opens the same leak from the other side: an accepted, live viewer
   * who is not the steward and can see no `role: 'owner'` anywhere has learnt
   * that the steward is live, accepted, and hidden from them — which can only
   * mean a block. Confining the flag to the viewer's own row makes its absence
   * mean the same thing for everybody ("you are not the steward"), so there is
   * nothing left to read off it.
   *
   * The cost is deliberate: nobody can render "Sam looks after this". A client
   * answers the only question it needs — may I act — from its own row, computed
   * from the SAME steward `requireSteward` enforces, so an affordance can never
   * disagree with the server and no button 403s. And a product that refuses to
   * rank its members loses little by not badging one of them.
   *
   * This split IS the published contract, not an implementation detail of it:
   * `TrackerComparison.owner`, `ComparisonRole` and `ComparisonMember` in
   * `@pendi/types` each state it from the consumer's side. Change the projection
   * here and those three go stale in the same commit.
   */
  private async toWire(
    row: TrackerComparisonRow,
    memberRows: readonly ComparisonMemberRow[],
    visible: ReadonlySet<string>,
    viewerId: string,
    steward: string,
  ): Promise<TrackerComparison> {
    const shown = memberRows.filter((m) => visible.has(m.user));
    const users = await this.userResolver.resolve(shown.map((m) => m.user));
    const members: ComparisonMember[] = shown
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
            hasBound: !!m.tracker,
            ...(m.user === viewerId && m.tracker
              ? { trackerId: m.tracker }
              : {}),
          },
        ];
      })
      // Viewer-independent order: sorting stewardship to the top would move the
      // viewer's own row around depending on who they are.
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
      name: row.name,
      ...(row.unit ? { unit: row.unit } : {}),
      ...(row.emoji ? { emoji: row.emoji } : {}),
      ...(row.target !== undefined ? { target: row.target } : {}),
      createdAt: row.createdAt,
      ...(row.updatedAt ? { updatedAt: row.updatedAt } : {}),
      members,
    };
  }

  // ── Notifications ──────────────────────────────────────────────────────────

  /**
   * Somebody was invited into a comparison. One person reaching out to another
   * about a thing they both do — so it rides the `comparisons` category, which
   * is on by default for the same reason friend requests are.
   *
   * Per-category prefs and quiet hours are the notifications service's job and
   * are not re-implemented here. **Blocks are NOT** — that layer states plainly
   * that it does not know the social graph and that callers hand it an
   * already-filtered recipient set, so the filter below is the only thing
   * standing between a blocked pair and a push. It is not redundant with
   * anything; deleting it starts sending comparison invites to people who
   * blocked the sender.
   *
   * Best-effort by contract: a push that cannot be sent never fails the
   * invitation that prompted it.
   *
   * `invitedAs` is what everybody on this list was offered — one kind per
   * invitation, so one body. It has to be read: telling somebody invited to
   * WATCH to pick a tracker invents a task they do not have and misdescribes
   * what they are being asked for, which is the one thing an invitation must
   * get right.
   */
  private async pushInvited(
    actorId: string,
    row: TrackerComparisonRow,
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
          title: `${who} would like to watch ${row.name} together`,
          body: isComparisonParticipant(invitedAs)
            ? 'Pick one of your own trackers whenever you are ready.'
            : 'Nothing of yours to log — you would just be seeing how it goes.',
          data: {
            // NOTE: `PushNotificationData.kind` has no comparison value — the
            // foundation added the CATEGORY but not the deep-link kind, and
            // @pendi/types is frozen for this wave. `planTogether` is the
            // nearest true thing (another person inviting you into something
            // shared) and lands the tap on the social surface. See the hand-off
            // note: a follow-up should add a `comparison` kind and route it to
            // the comparison itself.
            kind: 'planTogether',
            actorId,
            entityId: row.id,
            collapseKey: `comparison-invite-${row.id}`,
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
   * thing it is about. Nothing else notifies: a friend logging a glass of water
   * is a live chart update, not a buzz.
   *
   * `joinedAs` is what they became, so the notice describes what actually
   * happened: a participant's days start appearing, and a watcher's do not.
   * Promising a steward a line on the chart that is never going to arrive is
   * both false and a small unkindness to the person who only offered to watch.
   *
   * The block filter here is load-bearing for the same reason as
   * {@link pushInvited}'s — the notifications layer does not know the social
   * graph.
   */
  private async pushJoined(
    actorId: string,
    row: TrackerComparisonRow,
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
          title: `${who} joined ${row.name}`,
          body: isComparisonParticipant(joinedAs)
            ? 'Their days show up alongside yours now.'
            : 'They are following along now.',
          data: {
            // Same frozen-enum note as the invite above.
            kind: 'planTogether',
            actorId,
            entityId: row.id,
            collapseKey: `comparison-joined-${row.id}-${actorId}`,
          },
        },
        'comparisons',
      );
    } catch {
      /* best-effort */
    }
  }
}

/**
 * Who currently looks after a comparison.
 *
 * Normally the person who started it. But a circle-scope comparison's owner is
 * live only while they are still in its circle, and when they leave, every
 * owner-only act — rename, retarget, invite, delete — would otherwise belong to
 * somebody no living member can reach. The comparison would sit in the circle
 * as an unadministerable fixture until the circle itself was deleted, and the
 * survivors' only move would be to leave it one at a time. PRODUCT.md's "Pendi
 * proposes; the person decides" does not survive a shared artifact nobody can
 * decide anything about.
 *
 * So stewardship is DERIVED, not transferred: when the recorded owner is not
 * live, it falls to the earliest-joined member who is (ties broken by user id,
 * so every caller and every viewer computes the same answer). Three properties
 * follow, and each of them is why this is derivation rather than a write:
 *
 *  - **It is reversible.** An owner who rejoins the circle is steward again,
 *    which is exactly how the rest of this feature treats a relationship coming
 *    back. A persisted hand-over would make a temporary absence permanent.
 *  - **It cannot be missed.** A transfer only fires on the departures somebody
 *    remembered to hook; this is a function of the current state, so it is
 *    already correct for every route out of a circle, present and future.
 *  - **It fits the frozen contract.** `tracker_comparison.owner` is documented
 *    as the CREATOR and is what account deletion purges by;
 *    `TrackerComparisonRepository` offers no way to write it, and inventing one
 *    would change what purge means. See the hand-off: a persisted transfer is a
 *    foundation decision, not this track's.
 *
 * When nobody is live, the creator is returned — no living person matches it,
 * so nothing is administerable, which is the honest answer for a comparison
 * with nobody left in it. The circle cascade and the account purge collect it.
 *
 * **A WATCHER is as eligible as anybody, and the filter below deliberately does
 * not mention `kind`.** Stewardship and kind are independent axes (see
 * `ComparisonRole`): one is who may rename, retarget, invite and delete, the
 * other is who is in the numbers, and stewardship grants no access to anybody's
 * days — `kind` alone gates those. Skipping watchers would mean a comparison
 * whose only live members are watchers has no reachable steward and can never
 * be renamed or deleted, which is precisely the unadministerable fixture this
 * function exists to prevent. That arrangement is not exotic: one person
 * logging with everybody else keeping them honest is what `inviteAs: "watcher"`
 * is FOR, and it becomes watchers-only the moment the one participant's
 * friendship lapses.
 *
 * This is the rule `ComparisonRole` and `UpdateComparisonRequest` publish to
 * clients, and the one `TrackerComparisonRepository.patch` names as its caller;
 * all three say steward rather than owner because of what happens here.
 */
export function stewardOf(
  comparison: Pick<TrackerComparisonRow, 'owner'>,
  members: readonly ComparisonMemberRow[],
  live: ReadonlySet<string>,
): string {
  if (live.has(comparison.owner)) return comparison.owner;
  const heir = members
    .filter((m) => m.status === 'accepted' && live.has(m.user))
    .sort(
      (a, b) =>
        a.joinedAt.localeCompare(b.joinedAt) || a.user.localeCompare(b.user),
    )[0];
  return heir?.user ?? comparison.owner;
}

/**
 * What one participant's bound tracker yielded: their positive days in the
 * window, and the tracker itself — or which of the two ways it was not there.
 *
 * The tracker is kept rather than reduced to a criterion on the spot because
 * two separate questions are asked of it, and only one of them is the
 * criterion: {@link memberCriterion} reads its `unit` and `target`, and the
 * axis gate reads whether it is there. Collapsing it early would leave the gate
 * unable to tell "no goal, tracker gone" from "no goal, tracker right here",
 * which are opposite answers about whether this member holds the chart in value
 * mode.
 *
 * **`'deleted'` and `'unreadable'` are separate values because the axis treats
 * them as opposites, and one of them is not a fact about the member at all.**
 *
 *  - `'deleted'` — the tracker is not there. A settled state, and the member is
 *    out of the axis vote: an empty series forever must not hold a group in
 *    value mode.
 *  - `'unreadable'` — the READ failed. That is a fact about a database, and it
 *    says nothing about whether this person has a goal; their tracker may be
 *    sitting there with one on it. Treating it as `'deleted'` would let one
 *    transient error drop them from the vote and reinterpret the whole chart's
 *    geometry for that response, silently and only that once. So they stay in
 *    the vote with no criterion resolved, which fails toward the axis that
 *    claims less.
 */
interface MemberReading {
  tracker: { unit?: string; target?: number } | 'deleted' | 'unreadable';
  counts: Record<string, number>;
}

/**
 * What a member's raw numbers are divided by to land on the band's own axis:
 * their OWN goal in fraction mode, 1 in value mode — one place, so the cloud,
 * `aboveAxis` and the outlier points can never disagree about where a value
 * sits.
 *
 * `undefined` means this member cannot be placed on the axis at all. It is
 * reachable only in fraction mode and only for a member with no goal, which the
 * gate allows for exactly one kind of member: one whose bound tracker is gone.
 * Their series is empty, so there is never anything to place — but the answer
 * has to be defined rather than a division by `undefined`.
 */
function axisScale(
  s: Pick<ComparisonMemberSeries, 'goal'>,
  fraction: boolean,
): number | undefined {
  return fraction ? s.goal : 1;
}

/** A comparison loaded for one person, with both audiences resolved. `live` is
 *  who is in it at all; `visible` is who THIS person may see of them. */
interface ComparisonContext {
  comparison: TrackerComparisonRow;
  memberRows: ComparisonMemberRow[];
  me: ComparisonMemberRow;
  live: Set<string>;
  visible: Set<string>;
  steward: string;
}

/** Inclusive day count between two `YYYY-MM-DD`s. UTC arithmetic on purpose:
 *  these are calendar labels, not instants, so no zone can shift the span. */
function spanInDays(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.floor((end - start) / 86_400_000) + 1;
}
