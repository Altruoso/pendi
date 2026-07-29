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
  type RenderedFeed,
  apiRootFrom,
  clientKeyFrom,
  etagMatches,
  feedUrlFrom,
  publicFeedUrlFrom,
} from './calendar-feed.service';

/**
 * The path both feed controllers below hang off, and the base every management
 * route reports its urls relative to. Kept beside the `@Controller` strings it
 * mirrors: `apiRootFrom` removes the calling route's path from `originalUrl` to
 * recover the api root, so these have to agree with the decorators or the urls
 * handed to the user come out wrong.
 */
const FEED_ROOT = '/calendar/feed';

/**
 * PUBLIC, DELIBERATELY UNGUARDED — and there are now TWO such controllers in
 * this file (this one and {@link CalendarPublicFeedController}). Google's and
 * Apple's subscription fetchers poll anonymously — they cannot send a bearer
 * token or carry a session cookie — so a URL behind `AuthGuard` is subscribable
 * in name only (it 401s the moment it leaves the browser). The per-user feed
 * token IS the credential here.
 *
 * THREE RULES FOR ANYONE EDITING THIS FILE:
 *  1. Never add `@CurrentUserId()` to an unguarded controller. It reads
 *     `req.userId`, which only `AuthGuard` sets, and returns `''` — silently —
 *     when the guard did not run. The user comes from the token, via the
 *     service, or nowhere.
 *  2. An unknown or rotated-away token answers 404, never 401 and never a
 *     distinct "expired". Any difference between "never existed" and "used to"
 *     is an oracle for someone walking the token space. On the PUBLIC busy feed
 *     that rule covers a third case too: a feed whose owner switched the link
 *     off must be indistinguishable from a token that never existed, or the
 *     route confirms which guessed tokens belong to real accounts.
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
  feed(
    @Param('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    // Budgets are charged to the CALLER, not the token — the token is
    // attacker-supplied, so a per-token budget never fires for the flood and
    // enumeration traffic it is meant to stop.
    return serveFeed(req, res, 'pendi.ics', () =>
      this.feeds.renderByToken(token, clientKeyFrom(req)),
    );
  }
}

/**
 * The PUBLIC free/busy feed: same times, same recurrence, no titles and no
 * notes. Off by default — the presence of `publicToken` on the row is the
 * on-switch — and a separate token from the private feed, so the two are
 * independently revocable.
 *
 * Same posture as {@link CalendarFeedPublicController} in every respect, which
 * is why it lives in the same file: the module's GUARD FOOTGUN comment names
 * this file, and the three rules in the block above govern both classes. Never
 * `@CurrentUserId()`; 404 for unknown, rotated AND switched-off alike.
 */
@Controller('calendar/public')
export class CalendarPublicFeedController {
  constructor(private readonly feeds: CalendarFeedService) {}

  @Get(':token.ics')
  feed(
    @Param('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    return serveFeed(req, res, 'pendi-busy.ics', () =>
      this.feeds.renderPublicByToken(token, clientKeyFrom(req)),
    );
  }
}

/**
 * Managing the feed — reading the urls to paste, rotating them, and switching
 * the public busy link on and off. These DO require a session; they hand out and
 * revoke the capabilities the two unguarded routes above honour.
 *
 * `GET /calendar/feed/public/...` CANNOT collide with `:token.ics` on the
 * unguarded controller, and it is worth saying so because it is exactly what a
 * later refactor breaks: that pattern requires a literal `.ics` at the end of a
 * single path segment, and a feed token is base64url, which contains no `.` at
 * all. So no real token can ever swallow a `public/...` path, and no
 * `public/...` path can ever be mistaken for a token. Keep the `.ics` suffix in
 * the route — drop it and every management path below starts matching the
 * unguarded handler instead.
 */
@Controller('calendar/feed')
@UseGuards(AuthGuard)
export class CalendarFeedController {
  constructor(private readonly feeds: CalendarFeedService) {}

  /** The user's tokens + ready-to-paste subscription urls (minted on first
   *  read). `publicUrl` is present only while the busy link is on. */
  @Get()
  async current(
    @CurrentUserId() userId: string,
    @Req() req: Request,
  ): Promise<CalendarFeedResponse> {
    return report(await this.feeds.getOrCreate(userId), req, FEED_ROOT);
  }

  /** Mint a fresh PRIVATE token. Existing subscriptions stop resolving
   *  immediately — this is the revoke button, so the UI confirms before calling
   *  it. The public busy link is untouched. */
  @Post('rotate')
  async rotate(
    @CurrentUserId() userId: string,
    @Req() req: Request,
  ): Promise<CalendarFeedResponse> {
    return report(await this.feeds.rotate(userId), req, `${FEED_ROOT}/rotate`);
  }

  /** Switch the public busy-only link ON. Idempotent: an already-on feed keeps
   *  its url, so a double tap or a retried request never hands the user a
   *  different one. */
  @Post('public/enable')
  async enablePublic(
    @CurrentUserId() userId: string,
    @Req() req: Request,
  ): Promise<CalendarFeedResponse> {
    return report(
      await this.feeds.enablePublic(userId),
      req,
      `${FEED_ROOT}/public/enable`,
    );
  }

  /**
   * Switch it OFF. The url stops resolving immediately, and turning it back on
   * later mints a genuinely new one rather than resurrecting the retired url.
   *
   * POST rather than DELETE despite being a deletion: the shared client's
   * `del()` sends no body and never parses one, so a DELETE here could not
   * return the refreshed `CalendarFeedResponse` the settings surface re-renders
   * from — it would have to follow up with a GET and show a stale toggle in
   * between.
   */
  @Post('public/disable')
  async disablePublic(
    @CurrentUserId() userId: string,
    @Req() req: Request,
  ): Promise<CalendarFeedResponse> {
    return report(
      await this.feeds.disablePublic(userId),
      req,
      `${FEED_ROOT}/public/disable`,
    );
  }

  /** Fresh public token, same salt: subscribers get a new url without every
   *  event in their calendar changing identity. A no-op when the link is off —
   *  rotating something switched off would otherwise publish it. */
  @Post('public/rotate')
  async rotatePublic(
    @CurrentUserId() userId: string,
    @Req() req: Request,
  ): Promise<CalendarFeedResponse> {
    return report(
      await this.feeds.rotatePublic(userId),
      req,
      `${FEED_ROOT}/public/rotate`,
    );
  }
}

/**
 * Answer one feed request: 429 when the budgets are spent, 404 when the token
 * resolves to nothing, 304 when the caller already has this exact document, and
 * otherwise the calendar.
 *
 * `@Res()` WITHOUT `passthrough`, unlike most of this API, and that is load
 * bearing: Nest's passthrough path ends every handler with
 * `response.status(<the route's static code>)`, which would overwrite a 304 set
 * inside the handler with a 200 and send the empty body as a success. Driving
 * the response here is the only way to vary the status per request. Exceptions
 * thrown before anything is written still go through the normal exception
 * filter.
 */
async function serveFeed(
  req: Request,
  res: Response,
  filename: string,
  render: () => Promise<RenderedFeed | null>,
): Promise<void> {
  let feed: RenderedFeed | null;
  try {
    feed = await render();
  } catch (err) {
    if (err instanceof FeedRateLimited) {
      throw new HttpException(
        'Slow down a little.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    throw err;
  }
  if (feed === null) throw new NotFoundException();

  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  // INLINE, not attachment: subscription clients read the body in place, and
  // `attachment` makes a browser download the file instead of previewing it.
  res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
  // `private`, even on the PUBLIC feed — the header is doing REVOCATION work
  // here, not secrecy work. Switching the busy link off (or rotating it) has to
  // take effect at once; with `public`, any shared cache on the path would be
  // entitled to keep serving the retired document for the full max-age, so the
  // off switch would lag by fifteen minutes with nothing on screen saying so.
  // No CDN fronts this API, so `private` costs us nothing and buys that.
  res.setHeader('Cache-Control', 'private, max-age=900');
  // The url is a capability. Keep it out of search indexes either way.
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('ETag', feed.etag);
  res.setHeader('Last-Modified', feed.lastModified);

  // Validators go on the 304 too (RFC 9110 §15.4.5), which is why they are set
  // before this branch rather than inside the 200 path.
  if (etagMatches(req.headers['if-none-match'], feed.etag)) {
    res.status(HttpStatus.NOT_MODIFIED).end();
    return;
  }
  res.status(HttpStatus.OK).send(feed.ics);
}

/**
 * The response every management route returns: the row, plus both urls derived
 * from the request that asked for them.
 *
 * `mountedAt` is the CALLING route's path, which {@link apiRootFrom} strips off
 * `originalUrl` to recover the api root — so one management route can report a
 * url belonging to another route entirely, which is precisely what the public
 * feed needs (`POST /calendar/feed/public/enable` hands back a url under
 * `/calendar/public/`).
 */
function report(
  feed: CalendarFeed,
  req: Request,
  mountedAt: string,
): CalendarFeedResponse {
  return respond(
    feed,
    feedUrlFrom(req, feed.token, mountedAt),
    feed.publicToken
      ? publicFeedUrlFrom(req, feed.publicToken, mountedAt)
      : undefined,
  );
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
