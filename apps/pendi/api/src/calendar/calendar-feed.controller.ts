import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { CalendarFeed, CalendarFeedResponse } from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import {
  CalendarFeedService,
  FeedRateLimited,
  clientKeyFrom,
  feedUrlFrom,
} from './calendar-feed.service';

/**
 * PUBLIC, DELIBERATELY UNGUARDED. Google's and Apple's subscription fetchers
 * poll anonymously — they cannot send a bearer token or carry a session cookie —
 * so a URL behind `AuthGuard` is subscribable in name only (it 401s the moment
 * it leaves the browser). The per-user feed token IS the credential here.
 *
 * TWO RULES FOR ANYONE EDITING THIS FILE:
 *  1. Never add `@CurrentUserId()` to this controller. It reads `req.userId`,
 *     which only `AuthGuard` sets, and returns `''` — silently — when the guard
 *     did not run. The user comes from the token, via the service, or nowhere.
 *  2. An unknown or rotated-away token answers 404, never 401 and never a
 *     distinct "expired". Any difference between "never existed" and "used to"
 *     is an oracle for someone walking the token space.
 *  3. Every management route returns through {@link respond}. A repository
 *     `CalendarFeed` carries `publicSalt`, and returning one directly — or
 *     spreading it — puts that secret in the response body. The `never` fields
 *     on `CalendarFeedResponse` only catch you if the handler declares that
 *     return type, so this is a rule, not just a type.
 */
@Controller('calendar/feed')
export class CalendarFeedPublicController {
  constructor(private readonly feeds: CalendarFeedService) {}

  @Get(':token.ics')
  async feed(
    @Param('token') token: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    let ics: string | null;
    try {
      // Budgets are charged to the CALLER, not the token — the token is
      // attacker-supplied, so a per-token budget never fires for the flood and
      // enumeration traffic it is meant to stop.
      ics = await this.feeds.renderByToken(token, clientKeyFrom(req));
    } catch (err) {
      if (err instanceof FeedRateLimited) {
        throw new HttpException(
          'Slow down a little.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw err;
    }
    if (ics === null) throw new NotFoundException();

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    // INLINE, not attachment: subscription clients read the body in place, and
    // `attachment` makes a browser download the file instead of previewing it.
    res.setHeader('Content-Disposition', 'inline; filename="pendi.ics"');
    // The URL is a capability. Keep it out of shared caches and search indexes.
    res.setHeader('Cache-Control', 'private, max-age=900');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    return ics;
  }
}

/**
 * Managing the feed — reading the URL to paste, and rotating it. These DO
 * require a session; they hand out and revoke the capability the public route
 * above honours.
 */
@Controller('calendar/feed')
@UseGuards(AuthGuard)
export class CalendarFeedController {
  constructor(private readonly feeds: CalendarFeedService) {}

  /** The user's token + ready-to-paste subscription URL (minted on first read). */
  @Get()
  async current(
    @CurrentUserId() userId: string,
    @Req() req: Request,
  ): Promise<CalendarFeedResponse> {
    const feed = await this.feeds.getOrCreate(userId);
    return respond(feed, feedUrlFrom(req, feed.token));
  }

  /** Mint a fresh token. Existing subscriptions stop resolving immediately —
   *  this is the revoke button, so the UI confirms before calling it. */
  @Post('rotate')
  async rotate(
    @CurrentUserId() userId: string,
    @Req() req: Request,
  ): Promise<CalendarFeedResponse> {
    const feed = await this.feeds.rotate(userId);
    return respond(feed, feedUrlFrom(req, feed.token, '/rotate'));
  }
}

/**
 * Name every field that leaves the server.
 *
 * NOT `{ ...feed, url }`. The row carries `publicSalt` — the secret that keeps
 * the public feed's uids opaque — plus internal bookkeeping, and a spread does
 * not trigger TypeScript's excess-property check, so that idiom would put the
 * salt in the response body with nothing complaining. `CalendarFeedResponse`
 * types those fields as `never` precisely so the spread fails to compile and
 * lands you here instead.
 */
export function respond(
  feed: CalendarFeed,
  url: string,
  publicUrl?: string,
): CalendarFeedResponse {
  return {
    token: feed.token,
    url,
    createdAt: feed.createdAt,
    ...(feed.rotatedAt ? { rotatedAt: feed.rotatedAt } : {}),
    ...(feed.publicRotatedAt ? { publicRotatedAt: feed.publicRotatedAt } : {}),
    // Reported together: the settings surface reads `publicToken` to know
    // whether the busy link is on, and `publicUrl` is what it shows. Both are
    // absent when the feed is off, which is the same signal the route gives.
    ...(feed.publicToken
      ? {
          publicToken: feed.publicToken,
          ...(publicUrl ? { publicUrl } : {}),
        }
      : {}),
  };
}
