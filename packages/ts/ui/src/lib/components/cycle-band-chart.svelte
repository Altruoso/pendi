<script lang="ts">
	import { LayerCake, Svg } from 'layercake';
	import { scaleBand } from 'd3-scale';
	import { max } from 'd3-array';
	import { DateFormatter, parseDate } from '@internationalized/date';
	import { cn } from '$lib/utils.js';

	/**
	 * Per-cycle values against a comfort band (sleep vs target, you-time vs the
	 * 2–5 h band, obligations vs a ceiling). Tone rules from docs/GOALS.md: the
	 * band is a soft home, in-band bars render solid, out-of-band bars render
	 * hollow in the same color — never red, never a judgment.
	 */
	let {
		data,
		band,
		unit = 'h',
		color = 'var(--kind-rest)',
		ariaLabel,
		class: className
	}: {
		/** One value (minutes) per cycle, oldest first, ≤ ~14. */
		data: { date: string; value: number }[];
		/** Comfort band in minutes; `max` omitted → open-topped (a floor). */
		band: { min: number; max?: number; target?: number };
		unit?: 'h' | 'min';
		/** Any CSS color — usually a `var(--kind-*)` token. */
		color?: string;
		ariaLabel: string;
		class?: string;
	} = $props();

	const yMax = $derived(
		Math.max(
			(max(data, (d) => d.value) ?? 0) * 1.1,
			(band.max ?? band.target ?? band.min) * 1.2,
			60
		)
	);
	const inBand = (v: number): boolean => v >= band.min && (band.max == null || v <= band.max);
	const fmt = (m: number): string => (unit === 'h' ? `${Math.round(m / 30) / 2}h` : `${m}m`);

	const dayFmt = new DateFormatter(
		typeof navigator !== 'undefined' ? navigator.language : 'en-US',
		{ month: 'short', day: 'numeric' }
	);
	const dayLabel = (iso: string): string => dayFmt.format(parseDate(iso).toDate('UTC'));
</script>

<div class={cn('h-28 w-full', className)}>
	{#if data.length > 0}
		<LayerCake
			{data}
			x="date"
			y="value"
			xScale={scaleBand().paddingInner(0.35).paddingOuter(0.1)}
			yDomain={[0, yMax]}
			padding={{ top: 4, right: 36, bottom: 16, left: 0 }}
			let:xScale
			let:yScale
			let:width
			let:height
		>
			<Svg label={ariaLabel}>
				<!-- The comfort band — a soft home, not a rule. -->
				<rect
					x="0"
					width={Math.max(0, width)}
					y={yScale(band.max ?? yMax)}
					height={Math.max(0, yScale(band.min) - yScale(band.max ?? yMax))}
					fill={color}
					opacity="0.1"
					rx="3"
				/>
				{#if band.target != null}
					<line
						x1="0"
						x2={width}
						y1={yScale(band.target)}
						y2={yScale(band.target)}
						stroke={color}
						stroke-width="1"
						stroke-dasharray="3 3"
						opacity="0.5"
					/>
				{/if}

				{#each data as d (d.date)}
					{@const x = xScale(d.date) ?? 0}
					{@const y = yScale(d.value)}
					{@const h = Math.max(2, height - y)}
					{#if inBand(d.value)}
						<rect
							{x}
							{y}
							width={xScale.bandwidth()}
							height={h}
							fill={color}
							opacity="0.85"
							rx="2.5"
						/>
					{:else}
						<!-- Out of band: hollow, same color — quieter, never red. -->
						<rect
							x={x + 0.75}
							y={y + 0.75}
							width={Math.max(1, xScale.bandwidth() - 1.5)}
							height={Math.max(2, h - 1.5)}
							fill="none"
							stroke={color}
							stroke-width="1.5"
							opacity="0.55"
							rx="2.5"
						/>
					{/if}
				{/each}

				<!-- Band edges, right rail. -->
				<text
					x={width + 5}
					y={yScale(band.min) + 3}
					class="fill-muted-foreground text-[9px] tabular-nums">{fmt(band.min)}</text
				>
				{#if band.max != null}
					<text
						x={width + 5}
						y={yScale(band.max) + 3}
						class="fill-muted-foreground text-[9px] tabular-nums">{fmt(band.max)}</text
					>
				{/if}

				<!-- First/last cycle, bottom rail. -->
				<text x="0" y={height + 12} class="fill-muted-foreground text-[9px]"
					>{dayLabel(data[0].date)}</text
				>
				{#if data.length > 1}
					<text x={width} y={height + 12} text-anchor="end" class="fill-muted-foreground text-[9px]"
						>{dayLabel(data[data.length - 1].date)}</text
					>
				{/if}
			</Svg>
		</LayerCake>
	{/if}
</div>
