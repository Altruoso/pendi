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
  CreateAchievementRequest,
  RecordProgressRequest,
  UpdateAchievementRequest,
  type Achievement,
  type ProgressEvent,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { LedgerService } from './ledger.service';

/** Reads are bounded: `progress_event` generalises a log that used to be
 *  capped at 100 and inherits no cap of its own. */
const MAX_PAGE = 200;

/**
 * The manual door onto the ledger (issue #180) — achievements a person writes
 * for themselves, and the progress they record. It ships BEFORE any chat tool,
 * per AI.md: recording is a capability, and AI may only ever be a faster way to
 * fill the same two forms.
 *
 * Neither POST accepts `source`. The DTOs omit it and the service stamps it, so
 * no caller on this route can claim a completion was the user's.
 */
@Controller('ledger')
@UseGuards(AuthGuard)
export class LedgerController {
  constructor(private readonly ledger: LedgerService) {}

  /** What they have made — newest first, or one subject's shelf. */
  @Get('achievements')
  async listAchievements(
    @CurrentUserId() userId: string,
    @Query('subjectId') subjectId?: string,
  ): Promise<Achievement[]> {
    return this.ledger.listAchievements(userId, subjectId);
  }

  @Post('achievements')
  async createAchievement(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Achievement> {
    const parsed = CreateAchievementRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.ledger.createAchievement(userId, parsed.data);
  }

  /** Only the wording and the note move — the subject and the date are what
   *  happened, and correcting those is a delete plus a create. */
  @Patch('achievements/:id')
  async updateAchievement(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<Achievement> {
    const parsed = UpdateAchievementRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.ledger.updateAchievement(userId, id, parsed.data);
  }

  @Delete('achievements/:id')
  async removeAchievement(
    @Param('id') id: string,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    await this.ledger.removeAchievement(userId, id);
    return { ok: true };
  }

  @Get('progress')
  async listProgress(
    @CurrentUserId() userId: string,
    @Query('subjectId') subjectId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
  ): Promise<ProgressEvent[]> {
    const parsed = Number.parseInt(limit ?? '', 10);
    const bounded = Number.isFinite(parsed)
      ? Math.min(Math.max(parsed, 1), MAX_PAGE)
      : MAX_PAGE;
    return this.ledger.listProgress(userId, {
      ...(subjectId ? { subjectId } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      limit: bounded,
    });
  }

  /** Record that something moved. Corrections are negative deltas, never
   *  edits — which is why there is no PATCH here. */
  @Post('progress')
  async recordProgress(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<ProgressEvent> {
    const parsed = RecordProgressRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    // No `source` argument: this door is always the user's own hand.
    return this.ledger.recordProgress(userId, parsed.data);
  }
}
