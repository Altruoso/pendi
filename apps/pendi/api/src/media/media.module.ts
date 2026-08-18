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
  // LedgerModule: a watch mark credits a linked pursuit's log directly here,
  // so it has to reach the same ledger every other progress write mirrors into
  // (issue #180). LedgerModule imports nothing, so this adds no cycle.
  //
  // MediaComparisonFanoutModule lets the position-moving writes — an episode
  // mark, and an untrack — announce themselves to the comparisons that row
  // feeds. Those two live in `TrackedMediaService`, which is where the cue is
  // issued, so that this module's controller and a chat turn reach the same
  // one. It is the fan-out ALONE and deliberately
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
  // TrackedMediaService is exported for ChatModule, whose turns bind it as the
  // `trackedMedia` port so a title marked or dropped in chat announces itself
  // exactly as one marked or dropped in the app does.
  exports: [
    MediaService,
    TrackedMediaService,
    ReleaseSyncService,
    HltbProvider,
  ],
})
export class MediaModule {}
