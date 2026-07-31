import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AssetConfig,
  type BrandConfig,
  DEFAULT_MESSAGE_ATTACHMENT_MAX_BYTES,
  type MediaConfig,
  type SupportConfig,
  WelcomeKit,
} from '@pendi/types';
import { ConfigRepository } from '@pendi/data';

/**
 * Public app-config the client reads (no auth — a Discord invite is public by
 * nature, and it's shown on the About page). The admin console owns writes; this
 * service only reads the singleton and exposes a value when it's enabled.
 */
@Controller('config')
export class ConfigController {
  constructor(
    private readonly config: ConfigRepository,
    private readonly env: ConfigService,
  ) {}

  /** The community/support config — empty when unset or disabled. */
  @Get('support')
  async support(): Promise<SupportConfig> {
    const row = await this.config.get('support');
    if (!row?.enabled || !row.discordUrl) return {};
    return { discordUrl: row.discordUrl };
  }

  /** The brand config — which illustration kit the signed-out welcome screen
   *  uses. Empty when unset, so the app falls back to its own default. */
  @Get('brand')
  async brand(): Promise<BrandConfig> {
    const row = await this.config.get('brand');
    const kit = WelcomeKit.safeParse(row?.welcomeKit);
    if (!kit.success) return {};
    return { welcomeKit: kit.data };
  }

  /**
   * The static-asset cache epoch. Empty until an admin has bumped it, so a fresh
   * deployment's asset URLs carry no query at all and stay byte-identical to
   * whatever nginx and the CDN already hold.
   *
   * Public and unauthenticated on purpose: it is one integer, the app needs it
   * before a session exists (the signed-out welcome screen paints assets too),
   * and gating it behind auth would make the first paint wait on a login.
   */
  @Get('assets')
  async assets(): Promise<AssetConfig> {
    const row = await this.config.get('assets');
    const parsed = AssetConfig.safeParse({ version: row?.version });
    return parsed.success && parsed.data.version !== undefined
      ? { version: parsed.data.version }
      : {};
  }

  /** Media limits (env-driven) so the client gates uploads against the SAME cap
   *  the server enforces, instead of hardcoding it. Mirrors MessagesService. */
  @Get('media')
  media(): MediaConfig {
    const maxUploadBytes =
      Number(this.env.get<string>('MESSAGE_ATTACHMENT_MAX_BYTES')) ||
      DEFAULT_MESSAGE_ATTACHMENT_MAX_BYTES;
    return { maxUploadBytes };
  }
}
