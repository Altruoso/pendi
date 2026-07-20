import { Module } from '@nestjs/common';
import { LibraryModule } from '../library/library.module';
import { NotificationsModule } from '../notifications/notifications.module';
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
  imports: [LibraryModule, NotificationsModule],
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
