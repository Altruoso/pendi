import { Module } from '@nestjs/common';
import { MediaComparisonFanoutService } from './media-comparison-fanout.service';

/**
 * Just the live-update fan-out, in a module of its own so both sides can import
 * it: `MediaComparisonsModule` (membership changes) and `MediaModule` (whose
 * write paths announce that somebody moved — an episode marked, or the copy it
 * was marked on untracked).
 *
 * The alternative — `MediaModule` importing `MediaComparisonsModule` for the
 * one service it wants — is the edge `media-comparisons.module.ts` has always
 * forbidden in the other direction, and taking it would leave the comparisons
 * module one convenience import away from closing the loop. This is the "fan-out
 * sibling both sides import" that module names as the answer. Repositories and
 * the realtime hub are both global, so this module imports nothing.
 */
@Module({
  providers: [MediaComparisonFanoutService],
  exports: [MediaComparisonFanoutService],
})
export class MediaComparisonFanoutModule {}
