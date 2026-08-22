import { Injectable, Optional } from '@nestjs/common';
import type { TrackedMedia } from '@pendi/types';
import { MediaComparisonFanoutService } from '../media-comparisons/media-comparison-fanout.service';
import { TrackedMediaRepository } from './media.repository';

/**
 * Only the two writes that MOVE A PERSON'S POSITION, which every door — the
 * controller and the chat tools alike — routes through, because a cue issued in
 * a controller is one the chat door never sends.
 *
 * **Not a general facade over the repository, and must not grow into one.** Art,
 * covers and `setMeta` are still reached on the repository directly and announce
 * nothing. The read-time heal in `MediaController` stays outside deliberately:
 * it runs from a GET, and a repair discovered on one person's READ fanning out
 * to others is a decision docs/MESSAGING.md holds open.
 */
@Injectable()
export class TrackedMediaService {
  constructor(
    private readonly tracked: TrackedMediaRepository,
    /** Optional so a test that only cares about the mark need not stand up a
     *  socket. `media-fanout.wiring.esm.spec.ts` is what asks the assembled
     *  graph whether the binding is really there. */
    @Optional()
    private readonly comparisons?: MediaComparisonFanoutService,
  ) {}

  /** Never awaited: the fan-out is a courtesy to other people's views, and the
   *  write must land whether or not it succeeds. */
  private announce(userId: string, mediaId: string): void {
    this.comparisons?.mediaChanged(userId, mediaId);
  }

  /** The cue fires on the whole patch, not on `watchedEpisodes` growing:
   *  completing, reopening and un-marking move a position too. A write that
   *  matched nothing announces nothing — a delete landed in between. */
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

  /** Announced AFTER the delete, so the refetch it triggers cannot read the row
   *  back. The membership row outlives it, so the audience still resolves. */
  async untrack(userId: string, id: string): Promise<void> {
    await this.tracked.untrack(userId, id);
    this.announce(userId, id);
  }

  // The rest of `TrackedMediaPort`, delegated: none of it moves a position, so
  // none of it announces.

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
