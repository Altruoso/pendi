import { Module } from '@nestjs/common';
import { ComparisonFanoutModule } from './comparison-fanout.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TrackerModule } from '../tracker/tracker.module';
import { TrackerComparisonsController } from './tracker-comparisons.controller';
import { TrackerComparisonsService } from './tracker-comparisons.service';

/**
 * One metric, watched side by side (docs/COMPARISONS.md). `TrackerModule` is
 * needed because a DERIVED member has nothing stored and their series is
 * computed on read.
 */
@Module({
  imports: [ComparisonFanoutModule, TrackerModule, NotificationsModule],
  controllers: [TrackerComparisonsController],
  providers: [TrackerComparisonsService],
})
export class TrackerComparisonsModule {}
