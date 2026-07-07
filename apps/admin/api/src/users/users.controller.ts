import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentAdmin } from '../auth/current-admin.decorator';
import type { AdminContext } from '../common/admin-request';
import { UsersService } from './users.service';

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list(
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('q') q?: string,
    @Query('sort') sort?: string,
    @Query('dir') dir?: string,
    @Query('filter') filter?: string,
    @Query('tier') tier?: string,
    @Query('provider') provider?: string,
  ) {
    return this.users.list({
      page,
      pageSize,
      q,
      sort,
      dir,
      filter,
      tier,
      provider,
    });
  }

  /** Batch-resolve user ids → {email, name} for user-column links. */
  @Post('resolve')
  resolve(@Body() body: { ids?: string[] }) {
    return this.users.resolve(Array.isArray(body?.ids) ? body.ids : []);
  }

  @Get(':id')
  detail(@Param('id') id: string) {
    return this.users.detail(id);
  }

  @Post(':id/verify-email')
  verifyEmail(@Param('id') id: string, @CurrentAdmin() admin: AdminContext) {
    return this.users.verifyEmail(id, admin);
  }

  @Post(':id/revoke-sessions')
  revokeSessions(@Param('id') id: string, @CurrentAdmin() admin: AdminContext) {
    return this.users.revokeSessions(id, admin);
  }

  @Post(':id/ban')
  ban(
    @Param('id') id: string,
    @Body() body: { reason?: string },
    @CurrentAdmin() admin: AdminContext,
  ) {
    return this.users.setBanned(id, true, body?.reason, admin);
  }

  @Post(':id/unban')
  unban(@Param('id') id: string, @CurrentAdmin() admin: AdminContext) {
    return this.users.setBanned(id, false, undefined, admin);
  }

  @Delete(':id')
  purge(@Param('id') id: string, @CurrentAdmin() admin: AdminContext) {
    return this.users.purge(id, admin);
  }
}
