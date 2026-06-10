import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  MediaKind,
  TrackMediaRequest,
  type MediaRelease,
  type MediaSearchResponse,
  type TrackedMedia,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { MediaReleaseRepository, TrackedMediaRepository } from './media.repository';
import { MediaService } from './media.service';
import { ReleaseSyncService } from './release-sync.service';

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
  ) {}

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
    void this.releaseSync.syncFor([tracked]);
    return tracked;
  }

  @Delete('track/:id')
  async untrack(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.trackedRepo.untrack(userId, id);
    return { ok: true };
  }

  @Get('tracked')
  tracked(@CurrentUserId() userId: string): Promise<TrackedMedia[]> {
    return this.trackedRepo.listByUser(userId);
  }

  /** Upcoming releases for this user's tracked media (default: next 14 days). */
  @Get('releases')
  releases(
    @CurrentUserId() userId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<MediaRelease[]> {
    const f = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : today();
    const t = to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : addDays(f, 14);
    return this.releasesRepo.forUser(userId, f, t);
  }
}
