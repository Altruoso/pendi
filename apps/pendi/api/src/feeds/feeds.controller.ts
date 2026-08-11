import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { recommendFeeds, inferRegion } from '@pendi/presets';
import {
  CreateReaderFolderRequest,
  SubscribeFeedRequest,
  type FeedItem,
  type FeedRecommendation,
  type FeedSubscription,
  type ReaderFolder,
  type ReaderState,
} from '@pendi/types';
import {
  FeedSubscriptionRepository,
  ReaderFolderRepository,
} from '@pendi/data';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { AdultGuard } from '../auth/adult.guard';
import { ProfileRepository } from '../profile/profile.repository';
import { FeedsService } from './feeds.service';

// Subscribe and folder-naming are shared shapes now (`@pendi/types`), so the
// form that fills them and the route that accepts them validate against one
// schema instead of two that happened to agree.
const PatchSubRequest = z.object({
  folderId: z.string().nullable().optional(),
  order: z.number().int().optional(),
});
const ReorderSubsRequest = z.object({
  folderId: z.string().nullable(),
  feedIds: z.array(z.string()),
});
const ReorderFoldersRequest = z.object({ ids: z.array(z.string()) });
const MarkReadRequest = z.object({
  guids: z.union([z.array(z.string()).min(1), z.literal('all')]),
});

/** Server-side reader: subscriptions, folders, items, and read marks follow
 *  the account — the same reader on every device.
 *  18+ only: the reader surfaces unfiltered external content, kept away from
 *  the teen audience. AdultGuard runs after AuthGuard (which sets req.userId). */
@Controller('feeds')
@UseGuards(AuthGuard, AdultGuard)
export class FeedsController {
  constructor(
    private readonly feeds: FeedsService,
    private readonly profiles: ProfileRepository,
    private readonly subs: FeedSubscriptionRepository,
    private readonly folders: ReaderFolderRepository,
  ) {}

  // ── Reader state ─────────────────────────────────────────────────────────

  @Get('reader')
  reader(@CurrentUserId() userId: string): Promise<ReaderState> {
    return this.feeds.readerState(userId);
  }

  // ── Subscriptions ────────────────────────────────────────────────────────

  @Post('subscriptions')
  async subscribe(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<FeedSubscription> {
    const parsed = SubscribeFeedRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException('Invalid feed URL');
    return this.feeds.subscribeByUrl(
      userId,
      parsed.data.url,
      parsed.data.folderId,
    );
  }

  @Delete('subscriptions/:feedId')
  @HttpCode(204)
  async unsubscribe(
    @Param('feedId') feedId: string,
    @CurrentUserId() userId: string,
  ): Promise<void> {
    await this.subs.remove(userId, feedId);
  }

  /** Move a feed between folders / set its order. */
  @Patch('subscriptions/:feedId')
  @HttpCode(204)
  async patchSubscription(
    @Param('feedId') feedId: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<void> {
    const parsed = PatchSubRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.subs.patch(userId, feedId, parsed.data);
  }

  /** Drag-and-drop: the complete ordered membership of one group. */
  @Post('subscriptions/reorder')
  @HttpCode(204)
  async reorderSubscriptions(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<void> {
    const parsed = ReorderSubsRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const { folderId, feedIds } = parsed.data;
    for (let i = 0; i < feedIds.length; i++) {
      await this.subs.patch(userId, feedIds[i], { folderId, order: i });
    }
  }

  // ── Folders ──────────────────────────────────────────────────────────────

  @Post('folders')
  async createFolder(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<ReaderFolder> {
    const parsed = CreateReaderFolderRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const existing = await this.folders.listFor(userId);
    const folder: ReaderFolder = {
      id: randomUUID(),
      name: parsed.data.name,
      order: existing.length,
    };
    await this.folders.upsert(userId, folder);
    return folder;
  }

  /** Renaming sends the same single field a create does, so it validates
   *  against the same shape — see {@link CreateReaderFolderRequest}. */
  @Patch('folders/:id')
  @HttpCode(204)
  async renameFolder(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<void> {
    const parsed = CreateReaderFolderRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.folders.patch(userId, id, { name: parsed.data.name });
  }

  /** Delete a folder; its feeds drop back to the top level. */
  @Delete('folders/:id')
  @HttpCode(204)
  async deleteFolder(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<void> {
    await this.subs.clearFolder(userId, id);
    await this.folders.remove(userId, id);
  }

  @Post('folders/reorder')
  @HttpCode(204)
  async reorderFolders(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<void> {
    const parsed = ReorderFoldersRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const { ids } = parsed.data;
    for (let i = 0; i < ids.length; i++) {
      await this.folders.patch(userId, ids[i], { order: i });
    }
  }

  // ── Items & read marks ───────────────────────────────────────────────────

  @Get('items')
  items(
    @CurrentUserId() userId: string,
    @Query('feedId') feedId?: string,
    @Query('unread') unread?: string,
    @Query('limit') limit?: string,
    @Query('before') before?: string,
    @Query('beforeId') beforeId?: string,
  ): Promise<FeedItem[]> {
    return this.feeds.itemsFor(userId, {
      feedId: feedId || undefined,
      unreadOnly: unread === 'true' || unread === '1',
      limit: Number(limit) || undefined,
      // Keyset cursor: both parts required, or no cursor (first page).
      before:
        before && beforeId
          ? { publishedAt: before, guid: beforeId }
          : undefined,
    });
  }

  @Post('items/read')
  @HttpCode(204)
  async markRead(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<void> {
    const parsed = MarkReadRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.feeds.markRead(userId, parsed.data.guids);
  }

  /** Pull fresh items for this user's feeds right now. */
  @Post('refresh')
  async refresh(@CurrentUserId() userId: string): Promise<{ added: number }> {
    return { added: await this.feeds.refreshFor(userId) };
  }

  // ── Recommendations ──────────────────────────────────────────────────────

  /** Curated feeds matching the user's interests (goals/hobbies/amenities). */
  @Get('recommendations')
  async recommendations(
    @CurrentUserId() userId: string,
  ): Promise<FeedRecommendation[]> {
    const profile = await this.profiles.get(userId);
    if (!profile) throw new NotFoundException('No profile yet');
    const state = await this.feeds.readerState(userId);
    const interests = [
      ...profile.goals.flatMap((g) => [g.label, g.category]),
      ...profile.amenities.flatMap((a) => [a.label, ...a.tags]),
      'news',
    ];
    return recommendFeeds({
      interests,
      region: inferRegion(profile.location),
      exclude: state.subs.map((s) => s.feed.url),
    }).map((f) => ({
      id: f.id,
      title: f.title,
      url: f.url,
      blurb: f.blurb ?? '',
      tags: f.tags,
    }));
  }
}
