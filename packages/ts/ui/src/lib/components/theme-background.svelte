<script lang="ts" module>
	/** One background slide, already resolved by the app to a renderable url. */
	export interface ThemeBackgroundMedia {
		/** Directly assignable to `<img src>` / `<video src>`. */
		url: string;
		/** True → render in a muted, looping `<video>`. */
		isVideo?: boolean;
	}

	/** The legibility mask over the image: a user-tuned HSL color + opacity. */
	export interface ThemeBackgroundMask {
		/** Hue, 0–360. */
		h: number;
		/** Saturation, 0–100. */
		s: number;
		/** Lightness, 0–100. */
		l: number;
		/** Mask opacity, 0–100. */
		opacity: number;
	}

	/** How a `media` change animates in. Transform/opacity only, so every option
	 *  stays on the compositor (DESIGN.md motion rules). */
	export type ThemeBackgroundTransition = 'none' | 'fade' | 'slide' | 'zoom';
</script>

<script lang="ts">
	// The app-wide theme background: a fixed, full-viewport layer stack pinned
	// BEHIND all content (negative z-index). The theme's own `--background`
	// (painted by the body) is always the bottom layer — visible while media
	// loads, through image transparency, and whenever `media` is null — the
	// picked image (or ambient video) covers it, and a static HSL tint mask sits
	// on top so content stays legible on any photo. Purely props-driven: the app
	// resolves library ids, persists settings, and owns the rotation clock; a
	// `media` change here simply runs the transition.
	import { cubicOut } from 'svelte/easing';

	let {
		media,
		mask,
		imageOpacity = 100,
		transition = 'fade'
	}: {
		/** The current slide; null renders nothing (the theme surface shows). */
		media: ThemeBackgroundMedia | null;
		mask: ThemeBackgroundMask;
		/** Image opacity over the theme surface, 0–100 — lower is quieter. */
		imageOpacity?: number;
		transition?: ThemeBackgroundTransition;
	} = $props();

	const reduceMotion = () =>
		typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	// DESIGN.md motion: 150–250ms ease-out; static under prefers-reduced-motion.
	const duration = $derived(transition === 'none' || reduceMotion() ? 0 : 250);
	const layerOpacity = $derived(Math.min(100, Math.max(0, imageOpacity)) / 100);
	const maskColor = $derived(`hsl(${mask.h} ${mask.s}% ${mask.l}% / ${mask.opacity}%)`);

	// One transition function for in: and out:. t = shown, u = hidden. Opacity is
	// multiplied into the layer's own image opacity so a quieted image never pops
	// to full strength mid-fade. Zoom settles from 1.06 → 1 (never below 1, so a
	// cover image cannot reveal its edges).
	function swap(_node: Element, { mode }: { mode: 'in' | 'out' }) {
		const sign = mode === 'in' ? 1 : -1;
		return {
			duration,
			easing: cubicOut,
			css: (t: number, u: number) => {
				const o = `opacity:${t * layerOpacity}`;
				switch (transition) {
					case 'slide':
						return `${o}; transform: translateX(${u * sign * 100}%)`;
					case 'zoom':
						return `${o}; transform: scale(${1 + u * 0.06})`;
					default:
						return o;
				}
			}
		};
	}

	// Ambient video etiquette: always muted + looped, paused whenever the tab is
	// hidden, and never auto-playing under prefers-reduced-motion (the first
	// frame stands as the still image).
	function ambient(video: HTMLVideoElement) {
		const sync = () => {
			if (document.hidden || reduceMotion()) video.pause();
			else void video.play().catch(() => {});
		};
		sync();
		document.addEventListener('visibilitychange', sync);
		return { destroy: () => document.removeEventListener('visibilitychange', sync) };
	}
</script>

{#if media}
	<div class="pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden="true">
		{#key media.url}
			<div
				class="absolute inset-0"
				style="opacity:{layerOpacity}"
				in:swap={{ mode: 'in' }}
				out:swap={{ mode: 'out' }}
			>
				{#if media.isVideo}
					<video
						src={media.url}
						muted
						loop
						playsinline
						preload="metadata"
						use:ambient
						class="size-full object-cover"
					></video>
				{:else}
					<img src={media.url} alt="" class="size-full object-cover" />
				{/if}
			</div>
		{/key}
		<!-- The legibility mask: above every slide (including one mid-transition),
		     below content. Static — it never fades, so the image mounts already
		     masked and rotation never flashes an unmasked frame. -->
		<div class="absolute inset-0" style="background-color:{maskColor}"></div>
	</div>
{/if}
