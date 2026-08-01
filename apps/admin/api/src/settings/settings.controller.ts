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

/** The kits the signed-out welcome screen can draw its artwork from. */
const WELCOME_KITS: readonly WelcomeKitValue[] = ['retro-warm', 'pendulum'];

/** App-wide settings the admin manages: the community Discord URL + branding. */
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

  @Get('brand')
  getBrand(): Promise<ConfigRow | null> {
    return this.settings.getBrand();
  }

  /** Choose the illustration kit the signed-out welcome screen uses. */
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

  /** The current asset cache epoch, for showing the admin what it is now. */
  @Get('assets')
  getAssets(): Promise<ConfigRow | null> {
    return this.settings.getAssets();
  }

  /**
   * Bump the epoch. POST, not PUT: it is not idempotent — each call is a
   * deliberate new epoch, and replaying it must bust again rather than settle on
   * a value. Takes no body for the same reason the service picks the number.
   *
   * Never null, unlike the getters: a bump that answers 200 has written a row,
   * so the console can show the number it produced without a fallback.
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
