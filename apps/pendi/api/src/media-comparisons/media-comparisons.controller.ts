import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  AcceptMediaComparisonRequest,
  BindMediaComparisonRequest,
  CreateMediaComparisonRequest,
  InviteToComparisonRequest,
  UpdateMediaComparisonRequest,
  type MediaCompanionsResponse,
  type MediaComparison,
  type MediaComparisonProgressResponse,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { MediaComparisonsService } from './media-comparisons.service';

/**
 * Watching something together (docs/WATCHING-TOGETHER.md). Deliberately the ONLY
 * door: no chat tool sits above it, because agreeing to show somebody how far
 * through a story you are should stay a deliberate act.
 */
@Controller('media-comparisons')
@UseGuards(AuthGuard)
export class MediaComparisonsController {
  constructor(private readonly comparisons: MediaComparisonsService) {}

  @Get()
  list(@CurrentUserId() userId: string): Promise<MediaComparison[]> {
    return this.comparisons.list(userId);
  }

  @Post()
  create(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<MediaComparison> {
    const parsed = CreateMediaComparisonRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.comparisons.create(userId, parsed.data);
  }

  /**
   * **Must stay declared before `GET :id`.** Nest matches in declaration order,
   * so a `:id` above this would swallow `companions` as a comparison id and 404
   * the whole discovery surface.
   *
   * Missing parameters answer EMPTY rather than 400: a title view fires this in
   * the background, and an error there is noise about a question nobody typed.
   */
  @Get('companions')
  companions(
    @CurrentUserId() userId: string,
    @Query('provider') provider?: string,
    @Query('externalId') externalId?: string,
  ): Promise<MediaCompanionsResponse> {
    return this.comparisons.companions(
      userId,
      provider ?? '',
      externalId ?? '',
    );
  }

  /**
   * **Two rules travel with this response that its shape cannot enforce.** The
   * array is ordered by `joinedAt` and NEVER by position — re-sorting on
   * `furthest` or `watched` builds the leaderboard the server declined. And a
   * member's position PAST THE VIEWER'S OWN is revealed on ask, not at rest:
   * `completedAt`'s mere presence discloses that the story HAS an ending, and
   * `total` can publish a run length the viewer's own row never carried.
   * docs/WATCHING-TOGETHER.md.
   */
  @Get(':id/progress')
  progress(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<MediaComparisonProgressResponse> {
    return this.comparisons.progress(userId, id);
  }

  /**
   * `mediaId` is OPTIONAL in the body so a WATCHER can get through, but the
   * schema being permissive does not make the RULE permissive: whether an absent
   * `mediaId` is allowed depends on what this caller was invited as, which is
   * state rather than shape, and `MediaComparisonsService.accept` holds it.
   */
  @Post(':id/accept')
  accept(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<MediaComparison> {
    const parsed = AcceptMediaComparisonRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.comparisons.accept(userId, id, parsed.data);
  }

  @Post(':id/decline')
  decline(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<void> {
    return this.comparisons.decline(userId, id);
  }

  @Post(':id/leave')
  leave(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<void> {
    return this.comparisons.leave(userId, id);
  }

  /** A confirmation rather than a choice — each person has at most one row per
   *  title — and the repair when untracking and re-adding minted a new id. */
  @Patch(':id/media')
  bind(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<MediaComparison> {
    const parsed = BindMediaComparisonRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.comparisons.bind(userId, id, parsed.data);
  }

  @Post(':id/invite')
  invite(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<MediaComparison> {
    const parsed = InviteToComparisonRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.comparisons.invite(userId, id, parsed.data);
  }

  @Get(':id')
  get(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<MediaComparison> {
    return this.comparisons.get(userId, id);
  }

  @Patch(':id')
  update(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<MediaComparison> {
    const parsed = UpdateMediaComparisonRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.comparisons.update(userId, id, parsed.data);
  }

  @Delete(':id')
  remove(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<void> {
    return this.comparisons.remove(userId, id);
  }
}
