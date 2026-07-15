import { Module } from '@nestjs/common';
import { TrackerController } from './tracker.controller';
import { TrackerService } from './tracker.service';
import { TrackerDeriveService } from './tracker-derive.service';
import { PlansModule } from '../plans/plans.module';

// Repositories are provided globally by DbModule (@Global). PlansModule is
// imported for PlansService (the `plan` signal's balance history).
@Module({
  imports: [PlansModule],
  controllers: [TrackerController],
  providers: [TrackerService, TrackerDeriveService],
})
export class TrackerModule {}
