import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { type CardImageRef, CreateCardImageRequest } from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { apiRootFrom } from '../calendar/calendar-feed.service';
import { CardsService } from './cards.service';

/** The path the mint route hangs off — see {@link apiRootFrom}. */
const CARDS_ROOT = '/cards';

/**
 * PUBLIC, DELIBERATELY UNGUARDED.
 *
 * An image proxy resolving a Discord embed fetches this URL with no cookie, no
 * bearer token and no way to acquire either; a card behind `AuthGuard` would be
 * embeddable in name only. **Possession of the link IS the authorization**, and
 * that is sound only because the id is 128 bits from a CSPRNG and derives from
 * nothing — not the owner, not the kind, not the clock — so it cannot be
 * guessed, walked, or reversed into whose card it is. docs/CARD_IMAGES.md
 * §"The privacy story", point 1.
 *
 * THREE RULES FOR ANYONE EDITING THIS FILE — the same three
 * `calendar-feed.controller.ts` states, because this is the same posture:
 *
 *  1. **Never add `@CurrentUserId()` to this controller.** It reads
 *     `req.userId`, which only `AuthGuard` sets, and returns `''` — silently —
 *     when the guard did not run. There is no `@Public()` decorator in this API
 *     and no global guard; guards are opt-in per controller, so an unguarded
 *     route has no user and must not pretend to.
 *  2. **Unknown, expired and malformed answer the same 404.** Any difference
 *     between "never existed" and "used to" is an oracle for anyone probing the
 *     token space. `CardsService.renderById` returns `null` for all of them —
 *     and for a withdrawn card kind and a failed render too — precisely so this
 *     handler has one answer available to it. Do not add a branch here.
 *  3. **Do not register a global guard**; it would break this route and every
 *     other unguarded one in the API.
 */
@Controller('cards')
export class CardsPublicController {
  constructor(private readonly cards: CardsService) {}

  /**
   * The bytes.
   *
   * `:id.png` — a literal suffix inside one path segment, the same shape
   * `calendar-feed.controller.ts` relies on. It costs nothing to match and it
   * makes the URL end in a real filename, which is what an image proxy and a
   * "save image as" both want. The filename is the token and ONLY the token:
   * never `{name}-vs-{name}.png`, because a comparison card names people and
   * the URL is the one part of it that travels everywhere the picture does.
   *
   * `@Res()` without `passthrough`, deliberately: this handler sets its own
   * `Content-Type` and a per-request `Cache-Control`, and Nest's passthrough
   * path would stamp the route's static status over what is set here.
   */
  @Get(':id.png')
  async serve(@Param('id') id: string, @Res() res: Response): Promise<void> {
    const card = await this.cards.renderById(id);
    if (!card) throw new NotFoundException();

    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Length', String(card.png.byteLength));
    // `public` and `immutable`, which the calendar feed pointedly does NOT use
    // — the difference is worth stating because the two routes look alike. A
    // feed token addresses MUTABLE content and must stay revocable, so a shared
    // cache holding it would make the off switch lag. A card id addresses one
    // frozen picture: the row is a snapshot, the content behind an id never
    // changes, and re-fetching can only ever return the same bytes. So caching
    // it is not a leak, it is the point — and `max-age` never outlives the
    // row's own expiry, so our own header never authorizes a cache to serve a
    // card past the moment the origin stops.
    res.setHeader(
      'Cache-Control',
      `public, max-age=${card.maxAgeSeconds}, immutable`,
    );
    // The url is a capability. Keep it out of search indexes.
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.status(HttpStatus.OK).send(card.png);
  }
}

/**
 * Minting — the one authenticated door, and the only place access control
 * happens at all.
 *
 * A separate controller class from the serving route above because the guard is
 * what separates them, and `@UseGuards(AuthGuard)` is on the CLASS. They live in
 * one file so the asymmetry is read as intentional by whoever opens it next.
 */
@Controller('cards')
@UseGuards(AuthGuard)
export class CardsController {
  constructor(private readonly cards: CardsService) {}

  /**
   * Mint a card and get back the URL that serves it.
   *
   * The request names neither the id nor the owner — `CreateCardImageRequest`
   * is built that way and must not be widened. A caller that could name the id
   * could mint a link that collides with somebody else's picture; a caller that
   * could name the owner could mint a link TO somebody else's picture. The
   * token comes from the server's CSPRNG and the owner is whoever is
   * authenticated, and neither is negotiable from the wire.
   */
  @Post()
  mint(
    @CurrentUserId() userId: string,
    // `unknown` + `safeParse` against the shared schema, this API's house
    // pattern — the form, the client and the server hold one definition of each
    // field. The PARSED value is what reaches the service, never the raw body:
    // `ttlSeconds` has a default that only parsing applies.
    @Body() body: unknown,
    // The request is read for its host and mount path only, so the URL handed
    // back is the one the caller actually reached us on rather than a
    // configured guess — see {@link apiRootFrom}.
    @Req() req: Request,
  ): Promise<CardImageRef> {
    const parsed = CreateCardImageRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.cards.mint(userId, parsed.data, apiRootFrom(req, CARDS_ROOT));
  }
}
