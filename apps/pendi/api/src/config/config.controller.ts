import { Controller, Get } from '@nestjs/common';
import type { SupportConfig } from '@pendi/types';
import { ConfigRepository } from '@pendi/data';

/**
 * Public app-config the client reads (no auth — a Discord invite is public by
 * nature, and it's shown on the About page). The admin console owns writes; this
 * service only reads the singleton and exposes a value when it's enabled.
 */
@Controller('config')
export class ConfigController {
  constructor(private readonly config: ConfigRepository) {}

  /** The community/support config — empty when unset or disabled. */
  @Get('support')
  async support(): Promise<SupportConfig> {
    const row = await this.config.get('support');
    if (!row?.enabled || !row.discordUrl) return {};
    return { discordUrl: row.discordUrl };
  }
}
