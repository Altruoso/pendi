import { Module } from '@nestjs/common';
import { ComparisonFanoutService } from './comparison-fanout.service';

/**
 * The fan-out alone, in its own module so both sides can import it. The
 * comparisons module already imports the tracker module, so importing it BACK
 * from there would close the loop into a cycle.
 */
@Module({
  providers: [ComparisonFanoutService],
  exports: [ComparisonFanoutService],
})
export class ComparisonFanoutModule {}
