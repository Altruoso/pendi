import { Module } from '@nestjs/common';
import { PlansModule } from '../plans/plans.module';
import {
  CalendarFeedController,
  CalendarFeedPublicController,
  CalendarPublicFeedController,
} from './calendar-feed.controller';
import { CalendarFeedService } from './calendar-feed.service';

/**
 * Outbound calendar interop: publishing the user's plan as a subscribable ICS
 * feed, authenticated by the per-user `calendar_feed` token rather than a bearer
 * (an external calendar client can't send one). Two feeds, two tokens:
 * `/calendar/feed/:token.ics` is the full private calendar, `/calendar/public/:token.ics`
 * is the free/busy one, off by default and independently revocable.
 *
 * GUARD FOOTGUN: there is no `@Public()` decorator in this API; guards are
 * applied PER CONTROLLER. TWO of the three controllers registered below are
 * intentionally unguarded — `CalendarFeedPublicController` (private feed) and
 * `CalendarPublicFeedController` (busy feed) — and `CurrentUserId` returns `''`
 * when the guard did not run, so NEITHER may ever read the current user. Both
 * resolve the user from the token via `CalendarFeedRepository` and treat a null
 * result as 404; on the busy feed that null also covers "the owner switched the
 * link off", which must stay indistinguishable from an unknown token. They live
 * in one file so this rule has one place to be read. Do not register a global
 * guard; it would break every other unguarded route.
 *
 * `CalendarFeedController` is the guarded management surface (read the urls,
 * rotate either token, switch the busy link on and off) and is the ONLY one of
 * the three that may see a session.
 *
 * Repositories (`CalendarFeedRepository`, `OverrideRepository`) come from the
 * @Global DbModule, so only `PlansModule` needs importing here — for
 * `PlansService.getSchedule`.
 */
@Module({
  imports: [PlansModule],
  controllers: [
    CalendarFeedPublicController,
    CalendarPublicFeedController,
    CalendarFeedController,
  ],
  providers: [CalendarFeedService],
  exports: [CalendarFeedService],
})
export class CalendarFeedModule {}
