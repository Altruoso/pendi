import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { MediaComparisonFanoutModule } from './media-comparison-fanout.module';
import { MediaComparisonsController } from './media-comparisons.controller';
import { MediaComparisonsService } from './media-comparisons.service';

/**
 * Watching something together — one title, followed side by side.
 *
 * **`MediaModule` may import this module; this module must never import
 * `MediaModule`.** Both sides publish `media.comparison.changed`, which is why
 * the fan-out lives in `MediaComparisonFanoutModule` and both import THAT;
 * wiring `MediaModule` in here for any convenience closes the cycle. This side
 * reaches `TrackedMediaRepository` through the global `DbModule` to keep that
 * true.
 */
@Module({
  imports: [MediaComparisonFanoutModule, NotificationsModule],
  controllers: [MediaComparisonsController],
  providers: [MediaComparisonsService],
})
export class MediaComparisonsModule {}
