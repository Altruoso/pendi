import { Module } from '@nestjs/common';
import { ComparisonFanoutModule } from './comparison-fanout.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TrackerModule } from '../tracker/tracker.module';
import { TrackerComparisonsController } from './tracker-comparisons.controller';
import { TrackerComparisonsService } from './tracker-comparisons.service';

/**
 * Tracker comparisons — one metric, watched side by side by two friends or a
 * circle. Repositories come from the global DbModule; `TrackerModule` supplies
 * `TrackerService` so a DERIVED member's series can be computed on read (there
 * is nothing stored to read for those); `NotificationsModule` sends the
 * invitation, so blocks, prefs and quiet hours are honoured by the one place
 * that knows about them.
 */
@Module({
  imports: [ComparisonFanoutModule, TrackerModule, NotificationsModule],
  controllers: [TrackerComparisonsController],
  providers: [TrackerComparisonsService],
})
export class TrackerComparisonsModule {}
