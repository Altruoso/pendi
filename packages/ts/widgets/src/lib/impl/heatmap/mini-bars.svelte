<script lang="ts">
	// A tiny histogram: one bar per bucket, height ∝ value. Bars have a MIN width so
	// they never squeeze into slivers — when the box is too narrow to hold them all,
	// the row scrolls horizontally instead, anchored to the MOST RECENT bucket (the
	// right edge) and fading out at both sides so past values are a scroll away. On a
	// wide box the bars simply grow (flex) to fill it, so it reads full at every size.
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

	const max = $derived(Math.max(1, ...series.map((p) => p.value)));
	// Label only a few ticks so the axis never crowds.
	const tickEvery = $derived(Math.max(1, Math.ceil(series.length / 6)));

	const FADE = 14; // px of edge fade / breathing room on each side
	let scroller = $state<HTMLElement | null>(null);
	// Keep the newest (right-most) bucket in view whenever the data changes.
	$effect(() => {
		series;
		const el = scroller;
		if (el) el.scrollLeft = el.scrollWidth;
	});
</script>

<div
	bind:this={scroller}
	class="no-sb h-full w-full overflow-x-auto overflow-y-hidden"
	style="mask-image: linear-gradient(to right, transparent 0, #000 {FADE}px, #000 calc(100% - {FADE}px), transparent 100%); -webkit-mask-image: linear-gradient(to right, transparent 0, #000 {FADE}px, #000 calc(100% - {FADE}px), transparent 100%);"
>
	<div class="flex h-full min-w-full flex-col" style="padding-inline: {FADE}px">
		<div class="flex min-h-0 w-full flex-1 items-end gap-px">
			{#each series as p (p.key)}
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
				{#each series as p, i (p.key)}
					<span class="min-w-[9px] flex-1 truncate text-center text-[8px] text-muted-foreground">
						{i % tickEvery === 0 ? p.label : ''}
					</span>
				{/each}
			</div>
		{/if}
	</div>
</div>

<style>
	/* Hide the scrollbar chrome; the edge fade already signals scrollability. */
	.no-sb {
		scrollbar-width: none;
	}
	.no-sb::-webkit-scrollbar {
		display: none;
	}
</style>
