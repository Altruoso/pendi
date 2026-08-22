import { Module } from '@nestjs/common';
import { PlansModule } from '../plans/plans.module';
import {
  CalendarFeedController,
  CalendarFeedPublicController,
  CalendarPublicFeedController,
} from './calendar-feed.controller';
import { CalendarFeedService } from './calendar-feed.service';

/**
 * Publishing the user's plan as a subscribable ICS feed, authenticated by a
 * per-user token because an external calendar client cannot send a bearer. Two
 * feeds, two independently revocable tokens: the full private calendar, and the
 * free/busy one that is off by default.
 *
 * **GUARD FOOTGUN.** Guards are applied PER CONTROLLER here — there is no
 * `@Public()` decorator — and TWO of the three below are deliberately unguarded.
 * `CurrentUserId` returns `''` when the guard did not run, so neither may ever
 * read the current user: both resolve the owner from the token and 404 on null.
 * On the busy feed that null also covers "the owner switched the link off",
 * which must stay indistinguishable from an unknown token. Do not register a
 * global guard; it would break every other unguarded route in the API.
 *
 * `CalendarFeedController` is the guarded management surface, and the only one
 * of the three that may see a session.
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
