import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Post,
  Put,
} from '@nestjs/common';
import type { ConfigRow } from '@pendi/data';
import { CurrentAdmin } from '../auth/current-admin.decorator';
import type { AdminContext } from '../common/admin-request';
import { SettingsService, type WelcomeKitValue } from './settings.service';

/** What the signed-out welcome screen can draw its artwork from. */
const WELCOME_KITS: readonly WelcomeKitValue[] = ['retro-warm', 'pendulum'];

@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('discord')
  getDiscord(): Promise<ConfigRow | null> {
    return this.settings.getDiscord();
  }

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
    // Setting a URL enables it unless `enabled: false` says otherwise.
    const enabled = body?.enabled !== false;
    return this.settings.setDiscord(url, enabled, admin);
  }

  @Get('brand')
  getBrand(): Promise<ConfigRow | null> {
    return this.settings.getBrand();
  }

  @Put('brand')
  setBrand(
    @Body() body: { welcomeKit?: unknown },
    @CurrentAdmin() admin: AdminContext,
  ): Promise<ConfigRow | null> {
    const kit = body?.welcomeKit;
    if (
      typeof kit !== 'string' ||
      !WELCOME_KITS.includes(kit as WelcomeKitValue)
    ) {
      throw new BadRequestException(
        `welcomeKit must be one of: ${WELCOME_KITS.join(', ')}`,
      );
    }
    return this.settings.setBrand(kit as WelcomeKitValue, admin);
  }

  @Get('assets')
  getAssets(): Promise<ConfigRow | null> {
    return this.settings.getAssets();
  }

  /**
   * POST, not PUT: bumping the asset epoch is not idempotent, and a replay must
   * bust again rather than settle on a value. Never null, unlike the getters — a
   * 200 here means a row was written.
   */
  @Post('assets/bust')
  bustAssets(@CurrentAdmin() admin: AdminContext): Promise<ConfigRow> {
    return this.settings.bustAssets(admin);
  }

  @Delete('discord')
  deleteDiscord(@CurrentAdmin() admin: AdminContext): Promise<{ ok: true }> {
    return this.settings.deleteDiscord(admin);
  }
}
