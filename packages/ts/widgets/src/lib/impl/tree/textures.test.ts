// The tree's textures, asserted on THE URLS THAT ARE REQUESTED.
//
// `asset-url.test.ts` alone could not have caught what shipped, and it is worth
// being precise about why: it exercised `stampAsset` against a FILE url, the
// helper was correct, every test was green — and the only real call site passed
// a DIRECTORY and then let the scene append the file name after the query,
// requesting `/florasynth/textures/?v=3/bark_color2.jpg`, which production
// answers 403. Correct helper, broken feature, silent suite. The composition is
// what has to be covered, so these tests hold the same cache the scene holds,
// with a loader that records instead of fetching, and read back the list of urls
// it asked for.
//
// The second bug lived in the same seam. `ctx.assetVersion` is filled by an
// async read in the app shell, so it arrives AFTER a mounted scene has already
// loaded its textures unstamped. Keyed by file name, the post-epoch re-render
// hit the cache and no request ever went out — the bust was invisible even with
// the url spelled correctly. So "a late epoch issues a real load" is a test, not
// a claim.
import { describe, expect, it } from 'vitest';
import { createTextureCache, textureUrl, TREE_TEXTURE_BASE } from './textures.js';

/** Real FloraSynth preset file names (see PRESETS in @pendi/florasynth). */
const BARK = 'bark_color2.jpg';
const BARK_NORMAL = 'bark_normal3.jpg';
const FOLIAGE = 'oak_foliage_color.png';

/** A cache wired to a loader that records every url instead of fetching it. */
function recordingCache() {
	const requested: string[] = [];
	const cache = createTextureCache((url) => {
		requested.push(url);
		return { url };
	});
	return { cache, requested };
}

describe('tree texture urls', () => {
	it('requests the file, with the epoch on the end of it', () => {
		const { cache, requested } = recordingCache();
		// Exactly what the scene does for a preset with a normal map, at the epoch
		// the admin bumped to.
		cache.get({ base: TREE_TEXTURE_BASE, file: BARK, version: 3, srgb: true });
		cache.get({ base: TREE_TEXTURE_BASE, file: BARK_NORMAL, version: 3 });
		cache.get({ base: TREE_TEXTURE_BASE, file: FOLIAGE, version: 3, srgb: true });
		expect(requested).toEqual([
			'/florasynth/textures/bark_color2.jpg?v=3',
			'/florasynth/textures/bark_normal3.jpg?v=3',
			'/florasynth/textures/oak_foliage_color.png?v=3'
		]);
		// The same three urls read the way a SERVER reads them, because a literal
		// comparison is only as good as the literal: the file has to be on the PATH
		// and the epoch in the QUERY. The shipped url passes neither — parse
		// `/florasynth/textures/?v=3/bark_color2.jpg` and its pathname is the bare
		// directory, with the file name sitting inside a query parameter's value.
		for (const [i, file] of [BARK, BARK_NORMAL, FOLIAGE].entries()) {
			const parsed = new URL(requested[i], 'https://pendi.io');
			expect(parsed.pathname).toBe(TREE_TEXTURE_BASE + file);
			expect(parsed.searchParams.get('v')).toBe('3');
		}
	});

	it('serves the bare urls until an admin has ever bumped the epoch', () => {
		const { cache, requested } = recordingCache();
		cache.get({ base: TREE_TEXTURE_BASE, file: BARK, srgb: true });
		// Not `?v=undefined`: that is a cache key nobody is holding, i.e. a bust on
		// a deployment that never asked for one.
		expect(requested).toEqual(['/florasynth/textures/bark_color2.jpg']);
	});

	it('loads a file once, however many materials ask for it', () => {
		const { cache, requested } = recordingCache();
		const first = cache.get({ base: TREE_TEXTURE_BASE, file: BARK, version: 3, srgb: true });
		const again = cache.get({ base: TREE_TEXTURE_BASE, file: BARK, version: 3, srgb: true });
		expect(again).toBe(first);
		expect(requested).toHaveLength(1);
	});

	it('keeps the colour and the linear decode of one file apart', () => {
		// Same url, two textures: a normal map decoded as sRGB is a wrongly lit
		// tree, so the flag has to be part of the key.
		const { cache, requested } = recordingCache();
		const colour = cache.get({ base: TREE_TEXTURE_BASE, file: BARK, srgb: true });
		const linear = cache.get({ base: TREE_TEXTURE_BASE, file: BARK, srgb: false });
		expect(linear).not.toBe(colour);
		expect(requested).toEqual([
			'/florasynth/textures/bark_color2.jpg',
			'/florasynth/textures/bark_color2.jpg'
		]);
	});

	it('re-fetches when the epoch lands after the textures are already loaded', () => {
		// The real sequence: the scene mounts and loads unstamped, the app shell's
		// async read returns 3, the material rebuilds. A file-name key answered that
		// rebuild from cache and the bust never happened.
		const { cache, requested } = recordingCache();
		const before = cache.get({ base: TREE_TEXTURE_BASE, file: BARK, srgb: true });
		const after = cache.get({ base: TREE_TEXTURE_BASE, file: BARK, version: 3, srgb: true });
		expect(after).not.toBe(before);
		expect(requested).toEqual([
			'/florasynth/textures/bark_color2.jpg',
			'/florasynth/textures/bark_color2.jpg?v=3'
		]);
		// Both are still held, because the scene disposes what it loaded on unmount
		// and a texture dropped from the cache would never be disposed at all.
		expect(cache.values()).toHaveLength(2);
	});

	it('re-fetches on every subsequent bump, not just the first', () => {
		const { cache, requested } = recordingCache();
		for (const version of [undefined, 1, 2, 3]) {
			cache.get({ base: TREE_TEXTURE_BASE, file: FOLIAGE, version, srgb: true });
		}
		expect(new Set(requested).size).toBe(4);
	});

	it('drops what it holds when the scene clears it', () => {
		const { cache, requested } = recordingCache();
		cache.get({ base: TREE_TEXTURE_BASE, file: BARK, srgb: true });
		cache.clear();
		expect(cache.values()).toEqual([]);
		cache.get({ base: TREE_TEXTURE_BASE, file: BARK, srgb: true });
		expect(requested).toHaveLength(2);
	});

	it('resolves the same url the cache asks for', () => {
		// `textureUrl` is the one the scene's comments talk about; if it ever
		// disagreed with what `get` requests, every assertion above would be about
		// nothing.
		const { cache, requested } = recordingCache();
		const req = { base: TREE_TEXTURE_BASE, file: FOLIAGE, version: 12, srgb: true };
		cache.get(req);
		expect(requested).toEqual([textureUrl(req)]);
	});
});
