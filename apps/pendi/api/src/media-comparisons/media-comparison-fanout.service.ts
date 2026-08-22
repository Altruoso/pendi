import { Injectable, Logger, Optional } from '@nestjs/common';
import {
  CircleMembershipRepository,
  FriendshipRepository,
  MediaComparisonMemberRepository,
  MediaComparisonRepository,
  UserBlockRepository,
  type MediaComparisonMemberRow,
  type MediaComparisonRow,
} from '@pendi/data';
import { RealtimeService } from '../realtime/realtime.service';
import {
  liveMemberIds,
  visibleMemberIds,
} from '../tracker-comparisons/comparison-audience';

/**
 * Emits `media.comparison.changed` and never `comparison.changed`, whose
 * `comparisonId` addresses `tracker_comparison` — a client refetching the wrong
 * table gets a miss indistinguishable from a deletion.
 *
 * **The event is coarse ON PURPOSE**, carrying an id and nothing else, so
 * recipients must re-read and the per-viewer consent rules the socket does not
 * know still apply. Every fan-out is filtered through {@link liveMemberIds}, and
 * every fan-out CAUSED BY A PERSON through that person's blocks as well: the
 * timing of an event is itself information about them.
 */
@Injectable()
export class MediaComparisonFanoutService {
  private readonly log = new Logger('MediaComparisonFanout');

  constructor(
    private readonly comparisons: MediaComparisonRepository,
    private readonly members: MediaComparisonMemberRepository,
    private readonly friendships: FriendshipRepository,
    private readonly circleMembers: CircleMembershipRepository,
    private readonly blocks: UserBlockRepository,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  /** Who is still in the audience at all: absolute and viewer-INDEPENDENT. */
  liveIds(
    comparison: Pick<MediaComparisonRow, 'scope' | 'audienceId' | 'owner'>,
    members: readonly MediaComparisonMemberRow[],
  ): Promise<Set<string>> {
    return liveMemberIds(
      { friendships: this.friendships, circleMembers: this.circleMembers },
      comparison,
      members,
    );
  }

  /** What ONE person may see of that audience. Fails closed when the block list
   *  cannot be read ({@link visibleMemberIds}). */
  visibleIds(
    viewerId: string,
    live: ReadonlySet<string>,
  ): Promise<Set<string>> {
    return visibleMemberIds(this.blocks, viewerId, live);
  }

  /**
   * For a DELETION, which must capture the live set before the membership rows
   * {@link changed} would read are gone.
   */
  emitTo(userIds: readonly string[], comparisonId: string): void {
    if (!this.realtime || !userIds.length) return;
    this.realtime.emitToUsers(userIds, {
      type: 'media.comparison.changed',
      comparisonId,
    });
  }

  /**
   * PENDING members hear it too: an invitation IS the news, and a pending
   * invitee is a member who may read the comparison.
   *
   * `actor` is whoever caused it. They are dropped (their own client holds the
   * HTTP response) and so is anyone on either side of a block with them, since
   * an event attributable to a person is a thing that person is doing.
   *
   * `also` carries whoever has left `members` and still needs to hear it, so
   * their own devices drop the comparison. Applied AFTER those filters, because
   * that person is always the actor themselves.
   */
  async changed(
    comparison: MediaComparisonRow,
    members: readonly MediaComparisonMemberRow[],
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
      type: 'media.comparison.changed',
      comparisonId: comparison.id,
    });
  }

  /**
   * Somebody's position on a title moved — progress marked, or the copy
   * untracked out from under it. The untracked case reads the same way because
   * the membership row outlives the copy, its `media` pointer left dangling
   * rather than cleared (`MediaComparisonMemberRepository.bind`), so the seek
   * still finds the comparisons and the re-read reports that member as having
   * nothing to show rather than as gone.
   *
   * Fire-and-forget BY CONTRACT: it never awaits into the caller and swallows
   * its own failures, so a database hiccup costs somebody a refresh rather than
   * their place in the show.
   */
  mediaChanged(userId: string, mediaId: string): void {
    if (!this.realtime) return;
    void this.fanOutMedia(userId, mediaId).catch((e) =>
      this.log.debug(`Media comparison fan-out skipped: ${String(e)}`),
    );
  }

  private async fanOutMedia(userId: string, mediaId: string): Promise<void> {
    const bindings = await this.members.listByMedia(userId, mediaId);
    for (const binding of bindings) {
      if (binding.status !== 'accepted') continue;
      const comparison = await this.comparisons.byId(binding.comparison);
      if (!comparison) continue;
      const rows = (
        await this.members.listByComparison(binding.comparison)
      ).filter((m) => m.status === 'accepted');
      const live = await this.liveIds(comparison, rows);
      // The marker's OWN consent has to be live too: a position nobody may read
      // is not a position whose changes anybody gets told about.
      if (!live.has(userId)) continue;
      const reachable = await this.visibleIds(userId, live);
      // WATCHERS are in this set deliberately: `kind` decides whose position is
      // SHOWN, never who may hear that one moved. So is the marker — the
      // comparison's progress is a join across every member, so their own client
      // has nothing to recompute, and their other devices know nothing at all.
      if (!reachable.size) continue;
      this.realtime?.emitToUsers(reachable, {
        type: 'media.comparison.changed',
        comparisonId: comparison.id,
      });
    }
  }
}
