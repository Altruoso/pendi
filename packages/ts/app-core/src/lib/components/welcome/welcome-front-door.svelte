<script lang="ts">
	// The signed-out front door, in two screens: the splash, where the calls to
	// action sit so somebody who already knows why they came never has to scroll,
	// and the hero below it for somebody who wants to see the thing first.
	//
	// The splash is the only place in the product allowed page-load choreography
	// (DESIGN.md forbids it everywhere else); this is where a person arrives cold.
	// docs/brand/Pendi_Logo_Design_Brief.md carries the open question of which
	// artwork direction wins — until it settles, `kit` decides.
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
		class?: string;
		/** Separate from `class` because the two screens need different insets —
		 *  the intro the top one, the hero the bottom — and one shared value gets
		 *  both wrong. */
		heroClass?: string;
	} = $props();

	const KITS: Record<KitName, IllustrationKit> = {
		'retro-warm': retroWarm,
		pendulum
	};
	const activeKit = $derived(KITS[kit] ?? retroWarm);

	let heroEl = $state<HTMLElement | null>(null);
	// 0 at rest, 1 once the intro has been scrolled fully away.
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

	// If nobody has moved after a while the page lifts and settles, on a slow cycle
	// for as long as they sit still, and stops for good the instant they scroll.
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
			// Re-armed only once the animation has fully unwound: a restart that
			// interrupts a run mid-flight reads as a jerk, not a movement.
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

	// Short of a full viewport on purpose, so the hero's headline crests the fold:
	// real content peeking over the edge is a better scroll signal than any
	// affordance we could draw.
	const INTRO_VH = 0.9;

	// Transform and opacity only, so the parallax stays on the compositor.
	const introShift = $derived(reduced ? 0 : progress * 46);
	// Clears well before the hand-off completes: a gentler ramp leaves the splash's
	// CTA legible over the hero's, and two "Get started" buttons on screen at once.
	const introFade = $derived(reduced ? 1 : Math.max(0, 1 - progress * 1.35));
	const cueFade = $derived(Math.max(0, 1 - progress * 4));
	// Softens the fold: without it the hero's headline is sliced in half by the
	// bottom edge, which reads as an overflow bug rather than an invitation.
	const scrimFade = $derived(reduced ? 0 : Math.max(0, 1 - progress * 2.4));

	function toHero() {
		heroEl?.scrollIntoView({
			behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
			block: 'start'
		});
	}
</script>

<!-- Viewport-fit, so it subtracts `--app-chrome-top` unconditionally: it is 0
     when nothing is showing and unset where a shell drops the chrome. -->
<section
	class={cn('mx-auto flex max-w-2xl flex-col px-5 pt-10 pb-3 text-center', className)}
	style="min-height: calc({INTRO_VH * 100}svh - var(--app-chrome-top, 0px))"
>
	<!-- `will-change` only while the hand-off is in flight: a permanent compositor
	     promotion costs memory for the whole life of the page. -->
	<div
		class="flex flex-1 flex-col items-center justify-center"
		style="transform: translate3d(0, {introShift}px, 0); opacity: {introFade}; will-change: {progress >
			0 && progress < 1
			? 'transform, opacity'
			: 'auto'}"
	>
		<!-- A separate element from the parallax wrapper above: both animate
		     transform, and the keyframe would overwrite the inline one. -->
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
	     me", which is the wrong instruction next to a hero already visibly there.
	     Still a real button, so keyboard and screen-reader users get the
	     shortcut. -->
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

<!-- Exactly over the strip of hero that crests the fold. The cue lives inside
     the intro, above this, so it is never dimmed by it. -->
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
	/* A slow settle rather than a bounce: a bouncing arrow is the manufactured
	   urgency PRODUCT.md rules out. */
	@media (prefers-reduced-motion: no-preference) {
		.cue :global(svg) {
			animation: cue-drift 2.6s cubic-bezier(0.45, 0, 0.55, 1) infinite;
		}
	}

	/* One unbroken lift and return: two stops with their own curves, accelerating
	   out of rest and decelerating back into it. No overshoot past the resting
	   point, and no single curve stretched across stops it then snaps direction
	   at. */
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
