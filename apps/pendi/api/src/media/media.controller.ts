import {
  BadRequestException,
  Controller,
  Get,
  Query,
  UseGuards,
} from '@nestjs/common';
import { MediaKind, type MediaSearchResponse } from '@pendi/types';
import { AuthGuard } from '../auth/auth.guard';
import { MediaService } from './media.service';

@Controller('media')
@UseGuards(AuthGuard)
export class MediaController {
  constructor(private readonly media: MediaService) {}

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
}
