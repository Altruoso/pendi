import { Module } from '@nestjs/common';
import { ComparisonFanoutService } from './comparison-fanout.service';

/**
 * Just the live-update fan-out, in a module of its own so both sides can import
 * it: `TrackerComparisonsModule` (which imports `TrackerModule` to read a
 * derived member's series) and `TrackerModule` (whose write paths announce a
 * new log). Importing the comparisons module from the tracker module instead
 * would close that loop into a cycle. Repositories and the realtime hub are
 * both global, so this module imports nothing.
 */
@Module({
  providers: [ComparisonFanoutService],
  exports: [ComparisonFanoutService],
})
export class ComparisonFanoutModule {}
