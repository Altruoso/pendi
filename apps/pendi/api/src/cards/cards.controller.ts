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
import { cardRootFrom } from './card-root';
import { CardsService } from './cards.service';

/**
 * PUBLIC, DELIBERATELY UNGUARDED: an image proxy resolving an embed fetches this
 * URL with no cookie and no way to acquire one. **Possession of the link IS the
 * authorization**, sound only because the id is 128 bits of CSPRNG deriving from
 * nothing — not the owner, not the kind, not the clock. docs/CARD_IMAGES.md
 * §"The privacy story", point 1.
 *
 * Three rules, the same three `calendar-feed.controller.ts` states:
 *
 *  1. **Never add `@CurrentUserId()` here.** It reads `req.userId`, which only
 *     `AuthGuard` sets, and silently returns `''` otherwise.
 *  2. **Unknown, expired and malformed answer the same 404.** Any difference is
 *     an oracle for anyone probing the token space; `renderById` returns `null`
 *     for all of them so this handler has one answer available. Add no branch.
 *  3. **Do not register a global guard**; it would break this route and every
 *     other unguarded one in the API.
 */
@Controller('cards')
export class CardsPublicController {
  constructor(private readonly cards: CardsService) {}

  /**
   * The filename is the token and ONLY the token: never `{name}-vs-{name}.png`,
   * because a card names people and the URL travels everywhere the picture does.
   *
   * `@Res()` without `passthrough`, deliberately — Nest's passthrough path would
   * stamp the route's static status over the headers set below.
   */
  @Get(':id.png')
  async serve(@Param('id') id: string, @Res() res: Response): Promise<void> {
    const card = await this.cards.renderById(id);
    if (!card) throw new NotFoundException();

    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Length', String(card.png.byteLength));
    // `public` and `immutable`, which the calendar feed pointedly does NOT use:
    // a feed token addresses MUTABLE content and must stay revocable, while a
    // card id addresses one frozen picture. `max-age` never outlives the row's
    // own expiry, so this never authorizes a cache to outlast the origin.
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
 * happens at all. A separate class because `@UseGuards` is on the CLASS; in the
 * same file so the asymmetry reads as intentional.
 */
@Controller('cards')
@UseGuards(AuthGuard)
export class CardsController {
  constructor(private readonly cards: CardsService) {}

  /**
   * The request names neither the id nor the owner, and
   * `CreateCardImageRequest` must not be widened to let it: naming the id mints
   * a link that COLLIDES with somebody else's picture, naming the owner mints a
   * link TO one.
   */
  @Post()
  mint(
    @CurrentUserId() userId: string,
    // The PARSED value is what reaches the service, never the raw body:
    // `ttlSeconds` has a default that only parsing applies.
    @Body() body: unknown,
    // Its host and mount path are only the FALLBACK — a bot mints from inside
    // the private network, on a name no image proxy can resolve.
    @Req() req: Request,
  ): Promise<CardImageRef> {
    const parsed = CreateCardImageRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.cards.mint(userId, parsed.data, cardRootFrom(req));
  }
}
