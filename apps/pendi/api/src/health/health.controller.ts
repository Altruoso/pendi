import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Put,
  UseGuards,
} from '@nestjs/common';
import { HealthSnapshot } from '@pendi/types';
import { HealthSnapshotRepository } from '@pendi/data';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';

/**
 * Cross-device sync for the compact health snapshot: the native app (the
 * only platform that can read HealthKit / Health Connect) uploads its latest
 * derived summary; the web reads it back so the same melatonin/grogginess
 * bands, bedtime guidance, and insights appear there too — and server-side
 * plan generation falls back to it when a request carries none. Always the
 * compact summary, never raw samples; DELETE is the "stop syncing" action.
 */
@Controller('health')
@UseGuards(AuthGuard)
export class HealthController {
  constructor(private readonly snapshots: HealthSnapshotRepository) {}

  @Put('snapshot')
  async save(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<{ ok: true }> {
    const parsed = HealthSnapshot.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.snapshots.save(userId, parsed.data);
    return { ok: true };
  }

  @Get('snapshot')
  async get(
    @CurrentUserId() userId: string,
  ): Promise<{ snapshot: HealthSnapshot | null }> {
    return { snapshot: await this.snapshots.get(userId) };
  }

  @Delete('snapshot')
  async remove(@CurrentUserId() userId: string): Promise<{ ok: true }> {
    await this.snapshots.remove(userId);
    return { ok: true };
  }
}
