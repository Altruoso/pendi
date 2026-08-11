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
 * The cache epoch for MUTABLE static assets — the ones served from a stable URL
 * whose bytes can change under it (the FloraSynth bark/foliage textures being
 * the ones that bit us).
 *
 * nginx stamps images `Cache-Control: public, max-age=604800` with no
 * `must-revalidate`, which is correct for an asset whose URL identifies its
 * content and wrong for one whose URL is just a name. When the bytes behind such
 * a name change, every browser that already has it keeps the old copy for a
 * week and never asks — no redeploy, no CDN purge and no cache-rule change
 * reaches it, because the client does not make a request at all.
 *
 * So the app appends `?v=<version>` to those URLs, and an admin can bump the
 * number to change the cache KEY. It is deliberately a plain integer rather than
 * a timestamp or hash: it has to be readable in a log, comparable at a glance,
 * and typeable by a human in a hurry.
 *
 * Absent means "never bumped" — the app then omits the parameter entirely, so a
 * fresh install's URLs stay clean and byte-identical to the ones nginx and
 * Cloudflare already have cached.
 *
 * This can only reach URLs the APP BUILDS AT RUNTIME. An asset referenced from
 * a static page's own HTML or CSS (the Tree Studio's markup) is not stamped by
 * this and needs a content-hashed filename instead.
 */
export const AssetConfig = z.object({
  version: z.number().int().min(0).optional(),
});
export type AssetConfig = z.infer<typeof AssetConfig>;
