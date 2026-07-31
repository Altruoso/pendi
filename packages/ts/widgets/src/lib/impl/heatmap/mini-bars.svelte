<script lang="ts">
	// A tiny histogram: one bar per bucket, height ∝ value. Buckets read
	// chronologically left → right, so the MOST RECENT one is the right-hand bar,
	// beside the value it belongs to.
	//
	// IT TRIMS, IT NO LONGER SCROLLS. The row used to be a horizontal scroller with
	// edge fades: bars kept a 9px minimum and whatever did not fit went past the
	// edge. On a 124px phone tile that is fourteen weeks in a 92px window — a
	// scroll-to-read on fixed chrome, which rule 1 does not allow — so it now keeps
	// the bars legible and drops the OLDEST buckets, the same trade the heatmap
	// grid makes (`gridFit`). Nothing is lost: the older buckets are what a bigger
	// placement, or the Trackers list in Life, is for.
	//
	// Hover (pointer) / tap (touch) a bar to see that bucket's date + count.
	import { fmtShort, type SeriesPoint } from './cells.js';
	import { fillColor } from './palette.js';
	import { createTip } from './tip.svelte.js';
	import ChartTip from './chart-tip.svelte';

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

	/** Narrower than this a bar is a hairline, not a value. The same legibility
	 *  floor the heatmap applies to a day cell, in one dimension. */
	const MIN_BAR_PX = 6;
	/** The 1px flex gap between bars (`gap-px`). */
	const BAR_GAP_PX = 1;

	let w = $state(0);
	// How many bars fit WHOLE at the legible minimum. Pre-measure shows the newest
	// handful rather than the whole window, so a first paint can only ever grow.
	const fits = $derived(
		w > 0 ? Math.max(1, Math.floor((w + BAR_GAP_PX) / (MIN_BAR_PX + BAR_GAP_PX))) : 6
	);
	// Chronological, and trimmed from the OLD end so the newest bucket always shows.
	const shown = $derived(series.slice(Math.max(0, series.length - fits)));
	const max = $derived(Math.max(1, ...shown.map((p) => p.value)));
	// Label only a few ticks so the axis never crowds.
	const tickEvery = $derived(Math.max(1, Math.ceil(shown.length / 6)));

	const tip = createTip();
	let wrap = $state<HTMLElement | null>(null);
	let wrapW = $state(0);
	const label = (p: SeriesPoint) => `${p.value}${unit ? ` ${unit}` : ''}`;
</script>

<div bind:this={wrap} bind:clientWidth={wrapW} class="relative h-full w-full">
	<div
		bind:clientWidth={w}
		role="presentation"
		class="flex h-full w-full flex-col overflow-hidden"
		onpointerleave={tip.leave}
	>
		<div class="flex min-h-0 w-full flex-1 items-end gap-px">
			{#each shown as p (p.key)}
				<div
					class="min-h-0 min-w-0 flex-1 rounded-t-[2px] transition-[height]"
					role="img"
					aria-label="{fmtShort(p.key)}: {label(p)}"
					style="height: {Math.max(2, Math.round((p.value / max) * 100))}%; background: {p.value > 0
						? fillColor(colorKey)
						: 'color-mix(in srgb, var(--muted) 50%, transparent)'}"
					onpointerenter={(e) => tip.enter(e, wrap, label(p), fmtShort(p.key))}
					onpointermove={(e) => tip.move(e, wrap, label(p), fmtShort(p.key))}
					onpointerdown={(e) => tip.tap(e, wrap, label(p), fmtShort(p.key))}
				></div>
			{/each}
		</div>
		{#if axis}
			<div class="mt-1 flex w-full shrink-0 gap-px">
				{#each shown as p, i (p.key)}
					<span class="min-w-0 flex-1 truncate text-center text-[8px] text-muted-foreground">
						{i % tickEvery === 0 ? p.label : ''}
					</span>
				{/each}
			</div>
		{/if}
	</div>
	{#if tip.data}
		<ChartTip
			x={tip.data.x}
			y={tip.data.y}
			w={wrapW}
			value={tip.data.value}
			date={tip.data.date}
			{colorKey}
		/>
	{/if}
</div>
