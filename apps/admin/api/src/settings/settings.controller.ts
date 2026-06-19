import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Put,
} from '@nestjs/common';
import type { ConfigRow } from '@pendi/data';
import { CurrentAdmin } from '../auth/current-admin.decorator';
import type { AdminContext } from '../common/admin-request';
import { SettingsService } from './settings.service';

/** App-wide settings the admin manages. Today: the community Discord URL. */
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('discord')
  getDiscord(): Promise<ConfigRow | null> {
    return this.settings.getDiscord();
  }

  /** Set/update the URL and whether it's live (toggle `enabled` off to disable). */
  @Put('discord')
  setDiscord(
    @Body() body: { url?: unknown; enabled?: unknown },
    @CurrentAdmin() admin: AdminContext,
  ): Promise<ConfigRow | null> {
    const url = typeof body?.url === 'string' ? body.url.trim() : '';
    if (!url)
      throw new BadRequestException('A Discord invite URL is required.');
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new BadRequestException('Enter a valid URL.');
    }
    if (parsed.protocol !== 'https:') {
      throw new BadRequestException('The URL must start with https://');
    }
    // Default to enabled when setting a URL; pass enabled:false to disable it.
    const enabled = body?.enabled !== false;
    return this.settings.setDiscord(url, enabled, admin);
  }

  @Delete('discord')
  deleteDiscord(@CurrentAdmin() admin: AdminContext): Promise<{ ok: true }> {
    return this.settings.deleteDiscord(admin);
  }
}
