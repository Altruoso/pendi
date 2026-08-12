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
 * deliberate rather than an omission — but not for the reason the shape
 * suggests. `ComparisonFanoutModule` does not exist because fan-out is big; it
 * exists so BOTH sides can import it, since `TrackerComparisonsModule` already
 * imports `TrackerModule` (to read a derived member's series) and importing the
 * comparisons module back from the tracker module would close that loop into a
 * dependency cycle. Read that module's own doc before changing anything here.
 *
 * Nothing needs the split yet: `liveIds`/`visibleIds` are free functions in
 * `comparison-audience.ts` that this service calls directly, and nothing here
 * fans a realtime cue out. The variant this was waiting on now EXISTS —
 * `media.comparison.changed` in `@pendi/types`, separate from
 * `comparison.changed` because that id addresses the TRACKER comparison table —
 * but no code publishes it yet.
 *
 * **When something does, the second caller is the episode-marking write
 * path (`MediaController.updateTracked` → `listByMedia`), and the cycle
 * question becomes live.** Today it is not, and only because of one fact worth
 * stating rather than leaving for someone to rediscover: this module reaches
 * `TrackedMediaRepository` through the GLOBAL `DbModule`, not through
 * `MediaModule`. So the standing condition is:
 *
 *   **`MediaModule` may import this module, but this module must never import
 *   `MediaModule`.**
 *
 * Wire `MediaModule` in here for any convenience at all and the loop closes —
 * which is precisely the cycle `ComparisonFanoutModule` was carved out to avoid,
 * arrived at from the other direction. If this module ever genuinely needs
 * something only `MediaModule` provides, the answer is a fan-out sibling both
 * sides import, not an edge back.
 */
@Module({
  imports: [NotificationsModule],
  controllers: [MediaComparisonsController],
  providers: [MediaComparisonsService],
})
export class MediaComparisonsModule {}
