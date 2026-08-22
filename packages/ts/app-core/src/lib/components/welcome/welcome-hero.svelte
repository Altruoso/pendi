<script lang="ts">
	// The signed-out front door both shells share. The DEMO is the adjusting
	// entity: measure what the words and the CTA take, hand it the rest as a
	// height budget, and it shrinks to fit, so a normal screen never scrolls. It
	// floors at its phone baseline, and when even that overflows the page scrolls
	// and the hint below says so.
	import { onMount, type Snippet } from 'svelte';
	import { ChevronDown } from '@lucide/svelte';
	import { cn } from '@pendi/ui';
	import ProductDemo from './product-demo.svelte';

	let {
		footer,
		class: className
	}: {
		/** Each shell brings its own. */
		footer: Snippet;
		/** For the page container — the native shell passes safe-area paddings. */
		class?: string;
	} = $props();

	// The headline belongs to the scene on screen, so the demo drives it.
	let title = $state('Become the best you.');

	let mainEl = $state<HTMLElement | null>(null);
	let headerEl = $state<HTMLElement | null>(null);
	let footerEl = $state<HTMLElement | null>(null);
	let heightBudget = $state<number | null>(null);
	let overflowing = $state(false);
	let nearBottom = $state(false);
	let heroInView = $state(true);
	const STACK_GAPS = 64; // the two mt-8 blocks around the demo

	function onScroll() {
		const doc = document.documentElement;
		nearBottom = window.scrollY >= doc.scrollHeight - window.innerHeight - 24;
		// The hint is `fixed`, so it must not float over whatever a host stacks
		// above this (the front door puts a full-viewport splash there).
		heroInView = (mainEl?.getBoundingClientRect().top ?? 0) < window.innerHeight * 0.5;
	}
	function remeasure() {
		// Read as LAID OUT, so a host that swaps them for safe-area-aware values
		// stays budget-correct.
		const pad = mainEl
			? parseFloat(getComputedStyle(mainEl).paddingTop) +
				parseFloat(getComputedStyle(mainEl).paddingBottom)
			: 0;
		const used = (headerEl?.offsetHeight ?? 0) + (footerEl?.offsetHeight ?? 0) + pad + STACK_GAPS;
		heightBudget = Math.max(0, window.innerHeight - used);
		// Judged AFTER the new budget has laid out, and against this element's own
		// height rather than the document's: a host that stacks anything above it
		// would otherwise make the hint claim a short screen on every screen.
		requestAnimationFrame(() => {
			overflowing = (mainEl?.scrollHeight ?? 0) > window.innerHeight + 4;
			onScroll();
		});
	}
	onMount(() => {
		remeasure();
		window.addEventListener('resize', remeasure);
		window.addEventListener('scroll', onScroll, { passive: true });
		return () => {
			window.removeEventListener('resize', remeasure);
			window.removeEventListener('scroll', onScroll);
		};
	});
	function scrollDown() {
		window.scrollTo({
			top: document.documentElement.scrollHeight,
			behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
		});
	}
</script>

<main
	bind:this={mainEl}
	class={cn(
		'mx-auto flex min-h-svh max-w-2xl flex-col items-center px-5 py-10 text-center',
		className
	)}
>
	<div bind:this={headerEl}>
		<!-- Two lines reserved: a rotating title that reflows the page every cycle
		     is continuous layout shift on the front door. -->
		<div class="flex min-h-24 items-center justify-center sm:min-h-32">
			{#key title}
				<h1 class="demo-pop font-display text-4xl font-semibold tracking-tight sm:text-5xl">
					{title}
				</h1>
			{/key}
		</div>
		<p class="mt-3 text-muted-foreground">The complete independent well being toolkit, Pendi.</p>
	</div>

	<div class="mt-8">
		<ProductDemo bind:title {heightBudget} />
	</div>

	<div bind:this={footerEl} class="mt-8 flex w-full max-w-xs flex-col items-center gap-3">
		{@render footer()}
	</div>
</main>

{#if overflowing && !nearBottom && heroInView}
	<!-- Only once the demo has already shrunk to its floor and the screen is
	     still too short. -->
	<div
		class="pointer-events-none fixed inset-x-0 z-40 flex justify-center"
		style="bottom: calc(0.75rem + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))"
	>
		<button
			type="button"
			class="pointer-events-auto flex items-center gap-1 rounded-full border bg-background/80 px-3 py-1.5 text-xs text-muted-foreground shadow-sm backdrop-blur transition-colors hover:text-foreground"
			onclick={scrollDown}
		>
			More below
			<ChevronDown class="size-3.5 motion-safe:animate-bounce" aria-hidden="true" />
		</button>
	</div>
{/if}
