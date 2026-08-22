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

/** One row per user, board JSON stored verbatim. Clients keep a per-device cache
 *  and sync here when signed in, LAST WRITE WINS — there is no merge. */
@Controller('dashboards')
@UseGuards(AuthGuard)
export class DashboardsController {
  constructor(private readonly dashboards: DashboardRepository) {}

  /** Null when nothing has ever been synced. */
  @Get()
  async get(@CurrentUserId() userId: string): Promise<DashboardState | null> {
    return this.dashboards.get(userId);
  }

  /** The WHOLE board state; there is no partial write. */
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
