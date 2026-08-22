<script lang="ts" module>
	// Whether this SPA session has an in-app page behind the current one. Every
	// mounted BackButton registers afterNavigate, which fires for the very
	// navigation that mounted it, so a client-side arrival flips this before the
	// button can be pressed. A direct load or hard refresh ('enter', from: null)
	// leaves it false.
	let hasInAppHistory = false;
	// The page we arrived FROM, so a hierarchical back can pop history when that
	// page already IS the parent.
	let prevPath: string | null = null;
</script>

<script lang="ts">
	import { afterNavigate, goto } from '$app/navigation';
	import type { Pathname } from '$app/types';
	import { ChevronLeft } from '@lucide/svelte';
	import { cn } from '@pendi/ui';
	import { resolvePath } from '$lib/resolve.js';

	/**
	 * The shared back affordance, with real back semantics: it POPS history when
	 * the user navigated here inside the app, so Android hardware-back agrees with
	 * it rather than re-entering the screen. Only a cold entry navigates forward.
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
		/** Accessible name, and the tooltip. */
		label?: string;
		/** Optional visible text beside the chevron (icon-only when omitted). */
		text?: string;
		/**
		 * Deterministic hierarchical back: ALWAYS land on `fallback`, however the
		 * user got here. For fixed parent/child chrome — a detail page whose back is
		 * always its list — so back can never bounce or get stuck on a sibling.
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
			// A real pop when the page behind us already IS the parent keeps native
			// back in sync and leaves no forward-stack litter.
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
