import { afterNavigate, goto } from '$app/navigation';
import type { Pathname } from '$app/types';
import { resolvePath } from './resolve.js';

// Whether this SPA session has an in-app page behind the current one. A caller
// registers afterNavigate, which fires for the very navigation that mounted it,
// so a client-side arrival flips this before anything can be pressed or swiped.
// A direct load or hard refresh ('enter', from: null) leaves it false.
let hasInAppHistory = false;
// The page we arrived FROM, so a hierarchical back can pop history when that
// page already IS the parent.
let prevPath: string | null = null;

/**
 * Register this session's history tracking. Must run during component
 * initialization — it calls `afterNavigate`. Registering it more than once on a
 * page is inert: every caller writes the same two values from the same event.
 */
export function trackBackHistory(): void {
	afterNavigate((nav) => {
		if (nav.from && nav.type !== 'enter') {
			hasInAppHistory = true;
			prevPath = nav.from.url.pathname;
		}
	});
}

/**
 * Back with real back semantics: it POPS history when the user navigated here
 * inside the app, so Android hardware-back agrees with it rather than
 * re-entering the screen. Only a cold entry navigates forward.
 *
 * `hierarchical` ALWAYS lands on `fallback`, however the user got here — for
 * fixed parent/child chrome, so back can never bounce or get stuck on a sibling.
 */
export function goBack(fallback: Pathname, hierarchical = false): void {
	const target = resolvePath(fallback);
	if (hierarchical) {
		// A pop when the page behind us already IS the parent keeps native back in
		// sync and leaves no forward-stack litter.
		if (hasInAppHistory && prevPath === target) history.back();
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- resolvePath wraps resolve(); the wide route union breaks resolve()'s tuple-union typing past 25 literals
		else void goto(target);
		return;
	}
	if (hasInAppHistory) {
		history.back();
		return;
	}
	// Cold entry (deep link / hard refresh): REPLACE instead of push, so the
	// abandoned screen doesn't stay stacked under the fallback — a push here pins
	// it at the bottom of history and every later back returns to it.
	// eslint-disable-next-line svelte/no-navigation-without-resolve -- resolvePath wraps resolve(); the wide route union breaks resolve()'s tuple-union typing past 25 literals
	void goto(target, { replaceState: true });
}
