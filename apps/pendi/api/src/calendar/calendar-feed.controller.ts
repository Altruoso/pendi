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

/** Must agree with the `@Controller` strings below: `apiRootFrom` strips the
 *  calling route's path off `originalUrl` to recover the api root, so a mismatch
 *  hands the user a wrong subscription url. */
const FEED_ROOT = '/calendar/feed';

/**
 * PUBLIC, DELIBERATELY UNGUARDED — as is {@link CalendarPublicFeedController}.
 * Subscription fetchers poll anonymously, so the feed token IS the credential
 * (docs/SCHEDULING.md § "Outbound calendar feeds").
 *
 * THREE RULES FOR ANYONE EDITING THIS FILE:
 *  1. Never `@CurrentUserId()` on an unguarded controller: it reads `req.userId`,
 *     which only `AuthGuard` sets, and silently yields `''`. The user comes from
 *     the token, via the service, or nowhere.
 *  2. Unknown, rotated-away and switched-off tokens all answer 404 — never 401,
 *     never a distinct "expired". Any difference between them is an oracle for
 *     someone walking the token space.
 *  3. Every management route returns through {@link respond}: a repository
 *     `CalendarFeed` carries `publicSalt`, and a spread past the `never` fields
 *     on `CalendarFeedResponse` puts that secret on the wire.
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
    // Budgets are charged to the CALLER, never the attacker-supplied token —
    // see `RATE_MAX_MISSES_PER_WINDOW` in the service.
    return serveFeed(req, res, 'pendi.ics', () =>
      this.feeds.renderByToken(token, clientKeyFrom(req)),
    );
  }
}

/**
 * The PUBLIC free/busy feed: same times, same recurrence, no titles and no
 * notes. Off by default — `publicToken` on the row is the on-switch — and a
 * separate token from the private feed, so the two revoke independently.
 *
 * Same posture as {@link CalendarFeedPublicController}, whose three rules govern
 * this class too; that is why it lives in the same file.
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
 * the public busy link on and off. These DO require a session: they hand out and
 * revoke the capabilities the two unguarded routes above honour.
 *
 * KEEP THE `.ics` SUFFIX on the unguarded route. It is the only thing stopping
 * every management path below from matching `:token.ics` there: `.ics` has to
 * fall at the end of a single path segment, and a base64url feed token contains
 * no `.` at all, so neither can be mistaken for the other.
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

  /** Mint a fresh PRIVATE token — the revoke button: existing subscriptions stop
   *  resolving immediately, so the UI confirms first. The busy link is
   *  untouched. */
  @Post('rotate')
  async rotate(
    @CurrentUserId() userId: string,
    @Req() req: Request,
  ): Promise<CalendarFeedResponse> {
    return report(await this.feeds.rotate(userId), req, `${FEED_ROOT}/rotate`);
  }

  /** Idempotent: an already-on feed keeps its url, so a double tap or a retried
   *  request never hands the user a different one. */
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
   * The url stops resolving immediately, and turning it back on mints a
   * genuinely new one rather than resurrecting the retired url.
   *
   * POST rather than DELETE despite being a deletion: the shared client's
   * `del()` sends no body and parses none, so a DELETE could not return the
   * refreshed `CalendarFeedResponse` the settings surface re-renders from.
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
   *  event changing identity. A no-op while the link is off — rotating something
   *  switched off would publish it. */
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
 * resolves to nothing, 304 when the caller already has this exact document.
 *
 * `@Res()` WITHOUT `passthrough`, unlike most of this API, and that is load
 * bearing: Nest's passthrough path ends every handler with the route's STATIC
 * status, overwriting a 304 set inside the handler with a 200 and sending the
 * empty body as a success.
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
  // `private` even on the PUBLIC feed — the header is doing REVOCATION work, not
  // secrecy work. A shared cache would be entitled to keep serving the retired
  // document for the full max-age, so switching the busy link off would lag by
  // fifteen minutes with nothing on screen saying so.
  res.setHeader('Cache-Control', 'private, max-age=900');
  // The url is a capability. Keep it out of search indexes either way.
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('ETag', feed.etag);
  res.setHeader('Last-Modified', feed.lastModified);

  // Validators go on the 304 too (RFC 9110 §15.4.5), hence set before this
  // branch rather than inside the 200 path.
  if (etagMatches(req.headers['if-none-match'], feed.etag)) {
    res.status(HttpStatus.NOT_MODIFIED).end();
    return;
  }
  res.status(HttpStatus.OK).send(feed.ics);
}

/**
 * `mountedAt` is the CALLING route's path, which {@link apiRootFrom} strips off
 * `originalUrl` — so one management route can report a url belonging to another
 * route entirely, which is what `POST /calendar/feed/public/enable` needs: its
 * url lives under `/calendar/public/`.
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
 * Name every field that leaves the server. NOT `{ ...feed, url }`: the row
 * carries `publicSalt` — the secret keeping the public feed's uids opaque — and
 * a spread does not trigger TypeScript's excess-property check, so that idiom
 * puts it in the response body with nothing complaining. `CalendarFeedResponse`
 * types those fields `never` precisely so the spread fails to compile and lands
 * you here instead.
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
    // Reported together: the settings surface reads `publicToken` to know the
    // busy link is on and shows `publicUrl`. Both absent when it is off.
    ...(feed.publicToken
      ? {
          publicToken: feed.publicToken,
          ...(publicUrl ? { publicUrl } : {}),
        }
      : {}),
  };
}
