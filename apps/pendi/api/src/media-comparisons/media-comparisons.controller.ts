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
 * The manual door onto watching something together — the only door, and the
 * whole capability: finding out a friend is watching the same thing, starting a
 * comparison, answering an invitation, pointing it at your own copy, and reading
 * where everybody has got to. No chat tool sits above it (AI.md requires a
 * manual path for every capability and never requires a tool on top; agreeing to
 * show somebody how far through a story you are should stay deliberate).
 *
 * Bodies are parsed here with the shared Zod request schemas rather than by a
 * local DTO class, so the form, the client and the server can only ever hold one
 * definition of each field.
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
   * Who among your friends also has this title and is open to company on it.
   *
   * **Declared before `GET :id`, and it has to stay there.** Nest matches routes
   * in declaration order, so a `:id` above this one would swallow `companions`
   * as a comparison id and answer 404 for the whole discovery surface.
   *
   * An empty list is the ordinary answer — nobody is watching this, or nobody
   * has opted in — and never an error. Missing parameters answer the same empty
   * way rather than 400: this is a background lookup a title view fires, and a
   * thrown error there is noise about a question nobody typed.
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
   * Where each participant has got to, plus who is in it. No window and no
   * `tz`: a position is not a series.
   *
   * **Two rules travel with this response that its shape cannot enforce, and a
   * consumer owes both.** The array is ordered by `joinedAt` and NEVER by
   * position — re-sorting it by `furthest` or `watched` builds the leaderboard
   * the server declined. And a member's position PAST THE VIEWER'S OWN is
   * revealed on ask, not at rest: the honest numbers are sent to everyone who
   * consented, and the client decides when to say them out loud. `completedAt`'s
   * mere presence discloses that the story HAS an ending, and `total` can
   * publish a run length the viewer's own row never carried. See
   * `MediaComparisonsService.progress` and docs/WATCHING-TOGETHER.md.
   */
  @Get(':id/progress')
  progress(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<MediaComparisonProgressResponse> {
    return this.comparisons.progress(userId, id);
  }

  /**
   * Answer an invitation. `mediaId` is OPTIONAL in the body, which is what lets
   * a WATCHER through a door that would otherwise demand the one thing they do
   * not have.
   *
   * The schema being permissive does not make the rule permissive: whether an
   * absent `mediaId` is allowed depends on what THIS caller was invited as,
   * which is state, not shape. `MediaComparisonsService.accept` holds that table
   * and refuses a participant who sends nothing.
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

  /** Point this at your own copy of the title — a confirmation rather than a
   *  choice (each person has at most one row per title), and the repair when
   *  untracking and re-adding minted a new row id. */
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
