import { Injectable, Optional } from '@nestjs/common';
import type { TrackedMedia } from '@pendi/types';
import { MediaComparisonFanoutService } from '../media-comparisons/media-comparison-fanout.service';
import { TrackedMediaRepository } from './media.repository';

/**
 * The tracked-media writes that MOVE A PERSON'S POSITION, and therefore have to
 * announce themselves to every comparison the row feeds.
 *
 * It exists for the reason {@link TrackerService} exists on the other side: a
 * playlist has more than one door onto it. `PATCH /media/track/:id` and the
 * `mark_watched` chat tool are the same act typed two ways, and so are
 * `DELETE /media/track/:id` and `untrack_media`. When the announcement lives in
 * the controller, the chat door writes straight through the repository and the
 * people watching alongside them are told nothing — which is what both chat
 * tools did before this service, and why the tracker side never had the same
 * hole (`chat.service.ts` binds `trackers` as the SERVICE).
 *
 * So the cue is issued HERE, once, and both doors that exist today go through
 * it: the controller calls these methods instead of the repository's, and
 * `ChatService` binds this class as the `trackedMedia` port.
 *
 * **That does not make forgetting impossible, and nothing in this file could.**
 * `TrackedMediaRepository` is still injectable and still writes — the heal in
 * `MediaController` reaches it on purpose, and says why — so a third door built
 * on the repository would write in silence exactly as the chat tools did. What
 * this buys is one place to route a door THROUGH, and a test per door asking
 * whether it still arrives: `media-fanout.wiring.esm.spec.ts` asks the assembled
 * graph about the chat binding, `media-progress-fanout.esm.spec.ts` drives the
 * controller and both tools against a real instance of this class.
 *
 * **This is not a general facade over the repository, and must not grow into
 * one.** What is here is the two announcing writes, plus the three port members
 * that carry no cue and are delegated so one object can satisfy
 * `TrackedMediaPort` whole. Every other write the controller makes to a tracked
 * row it reaches on the repository directly, announcing nothing — tracking a new
 * title, art, covers, `openToCompany`, `setMeta`, and the heal's completion
 * stamp.
 *
 * **TWO of those are visible to a comparison anyway, and both belong to the
 * heal.** Its `persist` callback writes `meta.episodes` through `setMeta`, which
 * `MediaComparisonsService.readProgress` publishes as
 * `MediaComparisonMemberProgress.total` — so a show that arrived without a
 * count gains one, and every companion's view goes from "6 watched" to "6 of
 * 12" with no cue. Its `complete:` callback writes `completedAt`, which the same
 * response carries. Neither announces, because the heal also runs from
 * `GET /media/tracked`, and a repair discovered on one person's READ fanning out
 * to other people is a decision docs/MESSAGING.md records and holds open — not
 * one this file makes quietly.
 */
@Injectable()
export class TrackedMediaService {
  constructor(
    private readonly tracked: TrackedMediaRepository,
    /** `@Optional()` for the same reason the controller's was: a live cue is a
     *  courtesy, and a test that only cares about the mark should not have to
     *  stand up a socket to get one. The cost of that decorator is
     *  `media-fanout.wiring.esm.spec.ts`, which asks the assembled graph
     *  whether the binding is really there. */
    @Optional()
    private readonly comparisons?: MediaComparisonFanoutService,
  ) {}

  /**
   * Every comparison this row feeds hears that somebody moved in it.
   *
   * Never awaited: the fan-out is a courtesy to other people's views, and the
   * write itself must land whether or not it succeeds. {@link
   * MediaComparisonFanoutService.mediaChanged} swallows its own failures for the
   * same reason.
   */
  private announce(userId: string, mediaId: string): void {
    this.comparisons?.mediaChanged(userId, mediaId);
  }

  /**
   * Patch watch progress, then tell the comparisons.
   *
   * The cue is fired on the PATCH as a whole rather than only when
   * `watchedEpisodes` grew: completing, reopening and un-marking all move this
   * person's position in the shared view, so a cue keyed to a longer episode
   * list would sit out three moves of the four.
   *
   * A write that matched NOTHING announces nothing. The row read fine and the
   * update still found no row — a delete landing in between — and a cue there
   * would announce a position the database never took.
   */
  async updateProgress(
    userId: string,
    id: string,
    patch: { watchedEpisodes?: number[]; completedAt?: string | null },
    opts?: { captureDay?: string },
  ): Promise<TrackedMedia | null> {
    const updated = await this.tracked.updateProgress(userId, id, patch, opts);
    if (updated) this.announce(userId, id);
    return updated;
  }

  /**
   * Drop the row, then tell the comparisons — the OTHER way a position moves,
   * and the worse direction to leave silent: this person now has nothing at all
   * to show in every comparison the row fed, while an audience that never hears
   * it goes on rendering the frontier the deleted row had.
   *
   * Announced AFTER the delete, so the refetch it triggers cannot read the row
   * back. The membership row outlives the copy with its pointer dangling — the
   * state `MediaComparisonMemberRepository.bind` names — so `listByMedia` still
   * resolves the audience.
   */
  async untrack(userId: string, id: string): Promise<void> {
    await this.tracked.untrack(userId, id);
    this.announce(userId, id);
  }

  // ── The rest of `TrackedMediaPort`, delegated ──────────────────────────────
  //    None of these moves a position, so none of them announces. They are here
  //    only so this one object satisfies the port a chat turn is handed, rather
  //    than the port being assembled from two objects at the binding site.

  track(
    userId: string,
    item: Omit<
      TrackedMedia,
      'id' | 'addedAt' | 'watchedEpisodes' | 'completedAt'
    >,
  ): Promise<TrackedMedia> {
    return this.tracked.track(userId, item);
  }

  listByUser(userId: string): Promise<TrackedMedia[]> {
    return this.tracked.listByUser(userId);
  }

  setMeta(
    userId: string,
    id: string,
    meta: TrackedMedia['meta'],
  ): Promise<void> {
    return this.tracked.setMeta(userId, id, meta);
  }
}
