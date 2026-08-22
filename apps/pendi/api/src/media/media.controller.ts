import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  MediaKind,
  SetCoverRequest,
  TrackMediaRequest,
  UpdateTrackedRequest,
  type CoverOptionsResponse,
  type MediaDetail,
  type MediaRelease,
  type MediaSearchResponse,
  type TrackedMedia,
} from '@pendi/types';
import {
  healTrackedCounts,
  resolveWatchedPatch,
  syncPursuitFromMedia,
} from '@pendi/engine';
import { PursuitRepository } from '@pendi/data';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import {
  MediaReleaseRepository,
  TrackedMediaRepository,
} from './media.repository';
import { MediaService } from './media.service';
import { ReleaseSyncService } from './release-sync.service';
import { LibraryService } from '../library/library.service';
import { LedgerService } from '../ledger/ledger.service';
import { TrackedMediaService } from './tracked-media.service';

const today = () => new Date().toISOString().slice(0, 10);
const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000)
    .toISOString()
    .slice(0, 10);

@Controller('media')
@UseGuards(AuthGuard)
export class MediaController {
  constructor(
    private readonly media: MediaService,
    private readonly trackedRepo: TrackedMediaRepository,
    private readonly releasesRepo: MediaReleaseRepository,
    private readonly releaseSync: ReleaseSyncService,
    private readonly pursuitRepo: PursuitRepository,
    private readonly library: LibraryService,
    /** `syncPursuitFromMedia` writes `pursuit.log` directly, so without this the
     *  ledger would show a person LESS than they did (#180). */
    private readonly ledger: LedgerService,
    /** The two writes that ANNOUNCE where this person stands go through here
     *  rather than `trackedRepo`, which issues no comparison cue. */
    private readonly trackedMedia: TrackedMediaService,
  ) {}

  /**
   * TMDB's /search never returns `number_of_episodes` (only /tv/{id} detail
   * does), so a tracked show lands with `meta.episodes` undefined — dropped from
   * the unwatched backlog, and starving a promoted pursuit's finish line.
   */
  private healEpisodeCounts(
    userId: string,
    rows: TrackedMedia[],
  ): Promise<TrackedMedia[]> {
    return healTrackedCounts(
      rows,
      (provider, externalId, kind) =>
        this.media.detail(provider, externalId, kind),
      // `meta.episodes` publishes as `MediaComparisonMemberProgress.total`, so
      // filling it in takes a companion's view from "6 watched" to "6 of 12" —
      // a mild disclosure, deliberately silent (docs/MESSAGING.md).
      (row, meta) => this.trackedRepo.setMeta(userId, row.id, meta),
      {
        persistImage: (row, imageUrl) =>
          this.trackedRepo.setImage(userId, row.id, imageUrl),
        // `completedAt` is comparison-visible too, and goes through the
        // REPOSITORY so it announces nothing: this callback also runs from
        // `GET /media/tracked`, and a repair discovered on somebody's READ must
        // not fan out to other people.
        complete: async (row) => {
          await this.trackedRepo.updateProgress(userId, row.id, {
            watchedEpisodes: row.watchedEpisodes,
            completedAt: row.completedAt ?? null,
          });
          await this.mirrorToPursuit(userId, row);
        },
      },
    );
  }

  private async mirrorToPursuit(
    userId: string,
    media: TrackedMedia,
    options: { explicitReopen?: boolean } = {},
  ): Promise<void> {
    const pursuit = await this.pursuitRepo.byMediaId(userId, media.id);
    if (!pursuit) return;
    const mirrored = syncPursuitFromMedia(
      pursuit,
      media,
      new Date().toISOString(),
      options,
    );
    if (!mirrored) return;
    await this.pursuitRepo.patch(userId, pursuit.id, {
      progress: mirrored.progress,
      log: mirrored.log,
      status: mirrored.status,
      completedAt: mirrored.completedAt,
    });
    // Matched by (at, delta) rather than by index: `syncPursuitFromMedia`
    // stamps a fresh timestamp per appended entry and the log is capped, so
    // index arithmetic goes wrong at the cap.
    const before = new Set(pursuit.log.map((e) => `${e.at}|${e.delta}`));
    for (const entry of mirrored.log) {
      if (before.has(`${entry.at}|${entry.delta}`)) continue;
      await this.ledger.mirror(userId, {
        at: entry.at,
        subject: { kind: 'pursuit', id: pursuit.id },
        delta: entry.delta,
        unit: mirrored.progress.unit,
        ...(entry.note ? { note: entry.note } : {}),
        source: entry.source,
      });
    }
    // A shrink reopened it — MERGE ignores undefined, so clear explicitly.
    if (pursuit.completedAt && !mirrored.completedAt) {
      await this.pursuitRepo.clearCompletion(userId, pursuit.id);
    }
  }

  @Get('search')
  async search(
    @Query('q') q?: string,
    @Query('kind') kind?: string,
  ): Promise<MediaSearchResponse> {
    const query = (q ?? '').trim();
    if (query.length < 2) return { results: [], providers: [] };
    let parsedKind: MediaKind | undefined;
    if (kind) {
      const parsed = MediaKind.safeParse(kind);
      if (!parsed.success) throw new BadRequestException('Unknown media kind');
      parsedKind = parsed.data;
    }
    return this.media.search(query, parsedKind);
  }

  @Post('track')
  async track(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<TrackedMedia> {
    const parsed = TrackMediaRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const tracked = await this.trackedRepo.track(userId, parsed.data);
    const [healed] = await this.healEpisodeCounts(userId, [tracked]);
    // Awaited so "Coming up" is populated by the time the client refreshes.
    await this.releaseSync.syncFor([healed]).catch(() => undefined);
    return this.library.withCover(userId, healed);
  }

  @Patch('track/:id')
  async updateTracked(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<TrackedMedia> {
    const parsed = UpdateTrackedRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const row = (await this.trackedRepo.listByUser(userId)).find(
      (t) => t.id === id,
    );
    if (!row) throw new NotFoundException('Not tracking that');

    // The manual "Fetch cover" door, enforced here rather than only in the UI:
    // a row that HAS art keeps it, so a client round-tripping the wire row it
    // just read cannot replace stored art with a derived, expiring url. Written
    // before the progress patch so the re-read below returns it.
    if (
      parsed.data.imageUrl &&
      row.coverItemId == null &&
      row.imageUrl == null
    ) {
      await this.trackedRepo.setImage(userId, id, parsed.data.imageUrl);
    }
    // Its own call, not part of the patch below: `resolveWatchedPatch` returns
    // `{ watchedEpisodes, completedAt }` and nothing else, so a new field on
    // `UpdateTrackedRequest` would sit in the request being quietly ignored.
    // `false` is stored rather than unset, so withdrawing consent never depends
    // on a second statement landing.
    if (parsed.data.openToCompany !== undefined) {
      await this.trackedRepo.setOpenToCompany(
        userId,
        id,
        parsed.data.openToCompany,
      );
    }
    // The other two fields this route takes move nothing a comparison can see,
    // and ride along for one redundant refetch each.
    const updated = await this.trackedMedia.updateProgress(
      userId,
      id,
      resolveWatchedPatch(row, parsed.data, new Date().toISOString()),
      { captureDay: parsed.data.captureDay },
    );
    if (!updated) throw new NotFoundException('Not tracking that');
    await this.mirrorToPursuit(userId, updated, {
      explicitReopen:
        parsed.data.completed === false &&
        !!row.completedAt &&
        !updated.completedAt,
    });
    return this.library.withCover(userId, updated);
  }

  @Get('detail')
  async detail(
    @CurrentUserId() userId: string,
    @Query('provider') provider?: string,
    @Query('externalId') externalId?: string,
    @Query('kind') kind?: string,
  ): Promise<MediaDetail> {
    const parsedKind = MediaKind.safeParse(kind);
    if (!provider || !externalId || !parsedKind.success) {
      throw new BadRequestException('provider, externalId and kind required');
    }
    const rich = await this.media.detail(provider, externalId, parsedKind.data);
    if (rich) return rich;
    // Providers with no detail API (IGDB, Open Library, RSS): fall back to the
    // row stored at track time.
    const row = (await this.trackedRepo.listByUser(userId)).find(
      (t) => t.provider === provider && t.externalId === externalId,
    );
    if (!row) throw new NotFoundException('No detail available');
    return {
      provider,
      externalId,
      kind: row.kind,
      title: row.title,
      imageUrl: row.imageUrl,
      url: row.url,
      genres: [],
      episodes: row.meta?.episodes ?? undefined,
      runtimeMin: row.meta?.runtimeMin ?? undefined,
    };
  }

  @Delete('track/:id')
  async untrack(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    // Drops the row and its cover link only — a linked cover is the user's own
    // library item and stays. Through the service, which issues the comparison
    // cue after the delete.
    await this.trackedMedia.untrack(userId, id);
    return { ok: true };
  }

  @Get('tracked')
  async tracked(@CurrentUserId() userId: string): Promise<TrackedMedia[]> {
    return this.library.withCovers(
      userId,
      await this.healEpisodeCounts(
        userId,
        await this.trackedRepo.listByUser(userId),
      ),
    );
  }

  @Get('track/:id/covers')
  async coverOptions(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<CoverOptionsResponse> {
    const row = await this.trackedRepo.byId(userId, id);
    if (!row) throw new NotFoundException('Not tracking that');
    return {
      options: await this.media.coverOptions(
        row.provider,
        row.externalId,
        row.kind,
      ),
    };
  }

  @Post('track/:id/cover')
  async setCover(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<TrackedMedia> {
    const parsed = SetCoverRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const row = await this.trackedRepo.byId(userId, id);
    if (!row) throw new NotFoundException('Not tracking that');
    if (parsed.data.source === 'provider') {
      if (!parsed.data.url.startsWith('https://')) {
        throw new BadRequestException('Cover urls must be https');
      }
      await this.trackedRepo.setImage(userId, id, parsed.data.url);
      // An explicit source pick means "show THIS", so it unlinks any library
      // cover — the write above would otherwise hide behind it invisibly.
      if (row.coverItemId) {
        await this.trackedRepo.setCoverItemId(userId, id, null);
      }
    } else {
      if (!(await this.library.canLinkAsCover(userId, parsed.data.itemId))) {
        throw new BadRequestException(
          'That library item is not an image of yours',
        );
      }
      await this.trackedRepo.setCoverItemId(userId, id, parsed.data.itemId);
    }
    const fresh = await this.trackedRepo.byId(userId, id);
    if (!fresh) throw new NotFoundException('Not tracking that');
    return this.library.withCover(userId, fresh);
  }

  /** Unlinks the custom cover only — the library image itself stays. */
  @Delete('track/:id/cover')
  async removeCover(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<TrackedMedia> {
    const row = await this.trackedRepo.byId(userId, id);
    if (!row) throw new NotFoundException('Not tracking that');
    if (row.coverItemId) {
      await this.trackedRepo.setCoverItemId(userId, id, null);
    }
    const fresh = await this.trackedRepo.byId(userId, id);
    if (!fresh) throw new NotFoundException('Not tracking that');
    return fresh;
  }

  @Get('releases')
  releases(
    @CurrentUserId() userId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<MediaRelease[]> {
    const valid = (v?: string) =>
      v && !Number.isNaN(Date.parse(v)) ? v : undefined;
    const f = valid(from) ?? today();
    const t = valid(to) ?? addDays(f.slice(0, 10), 14);
    return this.releasesRepo.forUser(userId, f, t);
  }
}
