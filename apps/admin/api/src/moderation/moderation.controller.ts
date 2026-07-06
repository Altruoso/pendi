import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentAdmin } from '../auth/current-admin.decorator';
import type { AdminContext } from '../common/admin-request';
import { ModerationService, type ResolveBody } from './moderation.service';

@Controller('moderation')
export class ModerationController {
  constructor(private readonly moderation: ModerationService) {}

  @Get('reports')
  reports(
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('q') q?: string,
  ) {
    return this.moderation.list({ status, page, pageSize, q });
  }

  @Post('reports/:id/resolve')
  resolve(
    @Param('id') id: string,
    @Body() body: ResolveBody,
    @CurrentAdmin() admin: AdminContext,
  ) {
    return this.moderation.resolve(id, body ?? {}, admin);
  }

  @Post('reports/:id/dismiss')
  dismiss(
    @Param('id') id: string,
    @Body() body: { note?: string },
    @CurrentAdmin() admin: AdminContext,
  ) {
    return this.moderation.dismiss(id, body ?? {}, admin);
  }
}
