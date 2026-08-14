/**
 * The place list is read from a placement's config, which crosses the wire as
 * `Record<string, unknown>` — so what this reader guarantees is not a detail of
 * the widget, it is the contract the tile and its config modal both page by.
 *
 * The properties pinned here are the ones a future edit could plausibly "tidy
 * away": home first and always, no page that cannot resolve, no duplicate, and a
 * hard cap.
 */
import { describe, expect, it } from 'vitest';
import { MAX_WEATHER_PLACES } from '../../types.js';
import { normalizeWeatherPlaces, weatherPlaceKey, weatherPlaceLabel } from './places.js';

const custom = (label: string) => ({ source: 'custom' as const, location: { label } });

describe('normalizeWeatherPlaces', () => {
	it('an unconfigured tile is home and nothing else', () => {
		// The tile every board shipped before the list existed. Nothing to migrate,
		// no pager, no fetch.
		expect(normalizeWeatherPlaces(undefined)).toEqual([{ source: 'home' }]);
		expect(normalizeWeatherPlaces([])).toEqual([{ source: 'home' }]);
	});

	it('keeps home first even when the stored list does not', () => {
		const out = normalizeWeatherPlaces([custom('Porto'), { source: 'home' }]);
		expect(out[0]).toEqual({ source: 'home' });
		expect(out).toHaveLength(2);
	});

	it('never lets a stored list delete home', () => {
		// A placement configured into showing nowhere the person lives is a tile
		// that can be wrong about the day it sits on.
		expect(normalizeWeatherPlaces([custom('Porto')])[0]).toEqual({ source: 'home' });
	});

	it('keeps a device place, in the slot it was stored in', () => {
		const out = normalizeWeatherPlaces([{ source: 'device' }, custom('Porto')]);
		expect(out).toEqual([{ source: 'home' }, { source: 'device' }, custom('Porto')]);
	});

	it('keeps only one device place — "wherever I am" twice is one page twice', () => {
		const out = normalizeWeatherPlaces([{ source: 'device' }, { source: 'device' }]);
		expect(out).toEqual([{ source: 'home' }, { source: 'device' }]);
	});

	it('drops a custom place with no label, since the label is what is geocoded', () => {
		const out = normalizeWeatherPlaces([
			{ source: 'custom', location: { label: '   ' } },
			{ source: 'custom', location: {} },
			custom('Porto')
		]);
		expect(out).toEqual([{ source: 'home' }, custom('Porto')]);
	});

	it('trims a label and collapses duplicates case-insensitively', () => {
		const out = normalizeWeatherPlaces([custom('  Porto  '), custom('porto'), custom('PORTO')]);
		expect(out).toEqual([{ source: 'home' }, custom('Porto')]);
	});

	it('keeps coordinates when the picker supplied them', () => {
		const picked = {
			source: 'custom' as const,
			location: { label: 'Porto', lat: 41.15, lon: -8.61 }
		};
		expect(normalizeWeatherPlaces([picked])[1]).toEqual(picked);
	});

	it('caps the list, home included', () => {
		const many = Array.from({ length: 12 }, (_, i) => custom(`City ${i}`));
		expect(normalizeWeatherPlaces(many)).toHaveLength(MAX_WEATHER_PLACES);
	});

	it('survives junk without throwing', () => {
		// Hand-edited config, an older shape, a half-written write — none of it may
		// take the tile down.
		expect(normalizeWeatherPlaces('nope')).toEqual([{ source: 'home' }]);
		expect(normalizeWeatherPlaces([null, 7, { source: 'elsewhere' }, {}])).toEqual([
			{ source: 'home' }
		]);
	});
});

describe('weatherPlaceKey', () => {
	it('separates the same place on different dates', () => {
		expect(weatherPlaceKey(custom('Porto'), '2026-08-14')).not.toBe(
			weatherPlaceKey(custom('Porto'), '2026-08-15')
		);
	});

	it('separates two places with the same name but different coordinates', () => {
		// Two "Springfield"s are two readings, and a shared key would show one of
		// them the other's weather.
		const a = {
			source: 'custom' as const,
			location: { label: 'Springfield', lat: 39.8, lon: -89.6 }
		};
		const b = {
			source: 'custom' as const,
			location: { label: 'Springfield', lat: 42.1, lon: -72.6 }
		};
		expect(weatherPlaceKey(a, '2026-08-14')).not.toBe(weatherPlaceKey(b, '2026-08-14'));
	});
});

describe('weatherPlaceKey — the device page', () => {
	it('is one key per date, not one per fix', () => {
		// The page follows you, so keying it by the coordinates it last resolved to
		// would refetch on every metre of drift and never reuse a reading.
		expect(weatherPlaceKey({ source: 'device' }, '2026-08-14')).toBe('device@2026-08-14');
	});
});

describe('weatherPlaceLabel', () => {
	it('resolves home through the caller, never from a stored copy', () => {
		expect(weatherPlaceLabel({ source: 'home' }, 'Mohali, Punjab')).toBe('Mohali, Punjab');
		expect(weatherPlaceLabel({ source: 'home' })).toBe('');
	});

	it('gives a custom place its own name', () => {
		expect(weatherPlaceLabel(custom('Porto'))).toBe('Porto');
	});
});
