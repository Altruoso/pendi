import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CreateReportRequest, type BlockedUser } from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import { ModerationService } from './moderation.service';

/** User-facing safety controls: block/unblock and report. */
@Controller('moderation')
@UseGuards(AuthGuard)
export class ModerationController {
  constructor(private readonly moderation: ModerationService) {}

  @Get('blocks')
  blocks(@CurrentUserId() userId: string): Promise<BlockedUser[]> {
    return this.moderation.listBlocked(userId);
  }

  @Post('blocks/:userId')
  @HttpCode(204)
  async block(
    @Param('userId') target: string,
    @CurrentUserId() userId: string,
  ): Promise<void> {
    await this.moderation.block(userId, target);
  }

  @Delete('blocks/:userId')
  @HttpCode(204)
  async unblock(
    @Param('userId') target: string,
    @CurrentUserId() userId: string,
  ): Promise<void> {
    await this.moderation.unblock(userId, target);
  }

  @Post('reports')
  @HttpCode(204)
  async report(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<void> {
    const parsed = CreateReportRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    await this.moderation.report(userId, parsed.data);
  }
}
