/**
 * Stamping a widget's asset URLs with the cache epoch.
 *
 * Why this exists rather than a template literal at each call site: the rule has
 * three edge cases and every one of them is silent when got wrong. An undefined
 * epoch must produce the BARE url (not `?v=undefined`, which is a distinct cache
 * key that would bust every asset on a deployment that never needed busting); a
 * url that already carries a query must gain `&` rather than a second `?`; and a
 * url carrying a fragment must be stamped BEFORE it, because a fragment never
 * leaves the browser, so an epoch written after one changes nothing the server or
 * the cache ever sees. A stamp that reads as a bust and is not one is the failure
 * this module exists to end, in whichever spelling it arrives.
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
 * Takes a FINISHED file url — one nothing will be appended to afterwards. It may
 * carry a query and a fragment; it may not be a directory someone else is about
 * to concatenate a file name onto (that is {@link assetFileUrl}'s job, and the
 * reason it exists).
 *
 * @param url     the asset url, absolute or root-relative
 * @param version the epoch from `ctx.assetVersion`; undefined → url unchanged
 */
export function stampAsset(url: string, version?: number): string {
	if (version === undefined || !Number.isFinite(version)) return url;
	// The fragment is cut off first and re-attached last. It is not sent to the
	// server and is not part of the browser's cache key, so `…/bark.jpg#hi?v=3`
	// requests byte-for-byte what `…/bark.jpg#hi` requests: the stamp would look
	// like a bust in the source and be a no-op on the wire.
	const hashAt = url.indexOf('#');
	const head = hashAt === -1 ? url : url.slice(0, hashAt);
	const hash = hashAt === -1 ? '' : url.slice(hashAt);
	const sep = head.includes('?') ? '&' : '?';
	return `${head}${sep}${ASSET_VERSION_PARAM}=${version}${hash}`;
}

/**
 * The stamped url of ONE file served under a base directory.
 *
 * Use this — not `stampAsset` — wherever the call site knows a DIRECTORY and the
 * file name is chosen further down. Stamping the directory and letting someone
 * else concatenate the file onto it is not a smaller version of this function, it
 * is a broken one. That is what the tree widget shipped: the widget stamped the
 * directory and the scene appended the file to it, normalising the seam on the way
 * (`stampAsset(dir, 3).replace(/\/?$/, '/') + file`), which requests
 * `/florasynth/textures/?v=3/bark_color2.jpg` — a `?` ends the path, so this asks
 * for the bare directory, and production answers 403. One bump turned every texture
 * into an error page, permanently, since the epoch only ever climbs.
 *
 * Note it takes BOTH halves to produce that string: the stamp supplies the `?` and
 * the scene's normalisation supplies the `/`. Neither component was wrong on its
 * own, which is exactly why no unit test of either one caught it. The query has to
 * go on the end of the whole url, so the join must happen before the stamp, in one
 * place, with no component boundary in the middle.
 *
 * @param dir     the directory the assets are served from; trailing slash optional
 * @param file    the file name inside `dir`
 * @param version the epoch from `ctx.assetVersion`; undefined → the bare url
 */
export function assetFileUrl(dir: string, file: string, version?: number): string {
	// `dir` is a directory, so everything from its first `?` or `#` is not path and
	// the file has to be spliced in AHEAD of it. Cut the fragment off, then the
	// query, and rebuild in url order — path, file, query, fragment — leaving the
	// epoch to `stampAsset`, which knows to write it into the query and before the
	// fragment. Nothing in this package passes a base carrying either today; this
	// is what keeps it from mattering the day something does.
	const hashAt = dir.indexOf('#');
	const hash = hashAt === -1 ? '' : dir.slice(hashAt);
	const head = hashAt === -1 ? dir : dir.slice(0, hashAt);
	const queryAt = head.indexOf('?');
	const path = queryAt === -1 ? head : head.slice(0, queryAt);
	const query = queryAt === -1 ? '' : head.slice(queryAt);
	// Exactly one slash at the seam: a doubled one is a different path to the CDN
	// (and a second cache entry) for the same bytes.
	const url = `${path.replace(/\/?$/, '/')}${file.replace(/^\/+/, '')}${query}${hash}`;
	return stampAsset(url, version);
}
