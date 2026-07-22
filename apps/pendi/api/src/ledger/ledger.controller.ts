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
  type ProgressEvent,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { LedgerService } from './ledger.service';

/** Reads are bounded: `progress_event` generalises a log that used to be
 *  capped at 100 and inherits no cap of its own. */
const MAX_PAGE = 200;

/**
 * The read door onto the ledger (issue #180) — the progress a person records.
 *
 * `POST /ledger/progress` lives in `ProgressController` instead: recording
 * against a pursuit or a step has to go through the service that owns that
 * subject's log, or the number moves nothing the person can see.
 *
 * This route set once also carried achievements — what a practice produced, as
 * opposed to how long it ran. Those were removed with the surface that read
 * them; see docs/GOALS.md.
 */
@Controller('ledger')
@UseGuards(AuthGuard)
export class LedgerController {
  constructor(private readonly ledger: LedgerService) {}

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
}
