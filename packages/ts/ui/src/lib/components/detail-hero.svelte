<script lang="ts">
	import type { Snippet } from 'svelte';
	import { cn } from '$lib/utils.js';

	// The one shared way a detail surface opens: the primary object rendered as a
	// hero — an accent-tinted band with a left accent bar, an icon tile, the title
	// at display size, and the object's key facts beneath. A detail page is an
	// evaluation surface; the thing being evaluated owns the top (never a 10px dot
	// next to grey meta text). Pure presentational: the accent is any CSS color
	// (e.g. `var(--kind-rest)`), so it stays legible across dawn/dusk/light/dark.
	let {
		accent,
		title,
		meta = [],
		icon,
		badge,
		actions,
		class: className
	}: {
		/** CSS color the band tints from, e.g. `var(--kind-rest)`. */
		accent: string;
		title: string;
		/** Key facts, one muted line each (time range first, by convention). */
		meta?: string[];
		/** The object's glyph, rendered inside a tinted 40px tile. */
		icon?: Snippet;
		/** A status pill riding the band's top-right (e.g. an outcome). */
		badge?: Snippet;
		/** Trailing controls under the meta (rare; most details act below the band). */
		actions?: Snippet;
		class?: string;
	} = $props();
</script>

<div
	class={cn('relative w-full overflow-hidden rounded-xl', className)}
	style="background: color-mix(in oklch, {accent} 12%, transparent)"
>
	<div class="absolute inset-y-0 left-0 w-1" style="background: {accent}" aria-hidden="true"></div>
	<div class="flex items-start gap-3 py-3.5 pr-3.5 pl-4">
		{#if icon}
			<span
				class="flex size-10 shrink-0 items-center justify-center rounded-lg"
				style="background: color-mix(in oklch, {accent} 18%, transparent); color: {accent}"
				aria-hidden="true"
			>
				{@render icon()}
			</span>
		{/if}
		<div class="min-w-0 flex-1 space-y-0.5 text-left">
			<div class="flex items-start justify-between gap-2">
				<h2 class="text-foreground min-w-0 text-xl leading-tight font-semibold tracking-tight">
					{title}
				</h2>
				{#if badge}
					<span class="shrink-0">{@render badge()}</span>
				{/if}
			</div>
			{#each meta as line (line)}
				<p class="text-muted-foreground text-sm leading-snug">{line}</p>
			{/each}
			{#if actions}
				<div class="pt-1.5">{@render actions()}</div>
			{/if}
		</div>
	</div>
</div>
