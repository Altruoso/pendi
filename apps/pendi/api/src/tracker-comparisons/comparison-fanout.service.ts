import { Injectable, Logger, Optional } from '@nestjs/common';
import {
  CircleMembershipRepository,
  ComparisonMemberRepository,
  FriendshipRepository,
  TrackerComparisonRepository,
  UserBlockRepository,
  type ComparisonMemberRow,
  type TrackerComparisonRow,
} from '@pendi/data';
import { RealtimeService } from '../realtime/realtime.service';
import { liveMemberIds, visibleMemberIds } from './comparison-audience';

/**
 * Who hears that a comparison moved. In its own module because an edge back from
 * tracker to comparisons would be a cycle.
 *
 * `comparison.changed` carries only an id, so a stale recipient would refetch
 * and learn nothing — but the EVENT is itself information: it says a particular
 * comparison changed at a particular moment, and that timing signal is what an
 * unfriend or a block exists to stop. Hence the filters on every path below.
 */
@Injectable()
export class ComparisonFanoutService {
  private readonly log = new Logger('ComparisonFanout');

  constructor(
    private readonly comparisons: TrackerComparisonRepository,
    private readonly members: ComparisonMemberRepository,
    private readonly friendships: FriendshipRepository,
    private readonly circleMembers: CircleMembershipRepository,
    private readonly blocks: UserBlockRepository,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  /** Absolute and viewer-independent — who may open the comparison at all. */
  liveIds(
    comparison: Pick<TrackerComparisonRow, 'scope' | 'audienceId' | 'owner'>,
    members: readonly ComparisonMemberRow[],
  ): Promise<Set<string>> {
    return liveMemberIds(
      { friendships: this.friendships, circleMembers: this.circleMembers },
      comparison,
      members,
    );
  }

  /** What ONE person may see of that audience. */
  visibleIds(
    viewerId: string,
    live: ReadonlySet<string>,
  ): Promise<Set<string>> {
    return visibleMemberIds(this.blocks, viewerId, live);
  }

  /** For deletion, which captures the live set BEFORE removing the membership
   *  rows {@link changed} would have read. */
  emitTo(userIds: readonly string[], comparisonId: string): void {
    if (!this.realtime || !userIds.length) return;
    this.realtime.emitToUsers(userIds, {
      type: 'comparison.changed',
      comparisonId,
    });
  }

  /**
   * PENDING members are included on purpose: an invitation IS the news.
   *
   * `also` names somebody no longer in `members` who must still hear it — the
   * person who just left, whose other devices have to drop the comparison — so
   * it is applied AFTER both filters, being always the actor themselves.
   */
  async changed(
    comparison: TrackerComparisonRow,
    members: readonly ComparisonMemberRow[],
    opts: {
      acceptedOnly?: boolean;
      actor?: string;
      also?: readonly string[];
    } = {},
  ): Promise<void> {
    if (!this.realtime) return;
    const rows = opts.acceptedOnly
      ? members.filter((m) => m.status === 'accepted')
      : members;
    const live = await this.liveIds(comparison, rows);
    const reachable = opts.actor
      ? await this.visibleIds(opts.actor, live)
      : live;
    const ids = [
      ...[...reachable].filter((id) => id !== opts.actor),
      ...(opts.also ?? []),
    ];
    if (!ids.length) return;
    this.realtime.emitToUsers(ids, {
      type: 'comparison.changed',
      comparisonId: comparison.id,
    });
  }

  /** The cheap early-out for a write path: one prefix seek on
   *  `tracker_comparison_member_user_tracker`, whose composite LEADS with
   *  `user`, so binding `user` alone still seeks rather than scans. */
  async participates(userId: string): Promise<boolean> {
    return (await this.members.listByUser(userId)).length > 0;
  }

  /**
   * "Moved" is NOT "some count changed": a bare META edit to `unit` or `target`
   * calls this too, because those resolve the owner's criterion in every
   * comparison the tracker is bound to (`memberCriterion`, `@pendi/types`) and
   * can redraw a whole chart without a single day changing. So never skip the
   * fan-out because the series looks the same.
   *
   * Fire-and-forget BY CONTRACT: it runs on the log write path, where the only
   * thing that matters is that the log was saved.
   */
  trackerChanged(userId: string, trackerId: string): void {
    if (!this.realtime) return;
    void this.fanOutTracker(userId, trackerId).catch((e) =>
      this.log.debug(`Comparison fan-out skipped: ${String(e)}`),
    );
  }

  private async fanOutTracker(
    userId: string,
    trackerId: string,
  ): Promise<void> {
    // Scoped by user as well as tracker — see the repository's note on why.
    const bindings = await this.members.listByTracker(userId, trackerId);
    for (const binding of bindings) {
      if (binding.status !== 'accepted') continue;
      const comparison = await this.comparisons.byId(binding.comparison);
      if (!comparison) continue;
      const rows = (
        await this.members.listByComparison(binding.comparison)
      ).filter((m) => m.status === 'accepted');
      const live = await this.liveIds(comparison, rows);
      // The logger's OWN consent has to be live: a series nobody may read is not
      // a series whose changes anybody is told about.
      if (!live.has(userId)) continue;
      const reachable = await this.visibleIds(userId, live);
      // The logger is NOT filtered out: their optimistic count covers the
      // TRACKER, while a comparison series is computed from everybody's days at
      // once, so they have nothing to recompute and must re-read like anyone
      // else.
      if (!reachable.size) continue;
      this.realtime?.emitToUsers(reachable, {
        type: 'comparison.changed',
        comparisonId: comparison.id,
      });
    }
  }
}
