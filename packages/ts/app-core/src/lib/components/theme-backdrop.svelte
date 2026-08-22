<script lang="ts">
	// Wires the persisted background pref to the presentational `@pendi/ui` layer.
	// Anything missing or unresolvable simply stays off the stack — no chrome, no
	// error — and the theme's own `--background` shows through.
	import type { ResolvedMedia } from '@pendi/widgets';
	import ThemeBackground from '@pendi/ui/theme-background';
	import { prefs, MIN_MASK_OPACITY } from '$lib/prefs.svelte.js';
	import { mediaLibrary } from '$lib/media-library.svelte.js';

	const bg = $derived(prefs.current.background);
	const ids = $derived(bg?.itemIds ?? []);
	// The high-contrast theme keeps its plain surface: no image, ever.
	const active = $derived(ids.length > 0 && prefs.resolvedTheme !== 'contrast');

	const reduceMotion = () =>
		typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

	// The slide index derives from WALL TIME, so "daily" holds across boots without
	// persisting an index. Ticks suspend while the tab is hidden, and never run under
	// prefers-reduced-motion or with a single image.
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

	// Every picked id, so a deleted or unavailable item drops out silently and the
	// next slide is already known before its turn.
	const slides = $derived(
		active ? ids.map((id) => mediaLibrary.resolve(id)).filter((m): m is ResolvedMedia => !!m) : []
	);
	const current = $derived(
		slides.length ? slides[Math.floor(now / rotateMs) % slides.length] : null
	);

	// Warm the browser cache so a rotation never flashes. Videos are too heavy to
	// preload eagerly and stream on render instead.
	$effect(() => {
		if (typeof Image === 'undefined') return;
		for (const m of slides) {
			if (!m.isVideo) {
				const img = new Image();
				img.src = m.url;
			}
		}
	});

	// The legibility floor: whatever is stored, an active image never renders with a
	// mask under `MIN_MASK_OPACITY`.
	const mask = $derived(
		bg ? { ...bg.mask, opacity: Math.max(MIN_MASK_OPACITY, bg.mask.opacity) } : null
	);
	const transition = $derived(slides.length > 1 ? (bg?.transition ?? 'fade') : 'none');
</script>

{#if active && mask}
	<ThemeBackground media={current} {mask} imageOpacity={bg?.imageOpacity ?? 100} {transition} />
{/if}
