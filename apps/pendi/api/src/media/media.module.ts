import { Module } from '@nestjs/common';
import { LibraryModule } from '../library/library.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { LedgerModule } from '../ledger/ledger.module';
import { MediaComparisonFanoutModule } from '../media-comparisons/media-comparison-fanout.module';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { ReleaseSyncService } from './release-sync.service';
import { ReleaseNotificationsService } from './release-notifications.service';
import { IgdbProvider } from './providers/igdb.provider';
import { HltbProvider } from './providers/hltb.provider';
import { AnilistProvider } from './providers/anilist.provider';
import { TmdbProvider } from './providers/tmdb.provider';
import { OpenLibraryProvider } from './providers/openlibrary.provider';
import { TvmazeProvider } from './providers/tvmaze.provider';

@Module({
  // LedgerModule: a watch mark credits a linked pursuit's log directly here,
  // so it has to reach the same ledger every other progress write mirrors into
  // (issue #180). LedgerModule imports nothing, so this adds no cycle.
  //
  // MediaComparisonFanoutModule lets this controller's position-moving writes —
  // an episode mark, and an untrack — announce themselves to the comparisons
  // that row feeds. It is the fan-out ALONE and deliberately
  // not `MediaComparisonsModule`: that module's doc forbids the edge back to
  // this one, and importing IT from here would leave the pair one convenience
  // import away from a cycle. The sibling imports nothing itself.
  imports: [
    LibraryModule,
    NotificationsModule,
    LedgerModule,
    MediaComparisonFanoutModule,
  ],
  controllers: [MediaController],
  providers: [
    MediaService,
    ReleaseSyncService,
    ReleaseNotificationsService,
    IgdbProvider,
    HltbProvider,
    AnilistProvider,
    TmdbProvider,
    OpenLibraryProvider,
    TvmazeProvider,
  ],
  exports: [MediaService, ReleaseSyncService, HltbProvider],
})
export class MediaModule {}
