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
  AcceptComparisonRequest,
  BindComparisonTrackerRequest,
  CreateComparisonRequest,
  InviteToComparisonRequest,
  UpdateComparisonRequest,
  type ComparisonSeriesResponse,
  type TrackerComparison,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { TrackerComparisonsService } from './tracker-comparisons.service';

/**
 * The manual door onto tracker comparisons — the only door, and the whole
 * capability: starting one, answering an invitation, choosing which of your own
 * trackers feeds it, and reading the shared chart. No chat tool sits above it.
 *
 * Bodies are parsed here with the shared Zod request schemas rather than by a
 * local DTO class, so the form, the client and the server can only ever hold
 * one definition of each field.
 */
@Controller('tracker-comparisons')
@UseGuards(AuthGuard)
export class TrackerComparisonsController {
  constructor(private readonly comparisons: TrackerComparisonsService) {}

  @Get()
  list(@CurrentUserId() userId: string): Promise<TrackerComparison[]> {
    return this.comparisons.list(userId);
  }

  @Post()
  create(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<TrackerComparison> {
    const parsed = CreateComparisonRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.comparisons.create(userId, parsed.data);
  }

  /** Everyone's numbers over `[from, to]`. `tz` is the client's
   *  `getTimezoneOffset()` in minutes, for bucketing a derived member's series
   *  into local days — the same convention `GET /tracker/:id/series` uses. */
  @Get(':id/series')
  series(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('tz') tz?: string,
  ): Promise<ComparisonSeriesResponse> {
    if (!from || !to) throw new BadRequestException('from and to are required');
    const tzOffsetMin = Number.isFinite(Number(tz)) ? Number(tz) : 0;
    return this.comparisons.series(userId, id, from, to, tzOffsetMin);
  }

  /**
   * Answer an invitation. `trackerId` is OPTIONAL in the body, which is what
   * lets a WATCHER through a door that used to demand the one thing they do not
   * have — this route parsed a rebind's body until watchers existed, so an
   * empty accept 400'd here before the service ever saw it.
   *
   * The schema being permissive does not make the rule permissive: whether an
   * absent `trackerId` is allowed depends on what THIS caller was invited as,
   * which is state, not shape. `TrackerComparisonsService.accept` holds that
   * table and refuses a participant who sends nothing.
   */
  @Post(':id/accept')
  accept(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<TrackerComparison> {
    const parsed = AcceptComparisonRequest.safeParse(body);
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

  /** Swap which of your OWN trackers feeds this comparison. */
  @Patch(':id/tracker')
  bind(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<TrackerComparison> {
    const parsed = BindComparisonTrackerRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.comparisons.bind(userId, id, parsed.data);
  }

  @Post(':id/invite')
  invite(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<TrackerComparison> {
    const parsed = InviteToComparisonRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.comparisons.invite(userId, id, parsed.data);
  }

  @Get(':id')
  get(
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<TrackerComparison> {
    return this.comparisons.get(userId, id);
  }

  @Patch(':id')
  update(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
    @Param('id') id: string,
  ): Promise<TrackerComparison> {
    const parsed = UpdateComparisonRequest.safeParse(body);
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
