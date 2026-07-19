<script lang="ts">
	// The front door for a signed-out visitor: the product demo first, words
	// second. "Get started" walks into the build-first onboarding (the account
	// ask stays at ITS end); returning people take the login link. A signed-in
	// arrival has no business here — send them home to the real thing.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Button } from '@pendi/ui/button';
	import { ArrowRight, ChevronDown } from '@lucide/svelte';
	import { auth } from '@pendi/app-core';
	import ProductDemo from '@pendi/app-core/components/welcome/product-demo';

	onMount(async () => {
		await auth.restore();
		if (auth.isLoggedIn) void goto(resolve('/'), { replaceState: true });
	});

	// The headline belongs to the scene on screen; the demo drives it.
	let title = $state('Become the best you.');

	// Fit-to-viewport: the demo frame is the adjusting entity. Measure what the
	// words and the CTA actually take, hand the demo the rest as its height
	// budget, and it shrinks to fit — so a 1080p monitor never scrolls. The
	// demo floors at its phone baseline; when even that overflows (a genuinely
	// short screen), the page scrolls and the hint below says so.
	let headerEl = $state<HTMLElement | null>(null);
	let footerEl = $state<HTMLElement | null>(null);
	let heightBudget = $state<number | null>(null);
	let overflowing = $state(false);
	let nearBottom = $state(false);
	const PAGE_PY = 80; // py-10
	const STACK_GAPS = 64; // the two mt-8 blocks around the demo

	function onScroll() {
		const doc = document.documentElement;
		nearBottom = window.scrollY >= doc.scrollHeight - window.innerHeight - 24;
	}
	function remeasure() {
		const used =
			(headerEl?.offsetHeight ?? 0) + (footerEl?.offsetHeight ?? 0) + PAGE_PY + STACK_GAPS;
		heightBudget = Math.max(0, window.innerHeight - used);
		// Overflow is judged AFTER the new budget has laid out.
		requestAnimationFrame(() => {
			overflowing = document.documentElement.scrollHeight > window.innerHeight + 4;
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

<svelte:head>
	<title>Pendi</title>
</svelte:head>

<main class="mx-auto flex min-h-svh max-w-2xl flex-col items-center px-5 py-10 text-center">
	<div bind:this={headerEl}>
		<!-- The headline box reserves two lines: a rotating title that reflows the
		     page every cycle is continuous layout shift on the front door. -->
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
		<Button href={resolve('/onboarding')} size="lg" class="w-full">
			Get started <ArrowRight class="ml-1 size-4" />
		</Button>
		<p class="text-sm text-muted-foreground">
			Already have an account?
			<a class="text-primary underline-offset-4 hover:underline" href={resolve('/login')}>Log in</a>
		</p>
	</div>
</main>

{#if overflowing && !nearBottom}
	<!-- Shown only when the screen is genuinely too short for the whole page
	     (the demo already shrunk to its floor): the rest is one scroll away. -->
	<div class="pointer-events-none fixed inset-x-0 bottom-3 z-40 flex justify-center">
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
