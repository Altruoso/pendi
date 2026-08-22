import { Module } from '@nestjs/common';
import { TrackerController } from './tracker.controller';
import { TrackerService } from './tracker.service';
import { TrackerDeriveService } from './tracker-derive.service';
import { PlansModule } from '../plans/plans.module';
import { ComparisonFanoutModule } from '../tracker-comparisons/comparison-fanout.module';

// ComparisonFanoutModule lets a log write announce itself to the comparisons it
// feeds. It is the fan-out ALONE, not the comparisons module, which imports
// this one back for the derived-series read.
@Module({
  imports: [PlansModule, ComparisonFanoutModule],
  controllers: [TrackerController],
  providers: [TrackerService, TrackerDeriveService],
  exports: [TrackerService],
})
export class TrackerModule {}
