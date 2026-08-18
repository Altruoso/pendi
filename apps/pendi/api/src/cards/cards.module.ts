import { Module } from '@nestjs/common';
import { CardsController, CardsPublicController } from './cards.controller';
import { CARD_REGISTRY, CardsService, cardRegistry } from './cards.service';
import { CardImageSweeper } from './cards.sweeper';
import { WatchingCardMintPolicy } from './card-mint-policy';

/**
 * Card images: minting a capability URL, and serving the picture behind it.
 *
 * GUARD FOOTGUN, the same one `calendar-feed.module.ts` names: there is no
 * `@Public()` decorator in this API and no global guard, so guards are applied
 * PER CONTROLLER. `CardsPublicController` below is **intentionally unguarded**
 * — an image proxy fetching an embed carries no session and never can — and
 * `CurrentUserId` returns `''` when the guard did not run, so it may never read
 * the current user. It resolves everything from the capability token in the URL
 * and answers 404 to anything that does not resolve, including cards that have
 * expired. `CardsController` is the guarded mint surface and is the only one of
 * the two that may see a session. Do not register a global guard; it would
 * break this route and every other unguarded one.
 *
 * Every repository this module needs — the card rows, and the comparison,
 * friendship, circle-membership and block rows the mint policy re-derives
 * consent from — comes from the @Global `DbModule`, so nothing needs importing
 * here. In particular this module does NOT import `MediaComparisonsModule`: the
 * consent rule it applies lives in `comparison-audience.ts` as free functions
 * taking their dependencies as arguments, which is what lets a third caller
 * reuse it without an edge between the two features.
 */
@Module({
  controllers: [CardsPublicController, CardsController],
  providers: [
    CardsService,
    CardImageSweeper,
    WatchingCardMintPolicy,
    // The card registry as a provider rather than a bare import — see
    // {@link CARD_REGISTRY}. It is what lets a test reach a kind the package
    // has not shipped, which today includes the one kind whose authorization
    // rule most needs proving.
    { provide: CARD_REGISTRY, useFactory: cardRegistry },
  ],
  exports: [CardsService],
})
export class CardsModule {}
