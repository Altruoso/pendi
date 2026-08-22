import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  CreateStoryPresignRequest,
  FinalizeStoryRequest,
  type MyStory,
  type StoryFeed,
  type StoryPresignResponse,
  type StorySlide,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { StoriesService } from './stories.service';

/** Ephemeral stories, 24h, per-story audience ACL. All media is private. */
@Controller('stories')
@UseGuards(AuthGuard)
export class StoriesController {
  constructor(private readonly stories: StoriesService) {}

  /** Step 1 of posting a story: presign the media upload. */
  @Post('presign')
  async presign(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<StoryPresignResponse> {
    const parsed = CreateStoryPresignRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.stories.presign(userId, parsed.data);
  }

  /** Step 2: publish, and go live for 24h. */
  @Post('finalize')
  async finalize(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<StorySlide> {
    const parsed = FinalizeStoryRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.stories.finalize(userId, parsed.data);
  }

  @Get('feed')
  async feed(@CurrentUserId() userId: string): Promise<StoryFeed> {
    return this.stories.feed(userId);
  }

  @Get('mine')
  async mine(@CurrentUserId() userId: string): Promise<MyStory> {
    return this.stories.mine(userId);
  }

  @Get('author/:userId')
  async author(
    @Param('userId') authorId: string,
    @CurrentUserId() userId: string,
  ): Promise<StorySlide[]> {
    return this.stories.authorStory(userId, authorId);
  }

  @Post(':id/seen')
  @HttpCode(204)
  async seen(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<void> {
    await this.stories.markSeen(userId, id);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<void> {
    await this.stories.deleteStory(userId, id);
  }
}
