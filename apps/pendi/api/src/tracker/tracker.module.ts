import { Module } from '@nestjs/common';
import { TrackerController } from './tracker.controller';
import { TrackerService } from './tracker.service';
import { TrackerDeriveService } from './tracker-derive.service';
import { PlansModule } from '../plans/plans.module';
import { ComparisonFanoutModule } from '../tracker-comparisons/comparison-fanout.module';

// Repositories are provided globally by DbModule (@Global). PlansModule is
// imported for PlansService (the `plan` signal's balance history).
// ComparisonFanoutModule lets a log write announce itself to the comparisons it
// feeds; it is the fan-out ALONE and not the comparisons module, which imports
// this one back for the derived-series read.
// TrackerService is exported for that same derived read.
@Module({
  imports: [PlansModule, ComparisonFanoutModule],
  controllers: [TrackerController],
  providers: [TrackerService, TrackerDeriveService],
  exports: [TrackerService],
})
export class TrackerModule {}
