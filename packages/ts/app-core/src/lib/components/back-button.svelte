<script lang="ts" module>
	// Whether this SPA session has an in-app page behind the current one. Every
	// mounted BackButton registers afterNavigate, which also fires for the very
	// navigation that mounted it — so any client-side arrival at a back-carrying
	// page flips this before the button can be pressed. A direct load / hard
	// refresh ('enter', from: null) leaves it false, and the button falls back
	// to a forward goto instead of backing out of the app.
	let hasInAppHistory = false;
	// The page we arrived FROM (client-side), so a hierarchical back can pop
	// history when that page already IS the parent (native/browser back agrees,
	// no history growth) and otherwise navigate straight to the parent.
	let prevPath: string | null = null;
</script>

<script lang="ts">
	import { afterNavigate, goto } from '$app/navigation';
	import type { Pathname } from '$app/types';
	import { ChevronLeft } from '@lucide/svelte';
	import { cn } from '@pendi/ui';
	import { resolvePath } from '$lib/resolve.js';

	/**
	 * The shared back affordance. Real back semantics: when the user navigated
	 * here inside the app, this pops history (so Android hardware-back agrees
	 * with it instead of re-entering the screen); only a cold entry with nothing
	 * behind it navigates forward to `fallback`.
	 */
	let {
		fallback = '/',
		label = 'Back',
		text,
		hierarchical = false,
		class: className
	}: {
		/** Where to go when there is no in-app page behind this one. */
		fallback?: Pathname;
		/** Accessible name (and tooltip). Defaults to "Back". */
		label?: string;
		/** Optional visible text beside the chevron (icon-only when omitted). */
		text?: string;
		/**
		 * Deterministic hierarchical back: ALWAYS land on `fallback` (the route's
		 * parent), regardless of how the user got here. Pops history when the
		 * previous page already is the parent — so browser/Android back agrees and
		 * history doesn't grow — and navigates straight there otherwise. Use for
		 * fixed parent/child chrome (a detail page whose back is always its list)
		 * so back can never bounce or get stuck on a sibling.
		 */
		hierarchical?: boolean;
		class?: string;
	} = $props();

	afterNavigate((nav) => {
		if (nav.from && nav.type !== 'enter') {
			hasInAppHistory = true;
			prevPath = nav.from.url.pathname;
		}
	});

	function back() {
		const target = resolvePath(fallback);
		if (hierarchical) {
			// Prefer a real pop when the page behind us already IS the parent
			// (keeps native back in sync, no forward-stack litter); otherwise go
			// straight to the parent so back is deterministic, never a bounce.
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
		// abandoned screen doesn't stay stacked under the fallback — a push here
		// pins it at the bottom of history and every later back returns to it.
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- resolvePath wraps resolve(); the wide route union breaks resolve()'s tuple-union typing past 25 literals
		void goto(target, { replaceState: true });
	}
</script>

<button
	type="button"
	aria-label={label}
	title={label}
	onclick={back}
	class={cn(
		'flex min-h-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground',
		text ? 'gap-0.5 pr-3 pl-1.5 text-sm font-medium' : 'min-w-11',
		className
	)}
>
	<ChevronLeft class="size-5" />
	{#if text}<span>{text}</span>{/if}
</button>
