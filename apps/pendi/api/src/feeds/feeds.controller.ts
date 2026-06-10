import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { recommendFeeds, inferRegion } from '@pendi/presets';
import type {
  FeedItem,
  FeedRecommendation,
  FeedSubscription,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { StoreService } from '../store/store.service';
import { FeedsService } from './feeds.service';
import { FeedsPoller } from './feeds.poller';

const SubscribeRequest = z.object({ url: z.url() });
const MarkReadRequest = z.object({
  guids: z.union([z.array(z.string()).min(1), z.literal('all')]),
});

@Controller('feeds')
@UseGuards(AuthGuard)
export class FeedsController {
  constructor(
    private readonly feeds: FeedsService,
    private readonly poller: FeedsPoller,
    private readonly store: StoreService,
  ) {}

  @Get('subscriptions')
  subscriptions(@CurrentUserId() userId: string): Promise<FeedSubscription[]> {
    return this.store.getSubscriptions(userId);
  }

  @Post('subscriptions')
  async subscribe(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<FeedSubscription> {
    const parsed = SubscribeRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.feeds.subscribeByUrl(userId, parsed.data.url);
  }

  @Delete('subscriptions/:feedId')
  async unsubscribe(
    @Param('feedId') feedId: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.store.unsubscribeFeed(userId, feedId);
    return { ok: true };
  }

  @Get('items')
  items(
    @CurrentUserId() userId: string,
    @Query('unread') unread?: string,
    @Query('feedId') feedId?: string,
    @Query('limit') limit?: string,
  ): Promise<FeedItem[]> {
    return this.store.getFeedItems(userId, {
      unreadOnly: unread === 'true' || unread === '1',
      feedId: feedId || undefined,
      limit: Math.min(Number(limit) || 100, 200),
    });
  }

  @Post('items/read')
  async markRead(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    const parsed = MarkReadRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.store.markItemsRead(userId, parsed.data.guids);
    return { ok: true };
  }

  /** Curated feeds matching the user's interests (goals/hobbies/amenities). */
  @Get('recommendations')
  async recommendations(
    @CurrentUserId() userId: string,
  ): Promise<FeedRecommendation[]> {
    const profile = await this.store.getProfile(userId);
    if (!profile) throw new NotFoundException('No profile yet');
    const subs = await this.store.getSubscriptions(userId);
    const interests = [
      ...profile.goals.flatMap((g) => [g.label, g.category]),
      ...profile.amenities.flatMap((a) => [a.label, ...a.tags]),
      'news',
    ];
    return recommendFeeds({
      interests,
      region: inferRegion(profile.location),
      exclude: subs.map((s) => s.feed.url),
    }).map((f) => ({
      id: f.id,
      title: f.title,
      url: f.url,
      blurb: f.blurb ?? '',
      tags: f.tags,
    }));
  }

  /** Dev-only: force a poll round instead of waiting for the cron. */
  @Post('poll')
  async forcePoll(): Promise<{ ok: true }> {
    if (process.env.NODE_ENV === 'production') {
      throw new ForbiddenException('Dev-only endpoint');
    }
    await this.poller.tick();
    return { ok: true };
  }
}
