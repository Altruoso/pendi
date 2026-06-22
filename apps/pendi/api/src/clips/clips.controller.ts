import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ClipFeedMode,
  ClipKind,
  ClipTrackRequest,
  type ClipCategoriesResponse,
  type ClipFeedResponse,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { ClipsService } from './clips.service';
import type { AdProfile } from './providers/klipy.provider';

/**
 * Proxy for the Klipy-backed media picker (GIFs / stickers / clips / memes). The
 * Klipy key never leaves the server; the browser only ever talks to these
 * routes. Auth-guarded so the optional upstream key can't be driven by anonymous
 * traffic. Device hints (w/dw/dh/dpr + User-Agent) are forwarded so Klipy fills
 * the inline ad slots — they have no effect on which content is returned.
 */
@Controller('clips')
@UseGuards(AuthGuard)
export class ClipsController {
  constructor(private readonly clips: ClipsService) {}

  @Get('feed')
  feed(
    @CurrentUserId() userId: string,
    @Headers('user-agent') ua: string | undefined,
    @Query('kind') kind?: string,
    @Query('mode') mode?: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('lang') lang?: string,
    @Query('w') w?: string,
    @Query('dw') dw?: string,
    @Query('dh') dh?: string,
    @Query('dpr') dpr?: string,
  ): Promise<ClipFeedResponse> {
    const k = ClipKind.safeParse(kind);
    if (!k.success) throw new BadRequestException('Unknown clip kind');
    const m = mode
      ? ClipFeedMode.safeParse(mode)
      : { success: true as const, data: 'trending' as const };
    if (!m.success) throw new BadRequestException('Unknown feed mode');
    const query = (q ?? '').trim().slice(0, 100);
    if (m.data === 'search' && query.length < 1) {
      // Empty search short-circuits to nothing — the picker shows trending until
      // the user actually types.
      return Promise.resolve({
        entries: [],
        page: 1,
        hasNext: false,
        available: this.clips.available,
      });
    }
    const ad: AdProfile = {
      ...(ua ? { ua } : {}),
      ...(lang ? { language: lang } : {}),
      ...(num(w) ? { maxWidth: num(w) } : {}),
      ...(num(dw) ? { deviceW: num(dw) } : {}),
      ...(num(dh) ? { deviceH: num(dh) } : {}),
      ...(num(dpr) ? { dpr: num(dpr) } : {}),
    };
    return this.clips.feed(
      userId,
      { kind: k.data, mode: m.data, q: query, page: num(page) ?? 1 },
      ad,
    );
  }

  @Get('categories')
  categories(
    @CurrentUserId() userId: string,
    @Query('kind') kind?: string,
  ): Promise<ClipCategoriesResponse> {
    const k = ClipKind.safeParse(kind);
    if (!k.success) throw new BadRequestException('Unknown clip kind');
    return this.clips.categories(userId, k.data);
  }

  /** Fire-and-forget Klipy engagement signal (view on preview, share on send). */
  @Post('track')
  @HttpCode(204)
  async track(
    @CurrentUserId() userId: string,
    @Body() body: unknown,
  ): Promise<void> {
    const parsed = ClipTrackRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.clips.track(userId, parsed.data);
  }

  @Delete('recent')
  @HttpCode(204)
  async removeRecent(
    @CurrentUserId() userId: string,
    @Query('kind') kind?: string,
    @Query('slug') slug?: string,
  ): Promise<void> {
    const k = ClipKind.safeParse(kind);
    if (!k.success) throw new BadRequestException('Unknown clip kind');
    if (!slug) throw new BadRequestException('slug required');
    await this.clips.removeRecent(userId, k.data, slug);
  }
}

function num(v?: string): number | undefined {
  if (v == null) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}
