import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Optional,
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
import { MediaComparisonFanoutService } from '../media-comparisons/media-comparison-fanout.service';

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
    /** The one ledger (issue #180). A watch mark credits a linked pursuit
     *  through `syncPursuitFromMedia`, which writes `pursuit.log` directly —
     *  so without this the ledger would show a person LESS than they did. */
    private readonly ledger: LedgerService,
    /** Every comparison this row feeds hears that somebody moved in it — the
     *  fan-out ALONE and not `MediaComparisonsModule`, which is the edge that
     *  module forbids in the other direction. `@Optional()` for the same reason
     *  the tracker's is: a live cue is a courtesy, and a test that only cares
     *  about the mark should not have to stand up a socket to get one. */
    @Optional()
    private readonly comparisons?: MediaComparisonFanoutService,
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
        // custom cover (display precedence lives in the coverItemId link).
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
    // …and into the one ledger, so the two stores agree. This path writes
    // `pursuit.log` itself rather than going through `PursuitsService`, so it
    // is the one place a credited episode could otherwise land in the embedded
    // log and nowhere else — a ledger that under-reports what the person did.
    // Matched by (at, delta) because `syncPursuitFromMedia` stamps a fresh
    // timestamp per appended entry and the log is capped, so index arithmetic
    // would go wrong at the cap.
    const before = new Set(pursuit.log.map((e) => `${e.at}|${e.delta}`));
    for (const entry of mirrored.log) {
      if (before.has(`${entry.at}|${entry.delta}`)) continue;
      await this.ledger.mirror(userId, {
        at: entry.at,
        subject: { kind: 'pursuit', id: pursuit.id },
        delta: entry.delta,
        unit: mirrored.progress.unit,
        ...(entry.note ? { note: entry.note } : {}),
        // Credited from the watchlist after the user's own mark — which is
        // exactly what `media-sync` means, and why the enum has it.
        source: entry.source,
      });
    }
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
    return this.library.withCover(userId, healed);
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
    if (
      parsed.data.imageUrl &&
      row.coverItemId == null &&
      row.imageUrl == null
    ) {
      await this.trackedRepo.setImage(userId, id, parsed.data.imageUrl);
    }
    // The manual door onto `TrackedMedia.openToCompany` — being findable on this
    // title by a friend who is watching it too, and the only door there is
    // (nothing infers it, and no AI tool owns it). Written BEFORE the progress
    // patch so the re-read below carries it, exactly as the cover adoption
    // above is.
    //
    // It needs its own call and cannot ride the patch: `resolveWatchedPatch` is
    // the shared watched-state rule three doors go through, and it returns
    // `{ watchedEpisodes, completedAt }` and nothing else — so a new field on
    // `UpdateTrackedRequest` is NOT silently applied by passing the body through
    // it, and would sit in the request being quietly ignored. `false` is stored
    // rather than unset, so withdrawing consent never depends on a second
    // statement landing.
    if (parsed.data.openToCompany !== undefined) {
      await this.trackedRepo.setOpenToCompany(
        userId,
        id,
        parsed.data.openToCompany,
      );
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
    // Anybody watching this title alongside them re-reads where everyone is.
    // Fired on the PATCH as a whole rather than only when `watchedEpisodes`
    // grew: completing, reopening and un-marking all move this person's
    // position in the shared view, so a cue keyed to a longer episode list
    // would sit out three moves of the four. The other two fields this route
    // takes move nothing there and simply ride along, for one redundant
    // refetch each: a comparison snapshots its own `imageUrl` when it is made,
    // and `openToCompany` is findability on the title — it "has no bearing on
    // comparisons that already exist" (`UpdateTrackedRequest`), which is the
    // only audience this reaches. Never awaited — the fan-out swallows its own
    // failures, because the mark is what the caller came for.
    this.comparisons?.mediaChanged(userId, id);
    return this.library.withCover(userId, updated);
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
    // A linked cover is the user's own library item — untracking drops only
    // the row (and with it the link); the image stays in their library.
    await this.trackedRepo.untrack(userId, id);
    // The OTHER way a position moves, and the worse direction to leave silent:
    // this person now has nothing at all to show in every comparison the row
    // fed, while an audience that never hears it goes on rendering the frontier
    // the deleted row had. Announced after the delete, so the refetch it
    // triggers cannot read the row back. The membership row outlives the copy
    // with its pointer dangling — the state `MediaComparisonMemberRepository`
    // names on `bind` — so `listByMedia` still resolves the audience, and the
    // progress read already answers "nothing to show" for a gone row rather
    // than dropping the member, which would read as having left.
    this.comparisons?.mediaChanged(userId, id);
    return { ok: true };
  }

  @Get('tracked')
  async tracked(@CurrentUserId() userId: string): Promise<TrackedMedia[]> {
    // Heal any show still missing its episode count (older TMDB-tracked rows),
    // so the backlog + pursuit caps work for non-anime shows too.
    return this.library.withCovers(
      userId,
      await this.healEpisodeCounts(
        userId,
        await this.trackedRepo.listByUser(userId),
      ),
    );
  }

  // ── Covers: alternatives from the source + a library-linked custom one.
  //    POST picks (provider url or owned library item); DELETE unlinks the
  //    custom cover only — the library item is the user's asset and stays. ──

  /** Alternative covers the item's own source offers (posters, banners,
   *  artworks). Empty when the provider has nothing — the picker hides the
   *  section rather than showing empty chrome. */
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

  /** Point the cover somewhere: a provider alternative (replaces the default
   *  art in the provider slot, https-only) or an owned image library item
   *  (linked as the custom cover; the asset itself is untouched). */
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
      // An explicit source pick means "show THIS": it also unlinks any
      // library cover, or the write above would hide behind it invisibly.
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

  /** "Use source art" — unlink the custom cover; provider art shows again.
   *  Unlink only: the image stays in the user's library. */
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
