import { Controller, Get } from '@nestjs/common';
import { Public } from './common/admin-request';

@Controller()
export class AppController {
  /** Unauthenticated liveness probe for container healthchecks. */
  @Public()
  @Get('_health')
  health(): { ok: true; service: string } {
    return { ok: true, service: 'admin-api' };
  }
}
