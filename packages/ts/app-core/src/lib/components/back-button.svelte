<script lang="ts">
	import type { Pathname } from '$app/types';
	import { ChevronLeft } from '@lucide/svelte';
	import { cn } from '@pendi/ui';
	import { goBack, trackBackHistory } from '$lib/back-nav.js';

	/** The shared back affordance. Its semantics — and the session history they
	 *  read — are `$lib/back-nav.ts`, which the swipe gesture shares. */
	let {
		fallback = '/',
		label = 'Back',
		text,
		hierarchical = false,
		class: className
	}: {
		/** Where to go when there is no in-app page behind this one. */
		fallback?: Pathname;
		label?: string;
		/** Icon-only when omitted. */
		text?: string;
		/**
		 * Deterministic hierarchical back: ALWAYS land on `fallback`, however the
		 * user got here. For fixed parent/child chrome — a detail page whose back is
		 * always its list — so back can never bounce or get stuck on a sibling.
		 */
		hierarchical?: boolean;
		class?: string;
	} = $props();

	trackBackHistory();
</script>

<button
	type="button"
	aria-label={label}
	title={label}
	onclick={() => goBack(fallback, hierarchical)}
	class={cn(
		'flex min-h-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground',
		text ? 'gap-0.5 pr-3 pl-1.5 text-sm font-medium' : 'min-w-11',
		className
	)}
>
	<ChevronLeft class="size-5" />
	{#if text}<span>{text}</span>{/if}
</button>
