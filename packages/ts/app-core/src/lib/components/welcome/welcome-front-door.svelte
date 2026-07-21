<script lang="ts">
	// The signed-out front door, in two screens.
	//
	//   Screen 1 — the splash: Pendi introduces itself. Brand, one line of what it
	//              is for, and the calls to action, so someone who already knows
	//              why they came never has to scroll.
	//   Screen 2 — the hero: the product demo, for someone who wants to see it
	//              before committing. Reached by scrolling, or by the cue.
	//
	// The splash is the only place in the product allowed page-load choreography
	// (DESIGN.md forbids it everywhere else); this is where a person arrives cold.
	// See docs/brand/Pendi_Logo_Design_Brief.md for the open question about which
	// artwork direction wins — until it is settled, `kit` decides.
	import { onMount, type Snippet } from 'svelte';
	import { ChevronDown } from '@lucide/svelte';
	import { cn } from '@pendi/ui';
	import WelcomeSplash from '@pendi/ui/welcome-splash';
	import retroWarm from '@pendi/ui/illustration/retro-warm';
	import pendulum from '@pendi/ui/illustration/pendulum';
	import type { IllustrationKit, KitName } from '@pendi/ui/illustration-kit';
	import WelcomeHero from './welcome-hero.svelte';

	let {
		footer,
		kit = 'retro-warm',
		loading = false,
		class: className,
		heroClass
	}: {
		/** The calls-to-action — rendered on both screens, as a landing page does. */
		footer: Snippet;
		/** Which illustration direction to draw. Admin-controlled in the product. */
		kit?: KitName;
		/** Hold the splash on its loader while the host resolves config. */
		loading?: boolean;
		/** Extra classes for the intro screen (e.g. safe-area-aware paddings). */
		class?: string;
		/** Extra classes for the hero screen below. Separate from `class` because
		 *  the two screens need different insets — the intro wants the top one, the
		 *  hero the bottom — and one shared value gets both wrong. */
		heroClass?: string;
	} = $props();

	const KITS: Record<KitName, IllustrationKit> = {
		'retro-warm': retroWarm,
		pendulum
	};
	const activeKit = $derived(KITS[kit] ?? retroWarm);

	let heroEl = $state<HTMLElement | null>(null);
	// 0 at rest, 1 once the intro has been scrolled fully away. Drives the hand-off
	// so the two screens read as one continuous move rather than a hard cut.
	let progress = $state(0);
	let reduced = $state(false);

	let ticking = false;
	function onScroll() {
		if (ticking) return;
		ticking = true;
		requestAnimationFrame(() => {
			ticking = false;
			const span = window.innerHeight * INTRO_VH;
			progress = span > 0 ? Math.min(1, Math.max(0, window.scrollY / span)) : 0;
		});
	}

	// If nobody has moved after a while, the page lifts and settles — vertical only,
	// pointing the way we want them to go. It keeps offering on a slow cycle for as
	// long as they sit still, and stops for good the instant they scroll.
	const NUDGE_MS = 1200;
	const NUDGE_FIRST = 4500;
	const NUDGE_EVERY = 8000;

	let nudging = $state(false);
	let nudgeTimer: ReturnType<typeof setTimeout> | undefined;
	let done = false;

	function scheduleNudge(delay: number) {
		clearTimeout(nudgeTimer);
		if (reduced || done) return;
		nudgeTimer = setTimeout(() => {
			if (done || progress > 0.02) return;
			nudging = true;
			// Re-arm only after the animation has fully unwound, so a restart can
			// never interrupt a run mid-flight — that mid-flight restart is what
			// made it read as a jerk rather than a movement.
			setTimeout(() => {
				nudging = false;
				scheduleNudge(NUDGE_EVERY);
			}, NUDGE_MS + 50);
		}, delay);
	}

	onMount(() => {
		reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
		onScroll();
		window.addEventListener('scroll', onScroll, { passive: true });
		scheduleNudge(NUDGE_FIRST);
		return () => {
			window.removeEventListener('scroll', onScroll);
			clearTimeout(nudgeTimer);
		};
	});

	// Any scroll at all means they found it; stop offering.
	$effect(() => {
		if (progress > 0.02) {
			done = true;
			nudging = false;
			clearTimeout(nudgeTimer);
		}
	});

	// The intro deliberately stops short of a full viewport so the hero's headline
	// crests the fold. Something real peeking over the edge is a far better scroll
	// signal than any affordance we could draw, because it is the actual content.
	const INTRO_VH = 0.9;

	// Parallax: the splash lags the scroll and dims as it is left behind. Transform
	// and opacity only, so it stays on the compositor.
	const introShift = $derived(reduced ? 0 : progress * 46);
	// Clears well before the hand-off completes. A gentler ramp left the splash's
	// CTA still legible over the hero's, so two "Get started" buttons sat on screen
	// at once — the intro has to be gone by the time the hero owns the view.
	const introFade = $derived(reduced ? 1 : Math.max(0, 1 - progress * 1.35));
	const cueFade = $derived(Math.max(0, 1 - progress * 4));
	// Softens the fold itself. Without it the hero's headline is sliced clean in
	// half by the bottom edge, which reads as an overflow bug rather than as an
	// invitation. Fading it out instead keeps the "there is more here" signal and
	// loses the broken look. Lifts as soon as they start scrolling.
	const scrimFade = $derived(reduced ? 0 : Math.max(0, 1 - progress * 2.4));

	function toHero() {
		heroEl?.scrollIntoView({
			behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
			block: 'start'
		});
	}
</script>

<!-- Viewport-fit, so it must subtract the in-flow chrome the shells render above
     the page. It is 0 when nothing is showing and unset where the shell drops the
     chrome, so the fallback is the no-chrome height to the pixel. -->
<section
	class={cn('mx-auto flex max-w-2xl flex-col px-5 pt-10 pb-3 text-center', className)}
	style="min-height: calc({INTRO_VH * 100}svh - var(--app-chrome-top, 0px))"
>
	<!-- `will-change` only while the hand-off is actually in flight: a permanent
	     compositor promotion costs memory for the whole life of the page. -->
	<div
		class="flex flex-1 flex-col items-center justify-center"
		style="transform: translate3d(0, {introShift}px, 0); opacity: {introFade}; will-change: {progress >
			0 && progress < 1
			? 'transform, opacity'
			: 'auto'}"
	>
		<!-- Separate element from the parallax wrapper above: both animate transform,
		     and a keyframe would simply overwrite the inline one. -->
		<div class="flex w-full flex-col items-center" class:nudge={nudging}>
			<WelcomeSplash {loading} kit={activeKit}>
				{#snippet cta()}
					<div class="flex w-full max-w-xs flex-col items-center gap-3">
						{@render footer()}
					</div>
				{/snippet}
			</WelcomeSplash>
		</div>
	</div>

	<!-- No chrome and no label: a bordered pill with words on it reads as "click
	     me", which is the wrong instruction. This is a quiet mark that drifts the
	     way we want the page to go, next to a hero that is already visibly there.
	     Still a real button so keyboard and screen-reader users get the shortcut. -->
	<div class="flex shrink-0 justify-center pt-3" style="opacity: {cueFade}">
		<button
			type="button"
			class="cue rounded-full p-2 text-muted-foreground transition-colors hover:text-foreground"
			tabindex={cueFade < 0.2 ? -1 : 0}
			onclick={toHero}
		>
			<span class="sr-only">See what a day looks like</span>
			<ChevronDown class="size-5" aria-hidden="true" />
		</button>
	</div>
</section>

<!-- Sits exactly over the strip of hero that crests the fold: the viewport below
     the intro's own height. The cue lives inside the intro, above this, so it is
     never dimmed by it. -->
{#if scrimFade > 0}
	<div
		class="pointer-events-none fixed inset-x-0 bottom-0 z-30"
		style="height: calc({(1 - INTRO_VH) * 100}svh + 1.5rem); opacity: {scrimFade};
		       background: linear-gradient(to bottom, transparent, var(--background) 72%)"
		aria-hidden="true"
	></div>
{/if}

<div bind:this={heroEl}>
	<WelcomeHero {footer} class={heroClass} />
</div>

<style>
	/* A slow settle rather than a bounce: the front door's whole register is calm,
	   and a bouncing arrow is the manufactured urgency PRODUCT.md rules out. */
	@media (prefers-reduced-motion: no-preference) {
		.cue :global(svg) {
			animation: cue-drift 2.6s cubic-bezier(0.45, 0, 0.55, 1) infinite;
		}
	}

	/* The idle nudge: one unbroken lift and return. Two things were making the
	   earlier version feel jerky — a bounce-back overshoot past the resting point,
	   and a single easing curve stretched across four stops, which snaps direction
	   at each one. This is two stops with their own curves: accelerate out of rest,
	   decelerate back into it. */
	@media (prefers-reduced-motion: no-preference) {
		.nudge {
			animation: intro-nudge 1200ms both;
		}
	}

	@keyframes intro-nudge {
		0% {
			transform: translateY(0);
			animation-timing-function: cubic-bezier(0.33, 0, 0.25, 1);
		}
		42% {
			transform: translateY(-16px);
			animation-timing-function: cubic-bezier(0.45, 0, 0.3, 1);
		}
		100% {
			transform: translateY(0);
		}
	}

	@keyframes cue-drift {
		0%,
		100% {
			transform: translateY(-2px);
			opacity: 0.45;
		}
		50% {
			transform: translateY(4px);
			opacity: 1;
		}
	}
</style>
