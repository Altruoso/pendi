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
 * membership rows alone, and every fan-out CAUSED BY A PERSON is filtered
 * through that person's blocks as well. `comparison.changed` carries only an
 * id, so a stale recipient would refetch and be told the comparison is gone —
 * but the EVENT ITSELF is information: it says a particular comparison changed
 * at a particular moment. Someone who has been unfriended, or who is on either
 * side of a block, does not get that timing signal about the other person.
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

  /** Who is still in the audience at all — see {@link liveMemberIds}. Absolute
   *  and viewer-independent: it decides who may open the comparison and who is
   *  eligible to look after it. */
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

  /** What ONE person may see of that audience — see {@link visibleMemberIds}.
   *  Everything a viewer is shown, and every fan-out attributable to an actor,
   *  goes through this. */
  visibleIds(
    viewerId: string,
    live: ReadonlySet<string>,
  ): Promise<Set<string>> {
    return visibleMemberIds(this.blocks, viewerId, live);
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
   * pending invitee is a member who may read the comparison.
   *
   * `actor` is whoever caused it. They are dropped (their own client already
   * knows what it just did) and so is anyone on either side of a block with
   * them — an event attributable to a person is a thing that person is doing,
   * and somebody who blocked them should not be able to watch them do it.
   *
   * `also` carries whoever is no longer in `members` but still needs to hear it
   * — the person who just left, whose own devices must drop the comparison. It
   * is applied AFTER those filters, because it names one specific person and
   * that person is always the actor themselves.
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

  /**
   * Whether this person is in any comparison at all.
   *
   * The cheap early-out for a write path that would otherwise enumerate
   * something to find out there was nobody to tell — one indexed read, a
   * prefix seek on `tracker_comparison_member_user_tracker` (the composite
   * leads with `user`, so binding `user` alone still seeks rather than scans),
   * and for the overwhelming majority of users the answer is no.
   */
  async participates(userId: string): Promise<boolean> {
    return (await this.members.listByUser(userId)).length > 0;
  }

  /**
   * A tracker moved — nudge every accepted member of every comparison it feeds,
   * the person who caused it included.
   *
   * **Not only its NUMBERS, and the difference is worth being exact about,
   * because the obvious optimisation here is wrong.** `TrackerService` also
   * calls this for a bare META edit to a tracker's `unit` or `target`: those two
   * resolve their owner's completion criterion in every comparison the tracker
   * is bound to (`memberCriterion` in @pendi/types), so moving a goal moves the
   * denominator everybody else's chart draws that person against, and can take
   * the whole chart between its two axes without a single day changing. Reading
   * this method as "announce ⇒ some count changed" invites the one change that
   * would break it — skipping the fan-out when the series looks the same — and
   * that would sever exactly the delivery a goal edit depends on.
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
      // And nobody on either side of a block with them hears it. This is the
      // same filter the READ path applies, for the same reason and against the
      // same data — the nudge is about one person's days, or about what their
      // days are now measured against, and a block has to stop either of those
      // reaching the other person by every route it has.
      const reachable = await this.visibleIds(userId, live);
      // The logger hears this too, and that is not redundant with their own
      // write. Their client holds an optimistic count for the TRACKER, but a
      // comparison series is computed from everybody's days at once — the band,
      // each typical, which points sit off-scale — so the logging tab has
      // nothing to recompute for itself and must re-read like anyone else.
      // Leaving them out looked exactly like the bug it was: other people's
      // lines moving while your own stayed still until you reloaded. It also
      // reaches their OTHER devices, which know nothing about the write at all.
      if (!reachable.size) continue;
      this.realtime?.emitToUsers(reachable, {
        type: 'comparison.changed',
        comparisonId: comparison.id,
      });
    }
  }
}
