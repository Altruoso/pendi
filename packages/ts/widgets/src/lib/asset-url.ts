/**
 * Stamping a widget's asset URLs with the cache epoch (`ctx.assetVersion`).
 *
 * A helper rather than a template literal per call site because every way of
 * getting it wrong is SILENT: `?v=undefined` is a distinct cache key, a second `?`
 * is a broken query, and an epoch written after a `#` never reaches the wire. A
 * stamp that reads as a bust and is not one is what this module exists to end.
 */

/** The query parameter the epoch rides on. One name, one place. */
export const ASSET_VERSION_PARAM = 'v';

/**
 * Append the cache epoch to a mutable static asset's URL.
 *
 * Only for assets whose URL is a NAME rather than a fingerprint — the bark and
 * foliage textures, whose bytes change under a stable path. Content-hashed bundles
 * (`/_app/immutable/…`) must NOT be stamped: their url already changes with their
 * content, so a query only splits the cache.
 *
 * Takes a FINISHED file url — one nothing will be appended to afterwards. It may
 * carry a query and a fragment; it may NOT be a directory someone is about to
 * concatenate a file name onto ({@link assetFileUrl} is for that).
 *
 * @param url     the asset url, absolute or root-relative
 * @param version the epoch from `ctx.assetVersion`; undefined → url unchanged
 */
export function stampAsset(url: string, version?: number): string {
	if (version === undefined || !Number.isFinite(version)) return url;
	// The fragment is cut first and re-attached last: it never reaches the server
	// and is not part of the cache key, so `…/bark.jpg#hi?v=3` requests exactly what
	// `…/bark.jpg#hi` requests — a bust in the source, a no-op on the wire.
	const hashAt = url.indexOf('#');
	const head = hashAt === -1 ? url : url.slice(0, hashAt);
	const hash = hashAt === -1 ? '' : url.slice(hashAt);
	const sep = head.includes('?') ? '&' : '?';
	return `${head}${sep}${ASSET_VERSION_PARAM}=${version}${hash}`;
}

/**
 * The stamped url of ONE file served under a base directory.
 *
 * Use this — not `stampAsset` — wherever the call site knows a DIRECTORY and the file
 * name is chosen further down. Stamping the directory and concatenating the file
 * afterwards yields `/florasynth/textures/?v=3/bark_color2.jpg`: a `?` ends the path,
 * so that requests the bare directory and production answers 403, for good, since the
 * epoch only ever climbs. It takes both halves to produce that string — one supplies
 * the `?`, the other the `/` — so neither is wrong alone and no unit test of either
 * one catches it. Hence the join happens before the stamp, here, with no component
 * boundary in the middle.
 *
 * @param dir     the directory the assets are served from; trailing slash optional
 * @param file    the file name inside `dir`
 * @param version the epoch from `ctx.assetVersion`; undefined → the bare url
 */
export function assetFileUrl(dir: string, file: string, version?: number): string {
	// Everything from `dir`'s first `?` or `#` is not path, so the file is spliced in
	// AHEAD of it: cut the fragment, then the query, and rebuild in url order — path,
	// file, query, fragment — leaving the epoch to `stampAsset`. Nothing in this
	// package passes a base carrying either today; this is what keeps it that way.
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
