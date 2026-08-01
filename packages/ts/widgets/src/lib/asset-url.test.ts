import { describe, it, expect } from 'vitest';
import { stampAsset } from './asset-url.js';

const TEX = '/florasynth/textures/oak_foliage_color.png';

describe('stampAsset', () => {
	it('leaves the url alone when no epoch has ever been set', () => {
		// The load-bearing case: a deployment that never needed a bust must serve
		// the EXACT urls nginx and the CDN already hold. `?v=undefined` would be a
		// new cache key for every asset, i.e. a bust nobody asked for.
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

	it('gives a different key for every epoch — the whole point', () => {
		const keys = new Set([1, 2, 3, 4].map((v) => stampAsset(TEX, v)));
		expect(keys.size).toBe(4);
	});
});
