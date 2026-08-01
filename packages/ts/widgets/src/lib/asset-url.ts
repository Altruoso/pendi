/**
 * Stamping a widget's asset URLs with the cache epoch.
 *
 * Why this exists rather than a template literal at each call site: the rule has
 * two edge cases and both are silent when got wrong. An undefined epoch must
 * produce the BARE url (not `?v=undefined`, which is a distinct cache key that
 * would bust every asset on a deployment that never needed busting), and a url
 * that already carries a query must gain `&` rather than a second `?`.
 */

/** The query parameter the epoch rides on. One name, one place. */
export const ASSET_VERSION_PARAM = 'v';

/**
 * Append the cache epoch to a mutable static asset's URL.
 *
 * Only for assets whose URL is a NAME rather than a fingerprint — the bark and
 * foliage textures, whose bytes can change under a stable path. Content-hashed
 * bundles (`/_app/immutable/…`) must NOT be stamped: their url already changes
 * with their content, and adding a query only splits the cache.
 *
 * @param url     the asset url, absolute or root-relative
 * @param version the epoch from `ctx.assetVersion`; undefined → url unchanged
 */
export function stampAsset(url: string, version?: number): string {
	if (version === undefined || !Number.isFinite(version)) return url;
	const sep = url.includes('?') ? '&' : '?';
	return `${url}${sep}${ASSET_VERSION_PARAM}=${version}`;
}
