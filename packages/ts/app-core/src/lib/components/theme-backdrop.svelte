<script lang="ts">
	// Wires the persisted background pref to the presentational @pendi/ui layer:
	// resolves the picked library ids (the SvelteMap cache means a `$derived`
	// re-renders the moment resolution lands), owns the rotation clock, enforces
	// the legibility floor, and opts the high-contrast theme out entirely.
	// Anything missing or unresolvable simply stays off the stack — no chrome,
	// no error — the theme's own `--background` shows through.
	import type { ResolvedMedia } from '@pendi/widgets';
	import ThemeBackground from '@pendi/ui/theme-background';
	import { prefs, MIN_MASK_OPACITY } from '$lib/prefs.svelte.js';
	import { mediaLibrary } from '$lib/media-library.svelte.js';

	const bg = $derived(prefs.current.background);
	const ids = $derived(bg?.itemIds ?? []);
	// The high-contrast theme keeps its plain surface — no image, ever.
	const active = $derived(ids.length > 0 && prefs.resolvedTheme !== 'contrast');

	const reduceMotion = () =>
		typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

	// Rotation clock: the slide index derives from wall time, so "daily" holds
	// across boots without persisting an index. Ticks are cheap (a same-value
	// derived recompute), suspend while the tab is hidden, and never run under
	// prefers-reduced-motion (fully static) or with a single image.
	const rotateMs = $derived(Math.max(1, bg?.rotate ?? 30) * 60_000);
	let now = $state(Date.now());
	let hidden = $state(typeof document !== 'undefined' && document.hidden);
	$effect(() => {
		const sync = () => {
			hidden = document.hidden;
			if (!document.hidden) now = Date.now(); // catch up on return
		};
		document.addEventListener('visibilitychange', sync);
		return () => document.removeEventListener('visibilitychange', sync);
	});
	$effect(() => {
		if (!active || hidden || ids.length <= 1 || reduceMotion()) return;
		const period = Math.min(rotateMs, 60_000);
		const id = setInterval(() => (now = Date.now()), period);
		return () => clearInterval(id);
	});

	// Resolve every picked id (metadata-only) so deleted/unavailable items drop
	// out silently and the next slide is already known before its turn.
	const slides = $derived(
		active ? ids.map((id) => mediaLibrary.resolve(id)).filter((m): m is ResolvedMedia => !!m) : []
	);
	const current = $derived(
		slides.length ? slides[Math.floor(now / rotateMs) % slides.length] : null
	);

	// Warm the browser cache for image slides so a rotation never flashes
	// (videos are too heavy to preload eagerly — they stream on render).
	$effect(() => {
		if (typeof Image === 'undefined') return;
		for (const m of slides) {
			if (!m.isVideo) {
				const img = new Image();
				img.src = m.url;
			}
		}
	});

	// The legibility floor: whatever is stored, an active image never renders
	// with a mask under MIN_MASK_OPACITY.
	const mask = $derived(
		bg ? { ...bg.mask, opacity: Math.max(MIN_MASK_OPACITY, bg.mask.opacity) } : null
	);
	// A single image renders with zero motion (no transition, no rotation).
	const transition = $derived(slides.length > 1 ? (bg?.transition ?? 'fade') : 'none');
</script>

{#if active && mask}
	<ThemeBackground media={current} {mask} imageOpacity={bg?.imageOpacity ?? 100} {transition} />
{/if}
