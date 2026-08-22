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
import { stewardOf } from './comparison-audience';
import { ComparisonFanoutService } from './comparison-fanout.service';

export { stewardOf };

const nowIso = (): string => new Date().toISOString();
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Members past the cap are the most recently joined: the cut follows the same
 *  `joinedAt` order the response is already in. */
const SERIES_MEMBER_CAP = 50;

const SERIES_FANOUT = 6;

/** A year and a bit — "this year so far" plus timezone slack, and short of the
 *  read that would derive five years of somebody's rhythms in one go. */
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
 * watch side by side. Argued in docs/COMPARISONS.md.
 *
 * **Membership is not consent — the relationship is.** Every read re-derives who
 * is still a friend / still in the circle ({@link liveMemberIds}) and who they
 * may see of it ({@link visibleMemberIds}, which is what makes a block stop the
 * numbers and not merely the pushes). Nothing is deleted when a relationship
 * ends, so the comparison goes dormant and comes back intact — including
 * everything logged in between, a consent gap {@link liveMemberIds} records and
 * this layer cannot close alone.
 *
 * Only one direction of kind moves, watcher → participant, and only by that
 * person binding a tracker of their own ({@link bind}). There is no downgrade,
 * so nobody is left logging for an audience that quietly stopped contributing.
 *
 * Deliberately NOT here: an LLM tool. A comparison invite is a consent-bearing
 * social act, and the one thing it should stay is deliberate.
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

  /** A comparison whose relationship has lapsed is simply absent — dormant, not
   *  deleted, and back the moment the friendship or circle membership is. */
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

  /**
   * Start a comparison and bind your own tracker in the same act.
   *
   * The `scope`/`audienceId` pairing is enforced HERE because the shared schema
   * deliberately ships no `.refine()`: a refinement makes its derived
   * `.pick()`/`.partial()` shapes throw at import (AI.md).
   *
   * `inviteAs` does not apply to the CREATOR, who is always a participant, which
   * is what stops a comparison ever existing with nobody having agreed to be
   * seen.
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
      // A friend-scope comparison's audience IS its member rows, which is what
      // lets it grow by invitation later.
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
        // answered and a form knows whether to ask for a tracker.
        kind: inviteAs,
        joinedAt: at,
      });
    }

    const memberRows = await this.members.listByComparison(row.id);
    await this.fanout.changed(row, memberRows, { actor: userId });
    void this.pushInvited(userId, row, invitees, inviteAs);
    return this.reload(row, userId);
  }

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
  ): Promise<TrackerComparison> {
    const ctx = await this.loadForMember(userId, id);
    this.requireSteward(ctx, userId);
    const already = new Set(ctx.memberRows.map((m) => m.user));

    const at = nowIso();
    const inviteAs: ComparisonMemberKind = req.inviteAs ?? 'participant';
    const added: string[] = [];
    // A blocked pair is not drawn into a shared arrangement about anybody's
    // daily numbers — skipped silently with every other id that fails to qualify.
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
   * Accept an invitation. What the BODY carries decides which kind of member you
   * become:
   *
   *  - **A tracker, whoever you were invited as** — participant. Somebody
   *    invited to WATCH who sends one has made the upgrade, which is theirs.
   *  - **No tracker, invited to watch** — watcher.
   *  - **No tracker, invited to participate** — refused. An empty body must
   *    never quietly convert somebody into a watcher; the arrangement the
   *    inviter offered does not change because a field was missing.
   *
   * That last row also closes the DOWNGRADE, since an already-accepted
   * participant is a participant by this test: reading everybody's days while
   * withdrawing your own changes what they agreed to, and the honest exit is
   * {@link leave}.
   *
   * Accepting again settles rather than erroring.
   */
  async accept(
    userId: string,
    id: string,
    req: AcceptComparisonRequest,
  ): Promise<TrackerComparison> {
    const ctx = await this.loadForMember(userId, id);
    // Off the BODY, not off the invitation: sending a tracker is the upgrade,
    // and it is the only thing that moves anybody's kind.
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
   * **An unanswered invitation is refused here.**
   * {@link ComparisonMemberRepository.bind} writes `kind: 'participant'` in the
   * same statement as the tracker, which is right for somebody already in and
   * wrong for a PENDING row: that row records what was OFFERED until it is
   * answered, and overwriting it would take the watcher door away from somebody
   * invited to watch, putting their days on show without them ever agreeing to
   * be seen. {@link accept} is the one act that settles the arrangement, and it
   * carries a `trackerId` of its own.
   *
   * Ownership is re-checked here and not only on accept: the bind is the ONLY
   * thing that decides whose series other people see.
   *
   * There is deliberately no inverse — a participant who is done leaves.
   */
  async bind(
    userId: string,
    id: string,
    req: BindComparisonTrackerRequest,
  ): Promise<TrackerComparison> {
    const ctx = await this.loadForMember(userId, id);
    if (ctx.me.status !== 'accepted') {
      throw new BadRequestException(
        'Accept the invitation first — the same tracker can come with it.',
      );
    }
    await this.requireOwnTracker(userId, req.trackerId);
    await this.members.bind(id, userId, req.trackerId);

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
   * Everyone's numbers over one window, plus the band the chart draws itself
   * around.
   *
   * A participant who has bound something and logged nothing still appears with
   * empty counts — leaving them out would read as having left. A WATCHER is
   * absent from every part of this: no entry, nothing in the cloud, no outlier
   * point. `members` on the comparison below still carries them, because anybody
   * whose days are in the chart is owed the knowledge of who receives them.
   *
   * **Nothing non-positive ever reaches the statistics.** A stored 0 means
   * un-logged, not "did none of this", and `robust-stats.ts` cannot tell the two
   * apart: feed it the zeros and it brands whoever has not logged yet as the odd
   * one out and drags the band toward the floor.
   *
   * **`fraction` mode is all-or-nothing over the DRAWABLE participants**, so
   * eight of twelve cups and three of eight litres are the same height and
   * neither was converted into the other; one member with no goal takes the
   * whole chart back to `value` rather than being left out of it. "Drawable"
   * excludes a participant whose bound tracker no longer EXISTS — an empty
   * series forever must not decide a chart's shape. A goal-less participant
   * whose tracker is LIVE does hold it even with nothing logged, because the
   * axis must accommodate any day they might log. Hence the property that keeps
   * a chart from lurching under people: the axis moves on a membership, a
   * binding or a goal — never on somebody logging.
   *
   * With NOBODY drawable the stamp is `value`: nothing was divided by anything,
   * so a 1.0 finished-day line would refer to nobody.
   *
   * **The axis is PER-VIEWER, exactly as the band is**, because the participant
   * set is — a block hides a goal-less member from one viewer and not another.
   * Nothing may cache either as though it were canonical.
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
          // The predicate, never `kind === 'participant'` — the stored column is
          // absent on legacy rows and all of those are participants.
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
      // `memberCriterion` is the whole rule and this is its only call site; a
      // second derivation anywhere is a second answer to "what is this person's
      // day". It is not asked about a tracker that could not be READ: its
      // deleted-tracker rule hands out the shared default, which for a tracker
      // that is merely unreachable is a guess dressed as an answer.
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
        // Filled in below, once the band every member is measured against
        // exists.
        aboveAxis: false,
        ...(criterion.unit !== undefined ? { unit: criterion.unit } : {}),
        ...(criterion.goal !== undefined ? { goal: criterion.goal } : {}),
      };
    });

    // Only a member whose tracker is GONE sits outside the vote; one whose read
    // FAILED stays in it with nothing to offer, which is a vote for value mode.
    // That does not hold the axis still across a failed read, and no policy here
    // would — what it buys is the DIRECTION of the flip. Calling a failure a
    // deletion would let a shared target fill the gap, keep the chart in
    // fractions, and print a goal nobody set.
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
      // within an ULP of `axisMax` could flip between them.
      s.aboveAxis = scale !== undefined && s.typical / scale > band.axisMax;
      for (const [day, value] of Object.entries(s.counts)) {
        if (scale !== undefined && value / scale > band.axisMax) {
          // Verdict on the band's axis; the number is the RAW one this person
          // logged, in their own unit, in both modes.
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
   * One member's positive days in the window, and the tracker they came from —
   * kept rather than reduced to a criterion, because the axis gate also asks
   * whether it is THERE.
   *
   * **A tracker that is MISSING and a read that FAILED are different answers,
   * and this is where they are told apart.** The repository returns `null` for a
   * row that is not there without throwing, so a throw is infrastructure and
   * nothing else. Both leave the member with nothing to show; only the first is
   * knowledge about them. See {@link MemberReading}.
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
      // Non-positive is un-logged: this filter keeps absence from being read as
      // a low score.
      if (value <= 0) continue;
      out[day] = value;
    }
    return { tracker, counts: out };
  }

  /**
   * Load a comparison for somebody who must be in it, with both audiences and
   * the current steward already resolved.
   *
   * A non-member and a member whose relationship has lapsed get the SAME "not
   * found": a dormant comparison is genuinely not there for them, and one answer
   * for both keeps an id from becoming an oracle.
   *
   * A block does NOT cost somebody their membership — `live` still contains
   * them. What they lose is the other party, and that is `visible`'s job.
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

  /** Whoever currently looks after it — {@link stewardOf}, not always the person
   *  who started it. */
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
    // The same answer whether they are not a friend, have not accepted yet, or
    // have no account: none of those is anybody's business.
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
   * Suppressing the push alone would not be enough — the invitation ROW still
   * lands, so a blocked person finds a pending arrangement about the blocker's
   * daily numbers in their list. Symmetric, so nothing here answers "do these
   * two have a block".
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
   * `trackerId` is filled in on the viewer's OWN row only — another member's
   * tracker id addresses a record in their private tracker list.
   *
   * `kind` is expressly NOT confined that way: anybody whose days are in this
   * chart is owed the knowledge of who receives them.
   *
   * **The two fields that say who may ACT are split, because putting the current
   * steward in `owner` leaks the thing `visible` exists to hide.** `owner` is the
   * stored CREATOR — historical, constant whoever is asking. Naming the steward
   * there announced, to a viewer who had blocked them, that the person they
   * blocked is still here and running it. `role: 'owner'` carries stewardship and
   * appears **only on the viewer's OWN row**, or the same leak reopens from the
   * other side: a live accepted viewer seeing no `role: 'owner'` anywhere would
   * have learnt that the steward is hidden from them, which can only mean a
   * block. The cost is deliberate — nobody can render "Sam looks after this".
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
      // Viewer-independent: sorting stewardship to the top would move the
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

  /**
   * **The block filter here is not redundant with anything.**
   * `NotificationsService` states that it does not know the social graph and
   * that callers hand it an already-filtered recipient set, so deleting this
   * starts sending comparison invites to people who blocked the sender.
   * Per-category prefs and quiet hours ARE its job, and are not re-implemented
   * here.
   *
   * `invitedAs` has to be read: telling somebody invited to WATCH to pick a
   * tracker invents a task they do not have.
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
            kind: 'comparison',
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
   * The current steward, not the stored creator, so the notice reaches somebody
   * who can still open the thing it is about. Nothing else notifies: a friend
   * logging a glass of water is a live chart update, not a buzz.
   *
   * The block filter is load-bearing for the same reason as
   * {@link pushInvited}'s.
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
            kind: 'comparison',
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
 * **`'deleted'` and `'unreadable'` are separate values because the axis treats
 * them as opposites, and one of them is not a fact about the member at all.**
 * `'deleted'` is settled, and takes the member OUT of the axis vote — an empty
 * series forever must not hold a group in value mode. `'unreadable'` is a fact
 * about a database and says nothing about whether this person has a goal, so
 * they stay IN the vote with no criterion resolved, which fails toward the axis
 * that claims less.
 */
interface MemberReading {
  tracker: { unit?: string; target?: number } | 'deleted' | 'unreadable';
  counts: Record<string, number>;
}

/**
 * What a member's raw numbers are divided by to land on the band's own axis —
 * one place, so the cloud, `aboveAxis` and the outlier points can never disagree
 * about where a value sits.
 *
 * `undefined` means this member cannot be placed on the axis at all: reachable
 * only in fraction mode, and only for the one member the gate allows without a
 * goal, whose bound tracker is gone and whose series is therefore empty.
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
