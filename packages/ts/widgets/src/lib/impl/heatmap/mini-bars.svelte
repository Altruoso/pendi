<script lang="ts">
	// A tiny histogram: one bar per bucket, height ∝ value. The MOST RECENT bucket is
	// FIRST (left); older buckets extend to the right. Both edges fade so the row reads
	// as a window you scroll through — the content is inset by the fade width so the
	// newest bar sits just clear of the left fade (crisp, the value you glance at) while
	// bars scrolling past either edge dissolve. Bars have a MIN width so they never
	// squeeze into slivers — when the box can't hold them all the row scrolls to reveal
	// the past; on a wide box the bars flex to fill it, so it reads full at every size.
	import type { SeriesPoint } from './cells.js';
	import { fillColor } from './palette.js';

	let {
		series,
		colorKey,
		unit = '',
		axis = false
	}: {
		series: SeriesPoint[];
		colorKey?: string;
		unit?: string;
		axis?: boolean;
	} = $props();

	// Newest first (left), oldest last (right).
	const ordered = $derived([...series].reverse());
	const max = $derived(Math.max(1, ...series.map((p) => p.value)));
	// Label only a few ticks so the axis never crowds.
	const tickEvery = $derived(Math.max(1, Math.ceil(ordered.length / 6)));

	const FADE = 16; // px of edge fade on BOTH sides (+ matching inset as scroll runway)
	let scroller = $state<HTMLElement | null>(null);
	// Keep the newest (left-most) bucket in view whenever the data changes.
	$effect(() => {
		series;
		const el = scroller;
		if (el) el.scrollLeft = 0;
	});
</script>

<div
	bind:this={scroller}
	class="no-sb h-full w-full overflow-x-auto overflow-y-hidden"
	style="mask-image: linear-gradient(to right, transparent 0, #000 {FADE}px, #000 calc(100% - {FADE}px), transparent 100%); -webkit-mask-image: linear-gradient(to right, transparent 0, #000 {FADE}px, #000 calc(100% - {FADE}px), transparent 100%);"
>
	<div class="flex h-full min-w-full flex-col" style="padding-inline: {FADE}px">
		<div class="flex min-h-0 w-full flex-1 items-end gap-px">
			{#each ordered as p (p.key)}
				<div
					class="min-h-0 min-w-[9px] flex-1 rounded-t-[2px] transition-[height]"
					style="height: {Math.max(2, Math.round((p.value / max) * 100))}%; background: {p.value > 0
						? fillColor(colorKey)
						: 'color-mix(in srgb, var(--muted) 50%, transparent)'}"
					title="{p.label}: {p.value}{unit ? ` ${unit}` : ''}"
				></div>
			{/each}
		</div>
		{#if axis}
			<div class="mt-1 flex w-full shrink-0 gap-px">
				{#each ordered as p, i (p.key)}
					<span class="min-w-[9px] flex-1 truncate text-center text-[8px] text-muted-foreground">
						{i % tickEvery === 0 ? p.label : ''}
					</span>
				{/each}
			</div>
		{/if}
	</div>
</div>

<style>
	/* Hide the scrollbar chrome; the right-edge fade already signals scrollability. */
	.no-sb {
		scrollbar-width: none;
	}
	.no-sb::-webkit-scrollbar {
		display: none;
	}
</style>
