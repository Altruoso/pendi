import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  StartFocusRequest,
  StopFocusRequest,
  UpdateLiveFocusRequest,
  type LiveFocusSession,
  type StopFocusResponse,
} from '@pendi/types';
import { z } from 'zod';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { FocusService } from './focus.service';

/** Pause and resume carry nothing but the version they are acting on — there
 *  is no shared DTO because there is no other field to agree about. */
const VersionOnlyRequest = z.object({
  version: z.number().int().min(1),
});

/**
 * The live focus timer (docs/BOT.md § "The live focus timer").
 *
 * Sits beside the recorded-session routes in the todos module because the two
 * are one story: this is the run in progress, and stopping it is what writes the
 * `focus_session` rows `POST /todos/focus` otherwise records by hand.
 *
 * Note the read: **no live timer is an empty 200, never a 404.** A 404 there
 * would make "nothing is running" indistinguishable from a bad path or a
 * revoked session, and every caller would have to guess which it was.
 */
@Controller('focus')
@UseGuards(AuthGuard)
export class FocusController {
  constructor(private readonly focus: FocusService) {}

  /** The running timer, or an empty body. The client's `json()` maps that to
   *  null, which is what `getLiveFocus()` returns. */
  @Get('live')
  async live(
    @CurrentUserId() userId: string,
  ): Promise<LiveFocusSession | undefined> {
    return (await this.focus.get(userId)) ?? undefined;
  }

  /** Begin a run. 409 `FOCUS_ALREADY_ACTIVE` unless `replace` is set. */
  @Post('live/start')
  start(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<LiveFocusSession> {
    const parsed = StartFocusRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.focus.start(userId, parsed.data);
  }

  @Post('live/pause')
  pause(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<LiveFocusSession> {
    const parsed = VersionOnlyRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.focus.pause(userId, parsed.data.version);
  }

  @Post('live/resume')
  resume(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<LiveFocusSession> {
    const parsed = VersionOnlyRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.focus.resume(userId, parsed.data.version);
  }

  /** Re-point at a to-do or plan block. Absent leaves it; `null` removes it. */
  @Patch('live')
  update(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<LiveFocusSession> {
    const parsed = UpdateLiveFocusRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.focus.update(userId, parsed.data);
  }

  /** End the run — `finish` records what was completed, `abandon` does not. */
  @Post('live/stop')
  stop(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<StopFocusResponse> {
    const parsed = StopFocusRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.focus.stop(userId, parsed.data);
  }
}
