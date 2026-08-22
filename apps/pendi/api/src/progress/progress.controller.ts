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
 * Split from `LedgerController` only to break a module cycle — two controllers
 * may share a prefix as long as no route and method pair collides, so `/ledger`
 * stays one API.
 *
 * There is no PATCH counterpart and there will not be: the ledger is
 * append-only, so a correction is a negative delta, never an edit.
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
    // The DTO omits `source` and the service stamps it, so this door can only
    // ever record the user's own hand.
    return this.recorder.record(userId, parsed.data);
  }
}
