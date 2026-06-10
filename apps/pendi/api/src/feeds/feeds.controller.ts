import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { recommendFeeds, inferRegion } from '@pendi/presets';
import type { FeedRecommendation, FetchedFeed } from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { ProfileRepository } from '../profile/profile.repository';
import { FeedsService } from './feeds.service';

const UrlParam = z.url();

@Controller('feeds')
@UseGuards(AuthGuard)
export class FeedsController {
  constructor(
    private readonly feeds: FeedsService,
    private readonly profiles: ProfileRepository,
  ) {}

  /**
   * Stateless feed proxy: fetch + parse + sanitize one feed (Valkey-cached).
   * Subscriptions/folders/read-state live in the CLIENT's local store.
   * Auth-guarded so it isn't an open proxy.
   */
  @Get('fetch')
  async fetch(@Query('url') url?: string): Promise<FetchedFeed> {
    const parsed = UrlParam.safeParse(url);
    if (!parsed.success) throw new BadRequestException('Invalid feed URL');
    return this.feeds.fetch(parsed.data);
  }

  /** Curated feeds matching the user's interests (goals/hobbies/amenities). */
  @Get('recommendations')
  async recommendations(
    @CurrentUserId() userId: string,
  ): Promise<FeedRecommendation[]> {
    const profile = await this.profiles.get(userId);
    if (!profile) throw new NotFoundException('No profile yet');
    const interests = [
      ...profile.goals.flatMap((g) => [g.label, g.category]),
      ...profile.amenities.flatMap((a) => [a.label, ...a.tags]),
      'news',
    ];
    return recommendFeeds({
      interests,
      region: inferRegion(profile.location),
    }).map((f) => ({
      id: f.id,
      title: f.title,
      url: f.url,
      blurb: f.blurb ?? '',
      tags: f.tags,
    }));
  }
}
