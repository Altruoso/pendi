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
 * Who hears that a media comparison moved.
 *
 * The twin of {@link ComparisonFanoutService}, and split out for the same
 * reason rather than for symmetry: TWO callers need it and they cannot import
 * each other. `MediaComparisonsModule` (membership changes) and `MediaModule`
 * (an episode marked on a bound copy — the event that makes everybody's
 * position feel live — and that copy being untracked, which moves the same
 * position to nowhere). It carries no state, so it lives in its own
 * tiny module both import — and that is what keeps
 * `media-comparisons.module.ts`'s standing condition true, since the edge
 * `MediaModule → MediaComparisonsModule` never has to exist.
 *
 * It emits `media.comparison.changed` and never `comparison.changed`: that
 * event's `comparisonId` addresses `tracker_comparison`, and one event carrying
 * ids from two tables would send every client's refetch to the wrong endpoint,
 * silently, because a miss looks exactly like a comparison that was deleted.
 *
 * **The event is coarse ON PURPOSE, and that is a privacy property rather than
 * a shortcut.** It carries an id and nothing else — no actor, no media row, no
 * episode number — so membership changes and progress marks are indistinguishable
 * on the wire. A finer event, or a second one split out for progress, would
 * broadcast WHICH member just watched an episode to everybody on the stream;
 * recipients re-read `GET /media-comparisons/:id/progress`, which applies the
 * per-viewer consent rules the socket does not know.
 *
 * Every fan-out is filtered through {@link liveMemberIds} rather than the
 * membership rows alone, and every fan-out CAUSED BY A PERSON through that
 * person's blocks as well. Even carrying only an id, the EVENT ITSELF is
 * information: it says a particular comparison changed at a particular moment.
 * Somebody who has been unfriended, or who is on either side of a block, does
 * not get that timing signal about the other person.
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

  /** Who is still in the audience at all — see {@link liveMemberIds}. Absolute
   *  and viewer-independent: it decides who may open the comparison and who is
   *  eligible to look after it. */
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

  /** What ONE person may see of that audience — see {@link visibleMemberIds},
   *  which fails closed when the block list cannot be read. */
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
      type: 'media.comparison.changed',
      comparisonId,
    });
  }

  /**
   * Tell a comparison's people it changed.
   *
   * PENDING members are included on purpose: an invitation is the news, and a
   * pending invitee is a member who may read the comparison. It is also what
   * makes the invitation appear in an open client at the same moment the push
   * goes out, rather than on next refresh.
   *
   * `actor` is whoever caused it. They are dropped (their own client already
   * knows what it just did, and holds the HTTP response) and so is anyone on
   * either side of a block with them — an event attributable to a person is a
   * thing that person is doing, and somebody who blocked them should not be
   * able to watch them do it.
   *
   * `also` carries whoever is no longer in `members` but still needs to hear it
   * — the person who just left, whose own devices must drop the comparison. It
   * is applied AFTER those filters, because it names one specific person and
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
   * Somebody's position on a title moved — they marked progress on their copy,
   * or untracked the copy out from under it — so nudge every accepted member of
   * every comparison that copy feeds, the person who caused it included.
   *
   * The untracked case reads the same way because the membership row outlives
   * the copy: its `media` pointer is left dangling rather than cleared (see
   * `MediaComparisonMemberRepository.bind`), so the seek below still finds the
   * comparisons to announce, and the recipients' re-read reports the member as
   * having nothing to show rather than as gone.
   *
   * **No `participates`-style early-out, unlike the tracker's fan-out, and the
   * asymmetry is the point rather than an oversight.** That one needs a cheap
   * question first because a mark there names a SYSTEM, so answering "which
   * trackers does this touch" means listing the user's whole shelf. Either
   * caller here already names the exact `tracked_media` row, so `listByMedia`
   * IS the cheap question: one two-column indexed seek on
   * `media_comparison_member_user_media`, which for the overwhelming majority of
   * users returns nothing and stops here.
   *
   * Fire-and-forget BY CONTRACT: this runs on write paths where the only thing
   * that matters is that the write itself is saved. It never awaits into the
   * caller and it swallows its own failures, so a database hiccup in the fan-out
   * costs somebody a refresh, never their place in the show.
   */
  mediaChanged(userId: string, mediaId: string): void {
    if (!this.realtime) return;
    void this.fanOutMedia(userId, mediaId).catch((e) =>
      this.log.debug(`Media comparison fan-out skipped: ${String(e)}`),
    );
  }

  private async fanOutMedia(userId: string, mediaId: string): Promise<void> {
    // Scoped by user as well as media — see the repository's note on why.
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
      // And nobody on either side of a block with them hears it. The same
      // filter the READ path applies, for the same reason and against the same
      // data — the nudge is about how far one person has got, and a block has
      // to stop that reaching the other person by every route it has.
      const reachable = await this.visibleIds(userId, live);
      // WATCHERS are in this set, and deliberately: `kind` decides whose
      // position is shown, never who may hear that one moved. Somebody who
      // accepted as a watcher took the offer to follow along, and a live cue is
      // the whole of what following along means for them.
      //
      // The marker hears it too, and that is not redundant with their own
      // write. Their client holds an optimistic count for the TRACKED ROW, but
      // the comparison's progress is a join across every member at once, so the
      // watching-together view has nothing to recompute for itself and must
      // re-read like anyone else. It also reaches their OTHER devices, which
      // know nothing about the write at all.
      if (!reachable.size) continue;
      this.realtime?.emitToUsers(reachable, {
        type: 'media.comparison.changed',
        comparisonId: comparison.id,
      });
    }
  }
}
