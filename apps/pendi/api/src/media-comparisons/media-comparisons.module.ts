import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { MediaComparisonFanoutModule } from './media-comparison-fanout.module';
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
 * **`MediaComparisonFanoutModule` carries the live-update fan-out**, exactly as
 * `ComparisonFanoutModule` does for the tracker comparison, and for the same
 * reason rather than for symmetry: BOTH sides import it. This module publishes
 * `media.comparison.changed` on every membership change, and `MediaModule`
 * publishes it from the write paths that move where a member stands — a mark
 * and an untrack (`MediaController.updateTracked` / `untrack` → `listByMedia`)
 * — the second caller that made the split necessary.
 *
 * That second caller is why the sibling exists rather than `MediaModule` simply
 * importing THIS module for the one service it wants. The standing condition
 * still holds and is what the sibling protects:
 *
 *   **`MediaModule` may import this module, but this module must never import
 *   `MediaModule`.**
 *
 * Wire `MediaModule` in here for any convenience at all and the loop closes —
 * precisely the cycle `ComparisonFanoutModule` was carved out to avoid, arrived
 * at from the other direction. Note the one fact that keeps this module's side
 * clean: it reaches `TrackedMediaRepository` through the GLOBAL `DbModule`, not
 * through `MediaModule`.
 *
 * The consent rule itself still lives where it always did — `liveMemberIds` and
 * `visibleMemberIds` are free functions in `comparison-audience.ts`. The sibling
 * only wraps them, and this module's service reads them THROUGH that wrapper so
 * a read and a fan-out can never answer "who is in this" differently.
 */
@Module({
  imports: [MediaComparisonFanoutModule, NotificationsModule],
  controllers: [MediaComparisonsController],
  providers: [MediaComparisonsService],
})
export class MediaComparisonsModule {}
