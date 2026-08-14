// The Weather tile's place list, read out of a placement's config.
//
// Shared by the widget and its config UI on purpose: the tile pages through
// exactly the list the modal edits, and a second copy of this logic is how a
// place you can add becomes a page that never appears.

import { MAX_WEATHER_PLACES, type WeatherPlaceRef } from '../../types.js';

/**
 * The stored list, made safe to render.
 *
 * Config crosses the wire as `Record<string, unknown>`, so this takes anything
 * and returns a list the tile can page through:
 *
 *  - **home is always first, and always there.** It is the reading the day plan
 *    was built from, and the one page that needs no network. A list that could
 *    omit it would let a placement be configured into never showing the weather
 *    for the day it sits on.
 *  - **at most one `device`.** Two copies of "wherever I am" is the same page
 *    twice. Whether the platform can ANSWER one is not this file's question —
 *    the tile drops it when it has no way to locate, because that depends on the
 *    build and this depends only on the config.
 *  - **a custom place needs a label**, because the label is what is geocoded,
 *    what the reading is stamped with, and what the page is called.
 *  - **duplicates collapse**, since two identical pages are one wasted request
 *    and one confusing swipe.
 */
export function normalizeWeatherPlaces(raw: unknown): WeatherPlaceRef[] {
	const list = Array.isArray(raw) ? raw : [];
	const out: WeatherPlaceRef[] = [{ source: 'home' }];
	const seen = new Set<string>();
	for (const item of list) {
		const p = item as WeatherPlaceRef;
		if (p?.source === 'device') {
			if (seen.has('device')) continue;
			seen.add('device');
			out.push({ source: 'device' });
		} else if (p?.source === 'custom') {
			const label = p.location?.label?.trim();
			if (!label) continue;
			const key = label.toLowerCase();
			if (seen.has(key)) continue;
			seen.add(key);
			out.push({ source: 'custom', location: { ...p.location, label } });
		} else {
			continue;
		}
		if (out.length >= MAX_WEATHER_PLACES) break;
	}
	return out;
}

/** What a place is called on its page and in the list. `home` is deliberately
 *  NOT resolved here — it is a pointer at the profile, so the caller passes what
 *  the profile says right now rather than this file guessing. */
export function weatherPlaceLabel(p: WeatherPlaceRef, homeLabel?: string): string {
	if (p.source === 'home') return homeLabel ?? '';
	if (p.source === 'device') return 'Current location';
	return p.location.label;
}

/** A stable identity for a place + date, for both keying a cache and keeping an
 *  `{#each}` from re-mounting a page on every keystroke in the config. */
export function weatherPlaceKey(p: WeatherPlaceRef, date = ''): string {
	if (p.source !== 'custom') return `${p.source}@${date}`;
	const { label, lat, lon } = p.location;
	return `${label.toLowerCase()}|${lat ?? ''},${lon ?? ''}@${date}`;
}
