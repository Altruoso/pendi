import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { MediaRelease, TrackedMedia } from '@pendi/types';
import { fetchReleases, type MediaProviders } from '@pendi/media-providers';
import {
  MediaReleaseRepository,
  TrackedMediaRepository,
} from './media.repository';
import { AnilistProvider } from './providers/anilist.provider';
import { TmdbProvider } from './providers/tmdb.provider';
import { IgdbProvider } from './providers/igdb.provider';
import { TvmazeProvider } from './providers/tvmaze.provider';

/**
 * Keeps `media_release` fresh for everything anyone tracks. Serial fiction is
 * deliberately absent: those platforms expose no schedule API, so they arrive
 * through the reader as per-title RSS instead.
 */
@Injectable()
export class ReleaseSyncService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ReleaseSyncService.name);
  private running = false;

  private readonly providers: Pick<
    MediaProviders,
    'anilist' | 'tmdb' | 'igdb' | 'tvmaze'
  >;

  constructor(
    private readonly tracked: TrackedMediaRepository,
    private readonly releases: MediaReleaseRepository,
    private readonly anilist: AnilistProvider,
    private readonly tmdb: TmdbProvider,
    private readonly igdb: IgdbProvider,
    private readonly tvmaze: TvmazeProvider,
  ) {
    this.providers = {
      anilist: this.anilist,
      tmdb: this.tmdb,
      igdb: this.igdb,
      tvmaze: this.tvmaze,
    };
  }

  onApplicationBootstrap(): void {
    // Freshen shortly after boot, so a fresh deployment is not an hour empty.
    setTimeout(() => void this.sync(), 8_000);
  }

  @Cron(CronExpression.EVERY_HOUR)
  async sync(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const tracked = await this.tracked.listAll();
      if (tracked.length) {
        const releases = await this.fetchFor(tracked);
        await this.releases.upsertMany(releases);
        this.logger.log(
          `Release sync: ${tracked.length} tracked → ${releases.length} upcoming release(s).`,
        );
      }
    } catch (err) {
      this.logger.warn(`Release sync failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** Out of band with the cron, so a title just tracked shows a date now. */
  async syncFor(items: TrackedMedia[]): Promise<void> {
    try {
      const releases = await this.fetchFor(items);
      if (releases.length) await this.releases.upsertMany(releases);
    } catch (err) {
      this.logger.warn(
        `Targeted release sync failed: ${(err as Error).message}`,
      );
    }
  }

  private fetchFor(tracked: TrackedMedia[]): Promise<MediaRelease[]> {
    return fetchReleases(this.providers, tracked);
  }
}
