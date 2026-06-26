<script lang="ts">
	// The Showcase widget — displays one image or video the user picks from their
	// library. Stored bytes are full-fidelity (no transcode), so APNG, animated
	// WebP, alpha GIF, static images and video all render true. The chosen item id
	// lives in this placement's `config`; the app resolves it to a stable,
	// cacheable url via `ctx.resolveMedia` (the package never touches the API).
	import type { WidgetProps } from '../types.js';
	import { ImageIcon, ImagePlus } from '@lucide/svelte';

	let { ctx, onConfigure }: WidgetProps = $props();

	const itemId = $derived(
		typeof ctx.config.libraryItemId === 'string' ? ctx.config.libraryItemId : undefined
	);
	const objectFit = $derived(ctx.config.fit === 'contain' ? 'object-contain' : 'object-cover');
	// undefined → still resolving (show a loader); null → missing/deleted (invite a
	// re-pick); a ResolvedMedia → render it. Reactive via the app's resolve cache.
	const media = $derived(itemId ? ctx.resolveMedia?.(itemId) : null);
</script>

<div class="size-full overflow-hidden rounded-xl border">
	{#if !itemId}
		<!-- Empty: invite a pick (the body CTA works in or out of edit mode; edit
		     mode also exposes the gear in the title pill). -->
		<button
			type="button"
			class="flex size-full flex-col items-center justify-center gap-2 bg-muted/30 p-3 text-center text-muted-foreground transition-colors hover:bg-muted/50 disabled:cursor-default disabled:hover:bg-muted/30"
			onclick={onConfigure}
			disabled={!onConfigure}
		>
			<ImagePlus class="size-6" />
			<span class="text-xs font-medium">Choose a photo or video</span>
		</button>
	{:else if media === undefined}
		<div class="size-full animate-pulse bg-muted/50"></div>
	{:else if media === null}
		<button
			type="button"
			class="flex size-full flex-col items-center justify-center gap-2 bg-muted/30 p-3 text-center text-muted-foreground transition-colors hover:bg-muted/50 disabled:cursor-default disabled:hover:bg-muted/30"
			onclick={onConfigure}
			disabled={!onConfigure}
		>
			<ImageIcon class="size-6" />
			<span class="text-xs">That media is gone — pick another</span>
		</button>
	{:else}
		<!-- Re-key on the item id so a swap recreates the element (new url is
		     fetched; the old, immutable cache entry is simply dropped). -->
		{#key itemId}
			{#if media.isVideo}
				<video
					src={media.url}
					muted
					loop
					autoplay
					playsinline
					preload="metadata"
					class="size-full {objectFit}"
				></video>
			{:else}
				<img src={media.url} alt="" class="size-full {objectFit}" />
			{/if}
		{/key}
	{/if}
</div>
