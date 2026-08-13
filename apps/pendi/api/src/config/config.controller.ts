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
 * Ask every time, but ask cheaply.
 *
 * Nest sends no `Cache-Control` of its own. Every one of these values exists to
 * be changed from the admin console and read back within seconds, and a response
 * carrying no freshness information is one that every layer in front of it gets
 * to guess at. Express already emits a weak ETag for these bodies, so
 * "revalidate every time" costs a 304 and a couple of hundred bytes.
 *
 * The edge honours it. That is measured, not assumed, because two documents in
 * this repo say otherwise and both overstate: `apps/pendi/landing/README.md` and
 * `docker/prod/static.nginx.conf` describe the Cloudflare zone's 4-hour default
 * Browser Cache TTL as overwriting EVERY `Cache-Control` the origin sends, with
 * the nginx rules inert until the zone is switched to "Respect Existing Headers".
 * Curling production on 2026-08-01 (every response carries `server: cloudflare`,
 * so the host is certainly proxied):
 *
 *   /florasynth/textures/bark_color3.jpg   public, max-age=604800        HIT
 *   /tree-studio/textures/bark_color3.jpg  public, max-age=14400,
 *                                          must-revalidate               REVALIDATED
 *   /tree-studio/                          public, max-age=0,
 *                                          must-revalidate               DYNAMIC
 *   /api/config/support                    (no Cache-Control at all)     DYNAMIC
 *
 * Two things follow. The TTL is a FLOOR on what Cloudflare caches, not a
 * blanket overwrite: it raised the studio textures' origin `max-age=0` to 14400
 * and left the 604800 that nginx sets on `/florasynth/` alone — which also means
 * those nginx rules are demonstrably live today, not pending. And it does not
 * touch a response Cloudflare classifies DYNAMIC, which is what an
 * extension-less JSON route is: the `/api/config/support` line above is this
 * controller as it runs in production TODAY, without the header, and its silence
 * came back as silence rather than as four hours — while the equally-DYNAMIC
 * `/tree-studio/` HTML keeps its origin header byte for byte. So the header
 * below is expected to reach browsers as written, and the asset epoch is not
 * waiting on a dashboard switch.
 *
 * The epoch is the sharp case — one that reaches clients hours after it is
 * bumped substantially defeats the button that bumps it — but the others want
 * the same thing, so the policy is the controller's, not one route's.
 */
const REVALIDATE = 'public, max-age=0, must-revalidate';

/**
 * Public app-config the client reads (no auth — a Discord invite is public by
 * nature, and it's shown on the About page). The admin console owns writes; this
 * only reads the singletons.
 *
 * `enabled` means "show this value in the app", so it is only meaningful where
 * hiding the value leaves the app somewhere sane. Support has that — an About
 * page with no Discord link is a normal About page — and honours the flag. Brand
 * and assets do not, so they read the stored value and ignore the flag
 * deliberately; each says why below, because "ignored" and "ignored on purpose"
 * look identical from the outside and only one of them is a decision.
 */
@Controller('config')
export class ConfigController {
  constructor(
    private readonly config: ConfigRepository,
    private readonly env: ConfigService,
  ) {}

  /** The community/support config — empty when unset or disabled. Honours
   *  `enabled`: keeping the URL stored while hiding it is a real product state
   *  the admin console offers as a switch. */
  @Get('support')
  @Header('Cache-Control', REVALIDATE)
  async support(): Promise<SupportConfig> {
    const row = await this.config.get('support');
    if (!row?.enabled || !row.discordUrl) return {};
    return { discordUrl: row.discordUrl };
  }

  /** The brand config — which illustration kit the signed-out welcome screen
   *  uses. Empty when unset, so the app falls back to its own default.
   *
   *  `enabled` is not consulted: there is no kit-less welcome screen, and an
   *  empty answer already means "use the app's default" — the only thing
   *  disabling it could sensibly do, and what an unset row does anyway. */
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
   * deployment's asset URLs carry no query at all and stay byte-identical to
   * whatever nginx and the CDN already hold.
   *
   * Public and unauthenticated on purpose: it is one integer, the app needs it
   * before a session exists (the signed-out welcome screen paints assets too),
   * and gating it behind auth would make the first paint wait on a login.
   *
   * `enabled` is not consulted, and this is the route where that matters most.
   * Suppressing a stored epoch would not disable a feature — it would un-bust
   * the cache: the app would go back to building the exact address whose stale
   * bytes the bump existed to escape, and every browser still holding that copy
   * would serve it again without asking. Nothing writes `false` here, and if a
   * control ever wants to undo a bump it has to bump again. A wrong epoch is
   * fixed by moving forward; going back is the bug.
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

  /** Media limits (env-driven) so the client gates uploads against the SAME cap
   *  the server enforces, instead of hardcoding it. Mirrors MessagesService.
   *  No stored row, so no `enabled` to consider — it changes when the deployment
   *  does, which is exactly when a client must not be holding the old cap. */
  @Get('media')
  @Header('Cache-Control', REVALIDATE)
  media(): MediaConfig {
    const maxUploadBytes =
      Number(this.env.get<string>('MESSAGE_ATTACHMENT_MAX_BYTES')) ||
      DEFAULT_MESSAGE_ATTACHMENT_MAX_BYTES;
    return { maxUploadBytes };
  }
}
