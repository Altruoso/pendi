import { Module } from '@nestjs/common';
import { PlansModule } from '../plans/plans.module';
import {
  CalendarFeedController,
  CalendarFeedPublicController,
} from './calendar-feed.controller';
import { CalendarFeedService } from './calendar-feed.service';

/**
 * Outbound calendar interop: publishing the user's plan as a subscribable ICS
 * feed, authenticated by the per-user `calendar_feed` token rather than a bearer
 * (an external calendar client can't send one).
 *
 * GUARD FOOTGUN: there is no `@Public()` decorator in this API; guards are
 * applied PER CONTROLLER. `CalendarFeedPublicController` is intentionally
 * unguarded, and `CurrentUserId` returns `''` when the guard did not run — so
 * that controller never reads the current user. It resolves the user from the
 * token via `CalendarFeedRepository.byToken()` and treats a null result as 404.
 * Do not register a global guard; it would break every other unguarded route.
 *
 * Repositories (`CalendarFeedRepository`, `OverrideRepository`) come from the
 * @Global DbModule, so only `PlansModule` needs importing here — for
 * `PlansService.getSchedule`.
 */
@Module({
  imports: [PlansModule],
  controllers: [CalendarFeedPublicController, CalendarFeedController],
  providers: [CalendarFeedService],
  exports: [CalendarFeedService],
})
export class CalendarFeedModule {}
