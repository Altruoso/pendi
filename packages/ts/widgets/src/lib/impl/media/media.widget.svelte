<script lang="ts">
	// The Showcase widget — shows one or many images/videos the user picks from
	// their library. One item renders statically; several become a slideshow
	// (ordered or shuffled, with a transition). Stored bytes are full-fidelity (no
	// transcode), so APNG, animated WebP, alpha GIF, static images and video all
	// render true. The chosen ids + slideshow options live in this placement's
	// `config`; the app resolves each id to a stable, cacheable url via
	// `ctx.resolveMedia` (the package never touches the API).
	import type { WidgetProps, ResolvedMedia, MediaTransition } from '../../types.js';
	import { MEDIA_TRANSITIONS } from '../../types.js';
	import { ImageIcon, ImagePlus } from '@lucide/svelte';
	import MediaSlideshow from '../../media-slideshow.svelte';
	import MediaConfig from './config.svelte';

	let { ctx, editing, configuring, onConfigureDone, onConfigChange }: WidgetProps = $props();

	// The widget OWNS its config UI: the board's edit-mode gear flips `configuring`
	// (open on its rising edge); any close releases the board's request. An empty
	// cell also opens it directly.
	let pickerOpen = $state(false);
	$effect(() => {
		if (configuring) pickerOpen = true;
	});
	let prevOpen = false;
	$effect(() => {
		if (prevOpen && !pickerOpen) onConfigureDone?.();
		prevOpen = pickerOpen;
	});

	// Prefer the slideshow list; fall back to the legacy single id.
	const ids = $derived.by<string[]>(() => {
		const list = ctx.config.libraryItemIds;
		if (Array.isArray(list) && list.length) {
			return list.filter((x): x is string => typeof x === 'string');
		}
		const single = ctx.config.libraryItemId;
		return typeof single === 'string' ? [single] : [];
	});
	const order = $derived(ctx.config.order === 'random' ? 'random' : 'sequential');
	const transition = $derived(
		typeof ctx.config.transition === 'string' &&
			MEDIA_TRANSITIONS.includes(ctx.config.transition as MediaTransition)
			? (ctx.config.transition as MediaTransition)
			: 'fade'
	);
	const intervalMs = $derived(
		typeof ctx.config.intervalMs === 'number' && ctx.config.intervalMs > 0
			? ctx.config.intervalMs
			: 6000
	);
	const objectFit = $derived(ctx.config.fit === 'contain' ? 'object-contain' : 'object-cover');

	// undefined → resolving; null → missing/deleted. Keep only what can render.
	const resolved = $derived(ids.map((id) => ctx.resolveMedia?.(id)));
	const slides = $derived(resolved.filter((m): m is ResolvedMedia => !!m));
	const anyLoading = $derived(resolved.some((m) => m === undefined));
</script>

<div class="size-full overflow-hidden rounded-xl border">
	{#if !ids.length}
		<!-- Empty: invite a pick (the body CTA works in or out of edit mode; edit
		     mode also exposes the gear in the title pill). -->
		<button
			type="button"
			class="flex size-full flex-col items-center justify-center gap-2 bg-muted/30 p-3 text-center text-muted-foreground transition-colors hover:bg-muted/50"
			onclick={() => (pickerOpen = true)}
		>
			<ImagePlus class="size-6" />
			<span class="text-xs font-medium">Choose photos or videos</span>
		</button>
	{:else if !slides.length && anyLoading}
		<div class="size-full animate-pulse bg-muted/50"></div>
	{:else if !slides.length}
		<button
			type="button"
			class="flex size-full flex-col items-center justify-center gap-2 bg-muted/30 p-3 text-center text-muted-foreground transition-colors hover:bg-muted/50"
			onclick={() => (pickerOpen = true)}
		>
			<ImageIcon class="size-6" />
			<span class="text-xs">That media is gone. Pick again.</span>
		</button>
	{:else}
		<MediaSlideshow media={slides} {order} {transition} {intervalMs} {objectFit} paused={editing} />
	{/if}
</div>

<MediaConfig
	bind:open={pickerOpen}
	library={ctx.library}
	initial={ctx.config}
	onsave={(cfg) => onConfigChange?.({ ...cfg })}
/>
