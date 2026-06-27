<script lang="ts">
	// A self-contained media slideshow: cycles a list of resolved media (image or
	// video) on a timer, in order or shuffled, with a CSS-driven transition between
	// slides. Built on Svelte's transition primitives (no carousel dependency) —
	// the outgoing and incoming slides are absolutely layered so any transition
	// reads as a crossfade. One item just renders statically (no timer). Pauses
	// while the board is being edited and honors prefers-reduced-motion.
	import { cubicInOut } from 'svelte/easing';
	import type { MediaOrder, MediaTransition, ResolvedMedia } from './types.js';

	let {
		media,
		order = 'sequential',
		transition = 'fade',
		intervalMs = 6000,
		objectFit = 'object-cover',
		paused = false
	}: {
		/** Already-resolved, renderable slides (the widget filters out missing ones). */
		media: ResolvedMedia[];
		order?: MediaOrder;
		transition?: MediaTransition;
		intervalMs?: number;
		objectFit?: string;
		paused?: boolean;
	} = $props();

	let index = $state(0);
	// Bumped on every advance so {#key} re-triggers even if two consecutive slides
	// resolve to the same url (possible with shuffle on a tiny set).
	let tick = $state(0);

	// Keep the index in range when the list shrinks (a slide was removed/deleted).
	$effect(() => {
		if (index >= media.length) index = 0;
	});

	const current = $derived(media[index] ?? media[0]);
	const slideKey = $derived(`${index}:${tick}`);

	const reduceMotion = () =>
		typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	const duration = $derived(transition === 'none' || reduceMotion() ? 0 : 600);

	function advance() {
		const n = media.length;
		if (n <= 1) return;
		if (order === 'random') {
			let r = index;
			while (r === index) r = Math.floor(Math.random() * n);
			index = r;
		} else {
			index = (index + 1) % n;
		}
		tick++;
	}

	// One interval, re-armed whenever the timing inputs change. Floor the period so
	// a fat-fingered config can't spin the slideshow.
	$effect(() => {
		if (paused || media.length <= 1 || intervalMs <= 0) return;
		const id = setInterval(advance, Math.max(1500, intervalMs));
		return () => clearInterval(id);
	});

	// Warm the browser cache for image slides so the first cycle doesn't flash
	// (videos are too heavy to preload eagerly — they stream on render).
	$effect(() => {
		if (typeof Image === 'undefined') return;
		for (const m of media) {
			if (!m.isVideo) {
				const img = new Image();
				img.src = m.url;
			}
		}
	});

	// One transition function for both in: and out:. `mode` flips the slide
	// direction so a "slide" pushes out to the left while the next enters from the
	// right; the others are symmetric. t = 1 is fully shown, t = 0 hidden.
	function slide(_node: Element, { mode }: { mode: 'in' | 'out' }) {
		const sign = mode === 'in' ? 1 : -1;
		return {
			duration,
			easing: cubicInOut,
			css: (t: number, u: number) => {
				switch (transition) {
					case 'slide':
						return `opacity:${t}; transform: translateX(${u * sign * 100}%)`;
					case 'zoom':
						return `opacity:${t}; transform: scale(${0.94 + t * 0.06})`;
					case 'blur':
						return `opacity:${t}; filter: blur(${u * 10}px)`;
					default:
						return `opacity:${t}`;
				}
			}
		};
	}
</script>

<div class="relative size-full overflow-hidden">
	{#key slideKey}
		<div class="absolute inset-0" in:slide={{ mode: 'in' }} out:slide={{ mode: 'out' }}>
			{#if current?.isVideo}
				<video
					src={current.url}
					muted
					loop
					autoplay
					playsinline
					preload="metadata"
					class="size-full {objectFit}"
				></video>
			{:else if current}
				<img src={current.url} alt="" class="size-full {objectFit}" />
			{/if}
		</div>
	{/key}
</div>
