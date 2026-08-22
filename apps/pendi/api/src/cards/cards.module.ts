import { Module } from '@nestjs/common';
import { CardsController, CardsPublicController } from './cards.controller';
import { CARD_REGISTRY, CardsService, cardRegistry } from './cards.service';
import { CardImageSweeper } from './cards.sweeper';
import { WatchingCardMintPolicy } from './card-mint-policy';

/**
 * GUARD FOOTGUN, the same one `calendar-feed.module.ts` names. Guards here are
 * per CONTROLLER, and `CardsPublicController` is **intentionally unguarded** — an
 * image proxy fetching an embed carries no session and never can, so it may
 * never read `CurrentUserId` (which returns `''` when no guard ran) and resolves
 * everything from the capability token instead. **Do not register a global
 * guard**: it would break this route and every other unguarded one.
 */
@Module({
  controllers: [CardsPublicController, CardsController],
  providers: [
    CardsService,
    CardImageSweeper,
    WatchingCardMintPolicy,
    // A provider, not a bare import, so a test can reach an unshipped kind.
    { provide: CARD_REGISTRY, useFactory: cardRegistry },
  ],
  exports: [CardsService],
})
export class CardsModule {}
