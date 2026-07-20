import { Module } from '@nestjs/common';

/**
 * Outbound calendar interop: publishing the user's plan as a subscribable ICS
 * feed, authenticated by the per-user `calendar_feed` token rather than a bearer
 * (an external calendar client can't send one).
 *
 * Skeleton — the feed controller/service land here.
 *
 * GUARD FOOTGUN for whoever fills this in: there is no `@Public()` decorator in
 * this API; guards are applied PER CONTROLLER. The feed route is intentionally
 * unguarded, and `CurrentUserId` returns `''` when the guard did not run — so
 * NEVER read the current user on the feed route. Resolve the user from the
 * token via `CalendarFeedRepository.byToken()` and treat a null result as 404.
 * Do not register a global guard; it would break every other unguarded route.
 */
@Module({
  imports: [],
  controllers: [],
  providers: [],
  exports: [],
})
export class CalendarFeedModule {}
