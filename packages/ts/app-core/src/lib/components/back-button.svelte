<script lang="ts" module>
	// Whether this SPA session has an in-app page behind the current one. Every
	// mounted BackButton registers afterNavigate, which also fires for the very
	// navigation that mounted it — so any client-side arrival at a back-carrying
	// page flips this before the button can be pressed. A direct load / hard
	// refresh ('enter', from: null) leaves it false, and the button falls back
	// to a forward goto instead of backing out of the app.
	let hasInAppHistory = false;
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
		class: className
	}: {
		/** Where to go when there is no in-app page behind this one. */
		fallback?: Pathname;
		/** Accessible name (and tooltip). Defaults to "Back". */
		label?: string;
		/** Optional visible text beside the chevron (icon-only when omitted). */
		text?: string;
		class?: string;
	} = $props();

	afterNavigate((nav) => {
		if (nav.from && nav.type !== 'enter') hasInAppHistory = true;
	});

	function back() {
		if (hasInAppHistory) {
			history.back();
			return;
		}
		// Cold entry (deep link / hard refresh): REPLACE instead of push, so the
		// abandoned screen doesn't stay stacked under the fallback — a push here
		// pins it at the bottom of history and every later back returns to it.
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- resolvePath wraps resolve(); the wide route union breaks resolve()'s tuple-union typing past 25 literals
		void goto(resolvePath(fallback), { replaceState: true });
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
