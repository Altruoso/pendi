import {
  BadRequestException,
  Body,
  Controller,
  Post,
  UseGuards,
} from '@nestjs/common';
import { RecordProgressRequest, type ProgressEvent } from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { ProgressRecorderService } from './progress-recorder.service';

/**
 * `POST /ledger/progress` — recording that a piece of pending work moved.
 *
 * Separate from `LedgerController` only because its service needs
 * `PursuitsService` and `ProjectsService`, both of which already depend on
 * `LedgerModule`; a Nest controller may share a prefix with another as long as
 * no route+method pair collides, so the `/ledger` surface stays one API.
 *
 * There is no PATCH counterpart, and there will not be: a correction is a
 * negative delta, never an edit. The ledger is append-only.
 */
@Controller('ledger')
@UseGuards(AuthGuard)
export class ProgressController {
  constructor(private readonly recorder: ProgressRecorderService) {}

  @Post('progress')
  async record(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<ProgressEvent> {
    const parsed = RecordProgressRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    // No `source` argument anywhere on this path: the DTO omits it and the
    // service stamps it, so this door is always the user's own hand.
    return this.recorder.record(userId, parsed.data);
  }
}
