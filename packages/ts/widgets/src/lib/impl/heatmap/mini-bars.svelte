<script lang="ts">
	// A tiny histogram: one bar per bucket, height ∝ value. Pure CSS (flex + %
	// heights) so it needs no chart lib and fills whatever box it's given. The
	// widget chooses the bucket (day/week/month) so the bar count stays legible.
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
</script>

<div class="flex h-full w-full flex-col">
	<div class="flex min-h-0 w-full flex-1 items-end gap-px">
		{#each series as p, i (p.key)}
			<div
				class="min-h-0 flex-1 rounded-t-[2px] transition-[height]"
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
				<span class="flex-1 truncate text-center text-[8px] text-muted-foreground">
					{i % tickEvery === 0 ? p.label : ''}
				</span>
			{/each}
		</div>
	{/if}
</div>
