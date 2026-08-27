<script lang="ts">
	import { LayerCake, Svg } from 'layercake';
	import { parseDate } from '@internationalized/date';
	import { formatCalendarDate } from '@pendi/types';
	import { cn } from '$lib/utils.js';
	import { monotonePath } from '$lib/internal/monotone-path.js';
	import PlotBox from './plot-box.svelte';

	/**
	 * Cumulative pursuit progress with a dashed projection to the finish line.
	 * Pace feedback made visible (Locke & Latham 2002): the solid spline is
	 * what happened, the dashed line is where the current pace lands, the tick
	 * is the target date. Informational — never red, never a streak.
	 */
	let {
		points,
		total,
		targetDate,
		projectedDate,
		class: className
	}: {
		/** Cumulative progress samples (units), oldest first. */
		points: { at: string; value: number }[];
		/** The finish line, in the pursuit's units. */
		total: number;
		/** ISO date the user is aiming for, if any. */
		targetDate?: string;
		/** ISO date the observed pace projects to, if computable. */
		projectedDate?: string;
		class?: string;
	} = $props();

	const dayMs = 86_400_000;
	const tOf = (at: string): number =>
		at.length > 10 ? Date.parse(at) : parseDate(at).toDate('UTC').getTime();

	const pts = $derived(points.map((p) => ({ t: tOf(p.at), v: p.value })));
	const tEnd = $derived(
		Math.max(
			...pts.map((p) => p.t),
			targetDate ? tOf(targetDate) : 0,
			projectedDate ? tOf(projectedDate) : 0
		)
	);
	const t0 = $derived(pts.length ? Math.min(...pts.map((p) => p.t)) : tEnd - dayMs);
	const xDomain = $derived([t0, Math.max(tEnd, t0 + dayMs)] as [number, number]);
	const yMax = $derived(Math.max(total * 1.05, ...pts.map((p) => p.v), 1));

	const dayLabel = (iso: string): string => formatCalendarDate(iso);
	const isoOf = (t: number): string => new Date(t).toISOString().slice(0, 10);
	// Three evenly-spaced timestamps across the domain, for the x-axis date ticks.
	const xTicks = $derived.by(() => {
		const [a, b] = xDomain;
		return [0, 1, 2].map((i) => a + ((b - a) * i) / 2);
	});
</script>

<!-- The pace line and its dots inherit this as `currentColor`, so they are marks
     on the surface rather than a fill with text on them: `--primary-mark`, not
     `--primary`. On the shipped Dawn + Clementine default the raw accent draws
     this chart at 2.72:1 against the page. -->
<PlotBox class={cn('text-primary-mark h-24 w-full', className)}>
	{#if pts.length > 0}
		<LayerCake
			data={pts}
			x="t"
			y="v"
			{xDomain}
			yDomain={[0, yMax]}
			padding={{ top: 6, right: 8, bottom: 14, left: 0 }}
			let:xScale
			let:yScale
			let:width
			let:height
		>
			<Svg label="Progress so far and where the current pace lands.">
				<!-- The finish line. -->
				<line
					x1="0"
					x2={width}
					y1={yScale(total)}
					y2={yScale(total)}
					stroke="currentColor"
					stroke-width="1"
					stroke-dasharray="2 4"
					opacity="0.35"
				/>

				{@const scaled = pts.map((p) => ({ x: xScale(p.t), y: yScale(p.v) }))}
				{@const last = scaled[scaled.length - 1]}
				<!-- What actually happened. -->
				{#if scaled.length > 1}
					<path
						d={monotonePath(scaled, 'x')}
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						vector-effect="non-scaling-stroke"
					/>
				{/if}
				<!-- Where the observed pace lands. -->
				{#if projectedDate}
					<line
						x1={last.x}
						y1={last.y}
						x2={xScale(tOf(projectedDate))}
						y2={yScale(total)}
						stroke="currentColor"
						stroke-width="1.5"
						stroke-dasharray="4 4"
						opacity="0.6"
					/>
				{/if}
				<circle cx={last.x} cy={last.y} r="3" fill="currentColor" />

				<!-- The target date, as a quiet tick. -->
				{#if targetDate}
					{@const tx = xScale(tOf(targetDate))}
					<line
						x1={tx}
						x2={tx}
						y1={yScale(total) - 4}
						y2={height}
						stroke="currentColor"
						stroke-width="1"
						opacity="0.3"
					/>
				{/if}

				<!-- X axis: evenly-spaced day/date ticks. -->
				{#each xTicks as tick, i (i)}
					{@const tx = Math.min(Math.max(xScale(tick), 0), width)}
					<text
						x={tx}
						y={height + 11}
						text-anchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}
						class="fill-muted-foreground text-[9px]">{dayLabel(isoOf(tick))}</text
					>
				{/each}
			</Svg>
		</LayerCake>
	{/if}
</PlotBox>
