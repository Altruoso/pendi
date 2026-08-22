import { Controller, Get, Header } from '@nestjs/common';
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
 * Nest sends no `Cache-Control` of its own, and every value here is meant to be
 * changed from the admin console and read back within seconds. Express already
 * emits a weak ETag for these bodies, so revalidating every time costs a 304.
 *
 * The edge honours it: Cloudflare's Browser Cache TTL is a FLOOR on what it
 * caches, not a blanket overwrite, and it does not touch a response it
 * classifies DYNAMIC — which an extension-less JSON route is. (Two documents in
 * this repo say otherwise; see docs/.pending/track-b-batch2.md.)
 */
const REVALIDATE = 'public, max-age=0, must-revalidate';

/**
 * Public app-config, unauthenticated: every value here is public by nature and
 * the signed-out welcome screen needs some of it before a session exists. The
 * admin console owns the writes.
 *
 * `enabled` means "show this value in the app", so it is only meaningful where
 * hiding the value leaves the app somewhere sane. Support has that and honours
 * the flag; brand and assets ignore it deliberately, each saying why below.
 */
@Controller('config')
export class ConfigController {
  constructor(
    private readonly config: ConfigRepository,
    private readonly env: ConfigService,
  ) {}

  /** Honours `enabled`: keeping the URL stored while hiding it is a real product
   *  state the admin console offers as a switch. */
  @Get('support')
  @Header('Cache-Control', REVALIDATE)
  async support(): Promise<SupportConfig> {
    const row = await this.config.get('support');
    if (!row?.enabled || !row.discordUrl) return {};
    return { discordUrl: row.discordUrl };
  }

  /** Empty means "use the app's default kit". `enabled` is not consulted:
   *  disabling could only produce that same empty answer. */
  @Get('brand')
  @Header('Cache-Control', REVALIDATE)
  async brand(): Promise<BrandConfig> {
    const row = await this.config.get('brand');
    const kit = WelcomeKit.safeParse(row?.welcomeKit);
    if (!kit.success) return {};
    return { welcomeKit: kit.data };
  }

  /**
   * The static-asset cache epoch. Empty until an admin has bumped it, so a fresh
   * deployment's asset URLs carry no query and stay byte-identical to whatever
   * nginx and the CDN already hold.
   *
   * `enabled` is not consulted, and here it matters most: suppressing a stored
   * epoch would UN-bust the cache, sending the app back to the exact address
   * whose stale bytes the bump existed to escape. A wrong epoch is fixed by
   * bumping again; going back is the bug.
   */
  @Get('assets')
  @Header('Cache-Control', REVALIDATE)
  async assets(): Promise<AssetConfig> {
    const row = await this.config.get('assets');
    const parsed = AssetConfig.safeParse({ version: row?.version });
    return parsed.success && parsed.data.version !== undefined
      ? { version: parsed.data.version }
      : {};
  }

  /** Env-driven, so the client gates uploads against the SAME cap the server
   *  enforces (`MessagesService`) instead of hardcoding one. */
  @Get('media')
  @Header('Cache-Control', REVALIDATE)
  media(): MediaConfig {
    const maxUploadBytes =
      Number(this.env.get<string>('MESSAGE_ATTACHMENT_MAX_BYTES')) ||
      DEFAULT_MESSAGE_ATTACHMENT_MAX_BYTES;
    return { maxUploadBytes };
  }
}
