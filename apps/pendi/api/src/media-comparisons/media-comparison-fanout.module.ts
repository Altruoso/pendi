import { Module } from '@nestjs/common';
import { MediaComparisonFanoutService } from './media-comparison-fanout.service';

/**
 * Just the live-update fan-out, in a module of its own so `MediaComparisonsModule`
 * and `MediaModule` can both import it. `MediaModule` importing
 * `MediaComparisonsModule` for the one service it wants is the edge that module
 * forbids in the other direction, and would leave it one convenience import from
 * a cycle. Repositories and the realtime hub are global, so this imports nothing.
 */
@Module({
  providers: [MediaComparisonFanoutService],
  exports: [MediaComparisonFanoutService],
})
export class MediaComparisonFanoutModule {}
