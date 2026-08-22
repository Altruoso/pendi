// Two-way sync a Tabs value with a URL query param. The DEFAULT tab clears the
// param, so the canonical URL stays clean (`/reader`, not `/reader?tab=articles`).
// Returns a getter/setter object, so `bind:value` works directly.

import { untrack } from 'svelte';
import { page } from '$app/state';
import { goto } from '$app/navigation';
import type { ResolvedPathname } from '$app/types';

export function useSyncedTab<T extends string>(
	valid: readonly T[],
	fallback: T,
	paramName: string = 'tab'
) {
	function readFromUrl(): T {
		const raw = page.url.searchParams.get(paramName);
		return (valid as readonly string[]).includes(raw ?? '') ? (raw as T) : fallback;
	}

	let value = $state<T>(readFromUrl());

	// URL → value. The untrack is what keeps this firing on URL change alone:
	// without it a click writes `value`, this re-fires, reads the still-stale URL,
	// and reverts the click.
	$effect(() => {
		const fromUrl = readFromUrl();
		untrack(() => {
			if (fromUrl !== value) value = fromUrl;
		});
	});

	// value → URL, untracked for the mirror reason: the effect above updating
	// `value` would otherwise re-trigger this one.
	$effect(() => {
		const v = value;
		untrack(() => {
			const pairs: string[] = [];
			for (const [k, ve] of page.url.searchParams.entries()) {
				if (k !== paramName) pairs.push(`${encodeURIComponent(k)}=${encodeURIComponent(ve)}`);
			}
			if (v !== fallback) {
				pairs.push(`${encodeURIComponent(paramName)}=${encodeURIComponent(v)}`);
			}
			const newSearch = pairs.join('&');
			const currentSearch = page.url.search.replace(/^\?/, '');
			if (newSearch !== currentSearch) {
				// `page.url.pathname` is already base-resolved, so this must NOT pass
				// through `resolve()` — that would re-prefix the base.
				const target =
					`${page.url.pathname}${newSearch ? `?${newSearch}` : ''}` as ResolvedPathname;
				void goto(target, { replaceState: true, keepFocus: true, noScroll: true });
			}
		});
	});

	return {
		get value() {
			return value;
		},
		set value(v: T) {
			value = v;
		}
	};
}
