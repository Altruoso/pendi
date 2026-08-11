import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { MediaComparisonsController } from './media-comparisons.controller';
import { MediaComparisonsService } from './media-comparisons.service';

/**
 * Watching something together — one title, followed side by side by two friends
 * or a circle.
 *
 * Every repository it needs comes from the global `DbModule`, and
 * `NotificationsModule` sends the invitation so blocks, prefs and quiet hours
 * are honoured by the one place that knows about them.
 *
 * **No fan-out module, unlike the tracker comparison's**, and the absence is
 * deliberate rather than an omission. The two reasons that one exists do not
 * apply yet: its `liveIds`/`visibleIds` are free functions in
 * `comparison-audience.ts` which this service calls directly, and its realtime
 * cue rides a `comparison.changed` `RealtimeEvent` whose id addresses the
 * TRACKER comparison table. A media comparison needs a variant of its own, which
 * is a `@pendi/types` change this track did not own — see the hand-off. When it
 * lands, the natural shape is this module gaining a fan-out sibling, because the
 * second caller is the same one the tracker has: the write path that marks an
 * episode (`MediaController.updateTracked` → `listByMedia`).
 */
@Module({
  imports: [NotificationsModule],
  controllers: [MediaComparisonsController],
  providers: [MediaComparisonsService],
})
export class MediaComparisonsModule {}
