import { describe, it, expect } from 'vitest';
import { assetFileUrl, stampAsset } from './asset-url.js';

const TEX = '/florasynth/textures/oak_foliage_color.png';
const DIR = '/florasynth/textures/';
const FILE = 'oak_foliage_color.png';
/** Any origin — these urls are root-relative, and `URL` needs a base to parse. */
const ORIGIN = 'https://pendi.io';

describe('stampAsset', () => {
	it('leaves the url alone when no epoch has ever been set', () => {
		// A deployment that never needed a bust must serve the EXACT urls nginx and
		// the CDN already hold: `?v=undefined` is a new cache key for every asset.
		expect(stampAsset(TEX, undefined)).toBe(TEX);
	});

	it('stamps the epoch when there is one', () => {
		expect(stampAsset(TEX, 3)).toBe(`${TEX}?v=3`);
	});

	it('stamps epoch 0, which is a real epoch and not "unset"', () => {
		expect(stampAsset(TEX, 0)).toBe(`${TEX}?v=0`);
	});

	it('joins with & when the url already has a query', () => {
		expect(stampAsset(`${TEX}?w=512`, 2)).toBe(`${TEX}?w=512&v=2`);
	});

	it('ignores a non-finite version rather than emitting NaN', () => {
		expect(stampAsset(TEX, Number.NaN)).toBe(TEX);
	});

	it('stamps ahead of a fragment, so the bust reaches the wire', () => {
		// A fragment never leaves the browser, so `…png#frag?v=3` requests exactly what
		// `…png#frag` requests: the stamp has to be the last thing in the QUERY, not
		// the last thing in the string.
		const url = stampAsset(`${TEX}#frag`, 3);
		expect(url).toBe(`${TEX}?v=3#frag`);
		const parsed = new URL(url, ORIGIN);
		expect(parsed.pathname).toBe(TEX);
		expect(parsed.searchParams.get('v')).toBe('3');
		expect(parsed.hash).toBe('#frag');
		// The assertion that matters: strip what the browser strips, and the stamped
		// url still has to differ from the unstamped one.
		const requested = (u: string) => u.split('#')[0];
		expect(requested(url)).not.toBe(requested(`${TEX}#frag`));
	});

	it('keeps query and fragment in url order when the url has both', () => {
		expect(stampAsset(`${TEX}?w=512#frag`, 2)).toBe(`${TEX}?w=512&v=2#frag`);
	});

	it('gives a different key for every epoch — the whole point', () => {
		const keys = new Set([1, 2, 3, 4].map((v) => stampAsset(TEX, v)));
		expect(keys.size).toBe(4);
	});

	it('is a FILE-url helper: a stamped DIRECTORY cannot be concatenated onto', () => {
		// Every assertion above passes on a directory too — `stampAsset` is correct in
		// isolation — but a call site holding a directory and a filename puts the
		// epoch's `?` between them, which ENDS THE PATH. The request goes out for the
		// bare directory and production answers 403.
		const shipped = stampAsset(DIR, 3).replace(/\/?$/, '/') + FILE;
		expect(shipped).toBe('/florasynth/textures/?v=3/oak_foliage_color.png');
		expect(new URL(shipped, ORIGIN).pathname).toBe(DIR);
		// Which is what `assetFileUrl` is for.
		expect(new URL(assetFileUrl(DIR, FILE, 3), ORIGIN).pathname).toBe(TEX);
	});
});

describe('assetFileUrl', () => {
	it('puts the epoch on the FILE, not on the directory', () => {
		const url = assetFileUrl(DIR, FILE, 3);
		expect(url).toBe(`${TEX}?v=3`);
		const parsed = new URL(url, ORIGIN);
		// Both halves stated separately, because they are what disagreed: the file
		// must be on the path, and the epoch in the query.
		expect(parsed.pathname).toBe(TEX);
		expect(parsed.searchParams.get('v')).toBe('3');
	});

	it('leaves the url bare until an epoch exists', () => {
		expect(assetFileUrl(DIR, FILE)).toBe(TEX);
		expect(assetFileUrl(DIR, FILE, undefined)).toBe(TEX);
	});

	it('joins with exactly one slash, however the two sides are written', () => {
		// A doubled slash is a different path to a CDN — same bytes, second cache
		// entry — and a missing one is a different file entirely.
		for (const dir of [DIR, '/florasynth/textures']) {
			for (const file of [FILE, `/${FILE}`]) {
				expect(assetFileUrl(dir, file, 7)).toBe(`${TEX}?v=7`);
			}
		}
	});

	it('keeps the file on the path even when the base already carries a query', () => {
		// Whatever the base carries, the file goes on the PATH and the epoch last.
		const url = assetFileUrl(`${DIR}?w=512`, FILE, 3);
		const parsed = new URL(url, ORIGIN);
		expect(parsed.pathname).toBe(TEX);
		expect(parsed.searchParams.get('w')).toBe('512');
		expect(parsed.searchParams.get('v')).toBe('3');
	});

	it('keeps the epoch in the query when the base carries a fragment', () => {
		// `assetFileUrl` cuts `?` and `#` separately, not as `[?#]`, because it has two
		// different jobs: splice the file ahead of the query, and leave the fragment
		// at the end where `stampAsset` writes the epoch in front of it.
		const url = assetFileUrl(`${DIR}#frag`, FILE, 3);
		expect(url).toBe(`${TEX}?v=3#frag`);
		const parsed = new URL(url, ORIGIN);
		expect(parsed.pathname).toBe(TEX);
		expect(parsed.searchParams.get('v')).toBe('3');
		expect(parsed.hash).toBe('#frag');
		// What the browser requests and keys on is the url with the fragment
		// stripped, and THAT has to differ from the unstamped one — `#frag?v=3`
		// passes every check above.
		const requested = (u: string) => u.split('#')[0];
		expect(requested(url)).not.toBe(requested(assetFileUrl(`${DIR}#frag`, FILE)));
	});

	it('reassembles a base with both a query and a fragment in url order', () => {
		const url = assetFileUrl(`${DIR}?w=512#frag`, FILE, 3);
		expect(url).toBe(`${TEX}?w=512&v=3#frag`);
		const parsed = new URL(url, ORIGIN);
		expect(parsed.pathname).toBe(TEX);
		expect(parsed.searchParams.get('w')).toBe('512');
		expect(parsed.searchParams.get('v')).toBe('3');
		expect(parsed.hash).toBe('#frag');
	});

	it('gives every epoch its own url, and no epoch the unstamped one', () => {
		// The bust IS this injectivity: one url per epoch, none of them colliding
		// with the url the browser is already holding.
		const urls = [undefined, 0, 1, 2, 3].map((v) => assetFileUrl(DIR, FILE, v));
		expect(new Set(urls).size).toBe(urls.length);
	});
});
