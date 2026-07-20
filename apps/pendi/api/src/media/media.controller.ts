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
  FinalizeUploadRequest,
  MediaKind,
  PresignUploadRequest,
  TrackMediaRequest,
  UpdateTrackedRequest,
  type MediaDetail,
  type MediaRelease,
  type MediaSearchResponse,
  type PresignedUpload,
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
import { CoverArtService } from '../storage/cover-art.service';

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
    private readonly covers: CoverArtService,
  ) {}

  /**
   * Backfill a row's missing counts (episodes/chapters/runtime) from provider
   * detail. TMDB's /search never returns `number_of_episodes` (only /tv/{id}
   * detail does), so a tracked TV show like "Breaking Bad" lands with
   * `meta.episodes` undefined — which silently drops it from the "out now,
   * unwatched" backlog (epCount fallback) AND starves a promoted pursuit's
   * finish line (no cap on "+1 ep"). The which-kinds-and-fields rule is the
   * shared `@pendi/engine` heal (also run by the on-device mirror and the chat
   * `track_media` tool). One-time per row (persisted via setMeta); best-effort.
   */
  private healEpisodeCounts(
    userId: string,
    rows: TrackedMedia[],
  ): Promise<TrackedMedia[]> {
    return healTrackedCounts(
      rows,
      (provider, externalId, kind) =>
        this.media.detail(provider, externalId, kind),
      (row, meta) => this.trackedRepo.setMeta(userId, row.id, meta),
      {
        // Art rides the probe that already happened: a row missing its cover
        // (search results sometimes omit the poster only detail carries)
        // adopts the provider's — never a probe of its own, and never over a
        // custom cover (display precedence lives in the imageKey override).
        persistImage: (row, imageUrl) =>
          this.trackedRepo.setImage(userId, row.id, imageUrl),
        // The run settled while the user was already caught up: the heal
        // resolved the completion (shared watched rule) — persist the stamp
        // and keep any linked pursuit in step, since no watch patch is coming.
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

  /**
   * Mirror a media row's watched state onto its linked pursuit (if any) via
   * the shared engine rule: episode/chapter deltas are credited, a completed
   * title closes the pursuit too — never a stranded active card — and an
   * explicit completed:false reopens a done one (`explicitReopen`).
   */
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
    // A shrink reopened it — MERGE ignores undefined, so clear explicitly.
    if (pursuit.completedAt && !mirrored.completedAt) {
      await this.pursuitRepo.clearCompletion(userId, pursuit.id);
    }
  }

  /** Search games/anime/movies/… across whichever providers have keys. */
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

  /** Track a picked search result; releases sync immediately (best-effort). */
  @Post('track')
  async track(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<TrackedMedia> {
    const parsed = TrackMediaRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const tracked = await this.trackedRepo.track(userId, parsed.data);
    // Capture the show's episode count now (TMDB search omits it) so the backlog
    // + a promoted pursuit have a real finish line from the start.
    const [healed] = await this.healEpisodeCounts(userId, [tracked]);
    // Await the first sync so "Coming up" is populated by the time the client
    // refreshes — best-effort, a provider hiccup must not fail the track.
    await this.releaseSync.syncFor([healed]).catch(() => undefined);
    return this.covers.withCover(healed);
  }

  /** Patch watch progress; full coverage auto-completes, explicit flag wins. */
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

    // The manual "Fetch cover" door: adopt provider art onto a row that has
    // NONE (the repo enforces https-only), written before the progress patch
    // so the re-read below returns it. The contract is enforced here, not
    // just in the UI: a row with art keeps it — a client round-tripping the
    // wire row it just read must never replace stored provider art (or a
    // custom cover's underlay) with a derived, expiring url.
    if (parsed.data.imageUrl && row.imageKey == null && row.imageUrl == null) {
      await this.trackedRepo.setImage(userId, id, parsed.data.imageUrl);
    }
    const updated = await this.trackedRepo.updateProgress(
      userId,
      id,
      resolveWatchedPatch(row, parsed.data, new Date().toISOString()),
      { captureDay: parsed.data.captureDay },
    );
    if (!updated) throw new NotFoundException('Not tracking that');
    // Mirror the shared watched state onto the linked pursuit (if any): a
    // mark here moves its progress + log, completing the title closes it,
    // and an explicit reopen reactivates it.
    await this.mirrorToPursuit(userId, updated, {
      explicitReopen:
        parsed.data.completed === false &&
        !!row.completedAt &&
        !updated.completedAt,
    });
    return this.covers.withCover(updated);
  }

  /** Rich title detail (description, genres, episode count) for the dialog. */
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
    // Providers without a detail API (IGDB/Open Library/RSS): fall back to
    // what we stored when the user tracked it.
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
    // An untracked row takes its custom cover object with it.
    const row = await this.trackedRepo.byId(userId, id);
    await this.trackedRepo.untrack(userId, id);
    await this.covers.discard(row?.imageKey);
    return { ok: true };
  }

  @Get('tracked')
  async tracked(@CurrentUserId() userId: string): Promise<TrackedMedia[]> {
    // Heal any show still missing its episode count (older TMDB-tracked rows),
    // so the backlog + pursuit caps work for non-anime shows too.
    return this.covers.withCovers(
      await this.healEpisodeCounts(
        userId,
        await this.trackedRepo.listByUser(userId),
      ),
    );
  }

  // ── Custom cover art: presign → direct PUT → finalize; DELETE reverts to
  //    the provider's art ("Use source art"). Mirrors the circle photo. ────

  @Post('track/:id/cover/presign')
  async presignCover(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<PresignedUpload> {
    const parsed = PresignUploadRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const row = await this.trackedRepo.byId(userId, id);
    if (!row) throw new NotFoundException('Not tracking that');
    return this.covers.presign(userId, parsed.data);
  }

  @Post('track/:id/cover/finalize')
  async finalizeCover(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<TrackedMedia> {
    const parsed = FinalizeUploadRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const row = await this.trackedRepo.byId(userId, id);
    if (!row) throw new NotFoundException('Not tracking that');
    await this.covers.finalize(userId, parsed.data.key);
    await this.trackedRepo.setImageKey(userId, id, parsed.data.key);
    if (row.imageKey && row.imageKey !== parsed.data.key) {
      await this.covers.discard(row.imageKey);
    }
    const fresh = await this.trackedRepo.byId(userId, id);
    if (!fresh) throw new NotFoundException('Not tracking that');
    return this.covers.withCover(fresh);
  }

  /** "Use source art" — drop the custom cover; provider art shows again. */
  @Delete('track/:id/cover')
  async removeCover(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<TrackedMedia> {
    const row = await this.trackedRepo.byId(userId, id);
    if (!row) throw new NotFoundException('Not tracking that');
    if (row.imageKey) {
      await this.trackedRepo.setImageKey(userId, id, null);
      await this.covers.discard(row.imageKey);
    }
    const fresh = await this.trackedRepo.byId(userId, id);
    if (!fresh) throw new NotFoundException('Not tracking that');
    return fresh;
  }

  /** Upcoming releases for this user's tracked media (default: next 14 days). */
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
