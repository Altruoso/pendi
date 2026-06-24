import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Put,
  UseGuards,
} from '@nestjs/common';
import { DashboardState } from '@pendi/types';
import { DashboardRepository } from '@pendi/data';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';

/**
 * The signed-in account's home dashboards (the customizable widget board). One
 * row per user; the board JSON is stored verbatim. Per-device clients keep a
 * localStorage cache and sync here when logged in — last write wins.
 */
@Controller('dashboards')
@UseGuards(AuthGuard)
export class DashboardsController {
  constructor(private readonly dashboards: DashboardRepository) {}

  /** The user's dashboards, or null when none have been synced yet. */
  @Get()
  async get(@CurrentUserId() userId: string): Promise<DashboardState | null> {
    return this.dashboards.get(userId);
  }

  /** Upsert the user's dashboards (the whole board state). */
  @Put()
  async save(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<DashboardState> {
    const parsed = DashboardState.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.dashboards.save(userId, parsed.data);
  }
}
