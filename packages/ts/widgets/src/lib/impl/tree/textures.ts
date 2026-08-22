/**
 * How the tree scene NAMES and CACHES its texture files.
 *
 * Beside scene.svelte rather than inside it, because both halves of the
 * cache-epoch bust are COMPOSITIONS — a base, a file name and an epoch only go
 * wrong once they meet — and a `.svelte` file cannot be driven by a test without
 * a WebGL context. Out here the loader is an injected callback, so
 * `textures.test.ts` runs the code the scene runs and asserts the urls really
 * REQUESTED, rather than a helper on an input no call site ever passes it.
 */
import { assetFileUrl } from '../../asset-url.js';

/**
 * Where the app serves bark/foliage textures (same-origin, non-isolated). A
 * DIRECTORY, deliberately unstamped: the epoch belongs on the file url, which is
 * {@link textureUrl}'s job. Exported so the test composes the same string the
 * widget passes rather than a hand-written one that can disagree with it.
 */
export const TREE_TEXTURE_BASE = '/florasynth/textures/';

/** One texture the scene wants: which file, from where, at which epoch. */
export interface TextureRequest {
	/** The directory the textures are served from; trailing slash optional. */
	base: string;
	/** The file inside `base`, e.g. `bark_color2.jpg` (from the FloraSynth preset). */
	file: string;
	/** The asset cache epoch (`ctx.assetVersion`); undefined → the bare url. */
	version?: number;
	/** Colour maps decode as sRGB; normal maps must NOT. Part of the cache key. */
	srgb?: boolean;
}

/** The url a request resolves to — the exact string handed to the loader. */
export function textureUrl(req: TextureRequest): string {
	return assetFileUrl(req.base, req.file, req.version);
}

/** A load-once-per-url store of whatever the caller's loader returns. */
export interface TextureCache<T> {
	/** The texture for `req`, loading it the first time that url is asked for. */
	get(req: TextureRequest): T;
	/** Everything loaded so far — the scene disposes these on unmount. */
	values(): T[];
	clear(): void;
}

/**
 * A texture cache KEYED BY THE RESOLVED URL, which is the whole point.
 *
 * The epoch reaches a widget from an async read in the app shell, so it lands
 * AFTER the scene has mounted and loaded from the unstamped url. Keyed by file
 * name, the cache would answer the post-epoch re-render with the texture fetched
 * before it — the url changes, the material rebuilds, and no request ever goes
 * out. Keyed by the URL, a late epoch is a MISS and the miss is the re-fetch, so
 * the timing needs no load-order workaround.
 *
 * SUPERSEDED ENTRIES STAY until unmount disposes them: a bump re-derives both
 * materials, so one extra copy of every texture in use (two or three files) is
 * retained per bump, per live scene. Evicting on a bump would mean disposing GPU
 * objects the previous frame's material may still reference.
 *
 * @param load called once per (url, srgb) pair — it must issue the actual load
 */
export function createTextureCache<T>(load: (url: string, srgb: boolean) => T): TextureCache<T> {
	const cache = new Map<string, T>();
	return {
		get(req) {
			const url = textureUrl(req);
			const srgb = req.srgb ?? false;
			// The flag is a fixed-length PREFIX, so no file name can spell a key that
			// collides with another url's.
			const key = `${srgb ? 's' : 'l'}:${url}`;
			if (!cache.has(key)) cache.set(key, load(url, srgb));
			return cache.get(key) as T;
		},
		values: () => [...cache.values()],
		clear: () => cache.clear()
	};
}
