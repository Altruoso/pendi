// Server-published branding: support links, the welcome illustration kit,
// and the asset version.

import { z } from "zod";

/** Public support/community config (admin-managed). A field is absent when it's
 *  unset or disabled — the app then shows nothing for it. */
export const SupportConfig = z.object({
  /** A Discord invite URL to surface on the About / support page. */
  discordUrl: z.string().optional(),
});
export type SupportConfig = z.infer<typeof SupportConfig>;

/** Which illustration kit the signed-out welcome screen draws from. */
export const WelcomeKit = z.enum(["retro-warm", "pendulum"]);
export type WelcomeKit = z.infer<typeof WelcomeKit>;

/** Public brand config (admin-managed). A field is absent when it's unset — the
 *  app then falls back to its own default. */
export const BrandConfig = z.object({
  /** The illustration kit the signed-out welcome screen uses. */
  welcomeKit: WelcomeKit.optional(),
});
export type BrandConfig = z.infer<typeof BrandConfig>;

/**
 * The cache epoch for MUTABLE static assets — those served from a stable URL
 * whose bytes can change under it. nginx stamps images `max-age=604800` with no
 * `must-revalidate`, so a browser that already holds one keeps it for a week
 * without ever asking; no redeploy or CDN purge can reach a client that makes no
 * request. The app appends `?v=<version>` to change the cache KEY instead.
 *
 * ABSENT means "never bumped": the app omits the parameter entirely, so a fresh
 * install's URLs stay byte-identical to the ones already cached.
 *
 * This reaches ONLY URLs the app builds AT RUNTIME. An asset referenced from a
 * static page's own HTML or CSS needs a content-hashed filename instead.
 */
export const AssetConfig = z.object({
  version: z.number().int().min(0).optional(),
});
export type AssetConfig = z.infer<typeof AssetConfig>;
