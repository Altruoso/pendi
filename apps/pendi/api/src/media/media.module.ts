import { Module } from '@nestjs/common';
import { LibraryModule } from '../library/library.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { LedgerModule } from '../ledger/ledger.module';
import { MediaComparisonFanoutModule } from '../media-comparisons/media-comparison-fanout.module';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { TrackedMediaService } from './tracked-media.service';
import { ReleaseSyncService } from './release-sync.service';
import { ReleaseNotificationsService } from './release-notifications.service';
import { IgdbProvider } from './providers/igdb.provider';
import { HltbProvider } from './providers/hltb.provider';
import { AnilistProvider } from './providers/anilist.provider';
import { TmdbProvider } from './providers/tmdb.provider';
import { OpenLibraryProvider } from './providers/openlibrary.provider';
import { TvmazeProvider } from './providers/tvmaze.provider';

@Module({
  // The fan-out module ALONE, never `MediaComparisonsModule` — that module's
  // doc forbids the edge back to this one, and importing it here would leave
  // the pair one convenience import away from a cycle.
  imports: [
    LibraryModule,
    NotificationsModule,
    LedgerModule,
    MediaComparisonFanoutModule,
  ],
  controllers: [MediaController],
  providers: [
    MediaService,
    TrackedMediaService,
    ReleaseSyncService,
    ReleaseNotificationsService,
    IgdbProvider,
    HltbProvider,
    AnilistProvider,
    TmdbProvider,
    OpenLibraryProvider,
    TvmazeProvider,
  ],
  // `TrackedMediaService` is exported for `ChatModule`, which binds it as the
  // `trackedMedia` port: the announcing door, not the repository.
  exports: [
    MediaService,
    TrackedMediaService,
    ReleaseSyncService,
    HltbProvider,
  ],
})
export class MediaModule {}
