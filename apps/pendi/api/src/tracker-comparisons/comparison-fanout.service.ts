import { Injectable, Logger, Optional } from '@nestjs/common';
import {
  CircleMembershipRepository,
  ComparisonMemberRepository,
  FriendshipRepository,
  TrackerComparisonRepository,
  type ComparisonMemberRow,
  type TrackerComparisonRow,
} from '@pendi/data';
import { RealtimeService } from '../realtime/realtime.service';
import { liveMemberIds } from './comparison-audience';

/**
 * Who hears that a comparison moved.
 *
 * Split out of {@link TrackerComparisonsService} because TWO callers need it
 * and they cannot import each other: the comparisons service (membership
 * changes) and `TrackerService` (a log landing on a bound tracker, which is the
 * event that makes the chart feel live). It carries no state, so it lives in
 * its own tiny module that both import — the comparisons module already imports
 * the tracker module for the derived-series read, and a second edge back the
 * other way would be a dependency cycle.
 *
 * Every fan-out here is filtered through {@link liveMemberIds} rather than the
 * membership rows alone. `comparison.changed` carries only an id, so a stale
 * recipient would refetch and be told the comparison is gone — but the EVENT
 * ITSELF is information: it says a particular comparison changed at a
 * particular moment. Someone who has been unfriended does not get that timing
 * signal about the person who unfriended them.
 */
@Injectable()
export class ComparisonFanoutService {
  private readonly log = new Logger('ComparisonFanout');

  constructor(
    private readonly comparisons: TrackerComparisonRepository,
    private readonly members: ComparisonMemberRepository,
    private readonly friendships: FriendshipRepository,
    private readonly circleMembers: CircleMembershipRepository,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  /** The live subset of these member rows — see {@link liveMemberIds}. */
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

  /**
   * Emit to an audience that has ALREADY been resolved — the one case where
   * {@link changed} cannot help, because the membership rows it would read no
   * longer exist. Deletion captures the live set first and hands it here.
   */
  emitTo(userIds: readonly string[], comparisonId: string): void {
    if (!this.realtime || !userIds.length) return;
    this.realtime.emitToUsers(userIds, {
      type: 'comparison.changed',
      comparisonId,
    });
  }

  /**
   * Tell a comparison's people it changed.
   *
   * PENDING members are included on purpose: an invitation is the news, and a
   * pending invitee is a member who may read the comparison. `also` carries
   * whoever is no longer in `members` but still needs to hear it — the person
   * who just left or was declined out, whose own list must drop it — and
   * `exclude` drops the actor, whose client already knows what it just did.
   */
  async changed(
    comparison: TrackerComparisonRow,
    members: readonly ComparisonMemberRow[],
    opts: {
      acceptedOnly?: boolean;
      exclude?: string;
      also?: readonly string[];
    } = {},
  ): Promise<void> {
    if (!this.realtime) return;
    const rows = opts.acceptedOnly
      ? members.filter((m) => m.status === 'accepted')
      : members;
    const live = await this.liveIds(comparison, rows);
    const ids = [...live, ...(opts.also ?? [])].filter(
      (id) => id !== opts.exclude,
    );
    if (!ids.length) return;
    this.realtime.emitToUsers(ids, {
      type: 'comparison.changed',
      comparisonId: comparison.id,
    });
  }

  /**
   * Whether this person is in any comparison at all.
   *
   * The cheap early-out for a write path that would otherwise enumerate
   * something to find out there was nobody to tell — one indexed read against
   * `tracker_comparison_member_user`, and for the overwhelming majority of
   * users the answer is no.
   */
  async participates(userId: string): Promise<boolean> {
    return (await this.members.listByUser(userId)).length > 0;
  }

  /**
   * A tracker's numbers moved — nudge the other accepted members of every
   * comparison it feeds.
   *
   * Fire-and-forget BY CONTRACT: this runs on the log write path, where the
   * only thing that matters is that the log is saved. It never awaits into the
   * caller and it swallows its own failures, so a database hiccup in the
   * fan-out costs somebody a refresh, never their glass of water.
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
      // The logger's OWN consent has to be live too: a series nobody may read
      // is not a series whose changes anybody gets told about.
      if (!live.has(userId)) continue;
      const others = [...live].filter((id) => id !== userId);
      if (!others.length) continue;
      this.realtime?.emitToUsers(others, {
        type: 'comparison.changed',
        comparisonId: comparison.id,
      });
    }
  }
}
