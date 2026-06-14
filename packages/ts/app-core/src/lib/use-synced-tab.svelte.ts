// Two-way sync a Tabs value with a URL query param (ported from hazyquill).
//
// Reloads + deep links + browser back/forward all preserve the active tab. The
// default tab clears the param so the canonical URL stays clean (e.g. /reader
// rather than /reader?tab=articles).
//
// Usage:
//
//     const VALID = ['articles', 'watchlist'] as const;
//     const tab = useSyncedTab(VALID, 'articles');
//     // ...
//     <Tabs.Root bind:value={tab.value}>
//
// Returns a getter/setter object so bind:value works directly.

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

	// URL → value (back/forward, deep link, external nav).
	// CRITICAL: untrack the value read + write so this effect only fires on URL
	// change. Without untrack, a user click writes value, the effect re-fires,
	// reads the still-stale URL, sees mismatch, and reverts the click.
	$effect(() => {
		const fromUrl = readFromUrl();
		untrack(() => {
			if (fromUrl !== value) value = fromUrl;
		});
	});

	// value → URL (Tabs.Trigger click). Query-only update on the current route.
	// Untrack the page.url reads so this effect fires only on value change;
	// otherwise the URL→value effect updating value would re-trigger this one
	// for no reason.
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
				// `page.url.pathname` is already a base-resolved pathname; appending
				// the query keeps it resolved, so this is a `ResolvedPathname` and
				// must NOT pass through `resolve()` (that would re-prefix the base).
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
