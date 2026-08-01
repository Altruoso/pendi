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

/**
 * The stamped url of ONE file served under a base directory.
 *
 * Use this — not `stampAsset` — wherever the call site knows a DIRECTORY and the
 * file name is chosen further down. Stamping the directory and letting someone
 * else concatenate the file onto it is not a smaller version of this function,
 * it is a broken one: `stampAsset('/florasynth/textures/', 3) + 'bark_color2.jpg'`
 * is `/florasynth/textures/?v=3/bark_color2.jpg`, whose `?` ends the path, so the
 * request is for the bare directory. Production answers that with a 403, i.e.
 * every tree texture becomes an error page the moment an admin bumps the epoch —
 * and since the epoch only ever climbs, there is no un-bump. The query has to go
 * on the end of the whole url, so the join must happen before the stamp, in one
 * place, with no component boundary in the middle.
 *
 * @param dir     the directory the assets are served from; trailing slash optional
 * @param file    the file name inside `dir`
 * @param version the epoch from `ctx.assetVersion`; undefined → the bare url
 */
export function assetFileUrl(dir: string, file: string, version?: number): string {
	// `dir` is a directory, so everything from its first `?` or `#` is not path and
	// the file has to be spliced in AHEAD of it. Query and fragment are cut apart
	// rather than together, and reassembled in url order — path, file, query, stamp,
	// THEN fragment — because a fragment is never sent to the server. An epoch
	// appended after one would leave the requested url, and the cache key, identical
	// to the unstamped one: a stamp that reads as a bust and is not one, which is
	// the failure this helper exists to end rather than respell. Nothing in this
	// package passes a base with either today; this is what keeps it from mattering
	// the day something does.
	const hashAt = dir.indexOf('#');
	const hash = hashAt === -1 ? '' : dir.slice(hashAt);
	const head = hashAt === -1 ? dir : dir.slice(0, hashAt);
	const queryAt = head.indexOf('?');
	const path = queryAt === -1 ? head : head.slice(0, queryAt);
	const query = queryAt === -1 ? '' : head.slice(queryAt);
	// Exactly one slash at the seam: a doubled one is a different path to the CDN
	// (and a second cache entry) for the same bytes.
	const url = `${path.replace(/\/?$/, '/')}${file.replace(/^\/+/, '')}${query}`;
	return `${stampAsset(url, version)}${hash}`;
}
