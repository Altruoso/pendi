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
 * capability. No chat tool sits above it. The design is argued in
 * docs/COMPARISONS.md.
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
   *  `getTimezoneOffset()` in MINUTES, for bucketing a derived member's series
   *  into local days. */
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
   * `trackerId` is OPTIONAL in the body, so a WATCHER — who has none — is not
   * turned away at the door. The permissive SHAPE does not make the rule
   * permissive: whether an absent `trackerId` is allowed depends on what this
   * caller was invited as, which is state, and `TrackerComparisonsService.accept`
   * refuses a participant who sends nothing.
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
