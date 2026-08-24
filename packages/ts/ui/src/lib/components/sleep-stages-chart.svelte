<script lang="ts">
	import { LayerCake, Svg } from 'layercake';
	import { scaleBand } from 'd3-scale';
	import { max } from 'd3-array';
	import { formatCalendarDate } from '@pendi/types';
	import { cn } from '$lib/utils.js';

	/**
	 * Nights against the sleep band — stage-detailed where the device recorded
	 * stages (deep at the base, then light/core, then REM, with the in-night
	 * awake time as a hollow cap), a single solid bar where it didn't (phone-
	 * only nights know the total, not the shape). Same tone rules as the other
	 * charts: the band is a soft home, nothing renders red.
	 */
	export interface NightDatum {
		date: string;
		asleepMin: number;
		deepMin?: number;
		remMin?: number;
		lightMin?: number;
		awakeMin?: number;
	}

	let {
		data,
		band,
		today,
		marked,
		onSelect,
		ariaLabel,
		class: className
	}: {
		/** One night per local day, oldest first, ≤ ~14. */
		data: NightDatum[];
		band: { min: number; max?: number; target?: number };
		today?: string;
		marked?: string;
		onSelect?: (date: string) => void;
		ariaLabel: string;
		class?: string;
	} = $props();

	// Stage palette — the rest-violet family, darkest where sleep is deepest;
	// awake is a warm outlier so interruptions read at a glance.
	const STAGE = {
		deep: 'oklch(0.45 0.11 290)',
		light: 'oklch(0.66 0.08 290)',
		rem: 'oklch(0.62 0.13 325)',
		awake: 'oklch(0.78 0.1 70)'
	} as const;
	const LEGEND: { key: keyof typeof STAGE; label: string }[] = [
		{ key: 'deep', label: 'deep' },
		{ key: 'light', label: 'core' },
		{ key: 'rem', label: 'REM' },
		{ key: 'awake', label: 'awake' }
	];

	const staged = (d: NightDatum): boolean => d.deepMin != null;
	const topOf = (d: NightDatum): number => d.asleepMin + (d.awakeMin ?? 0);
	const yMax = $derived(
		Math.max((max(data, topOf) ?? 0) * 1.08, (band.max ?? band.target ?? band.min) * 1.15, 360)
	);
	const fmt = (m: number): string => `${Math.round(m / 30) / 2}h`;

	const dayLabel = (iso: string): string => formatCalendarDate(iso);
	const anyStaged = $derived(data.some(staged));

	// The chart's own box, measured. LayerCake derives the plot from the container
	// minus padding, so mounting inside a hidden ancestor — an inactive
	// `Tabs.Content` keeps its panel mounted — makes that `0 - 4 - 16 = -20`: it
	// warns about the container, and every mark inherits nonsense geometry. Waiting
	// for a real box is also what makes a chart nobody is looking at cost nothing.
	// The binding is a ResizeObserver, so becoming visible mounts it.
	let boxW = $state(0);
	let boxH = $state(0);
</script>

<div class={cn('w-full', className)}>
	<div class="h-28 w-full" bind:clientWidth={boxW} bind:clientHeight={boxH}>
		{#if data.length > 0 && boxW > 0 && boxH > 0}
			<LayerCake
				{data}
				x="date"
				y="asleepMin"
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
						fill={STAGE.light}
						opacity="0.12"
						rx="3"
					/>
					{#if band.target != null}
						<line
							x1="0"
							x2={width}
							y1={yScale(band.target)}
							y2={yScale(band.target)}
							stroke={STAGE.light}
							stroke-width="1"
							stroke-dasharray="3 3"
							opacity="0.55"
						/>
					{/if}

					{#each data as d (d.date)}
						{@const x = xScale(d.date) ?? 0}
						{@const w = xScale.bandwidth()}
						{@const isMarked = (marked ?? today) != null && d.date === (marked ?? today)}
						{#if staged(d)}
							<!-- Stage stack: deep grounds the night, light/core carries
							     it, REM crowns it; awake sits hollow on top. -->
							{@const segs = [
								{ v: d.deepMin ?? 0, c: STAGE.deep, l: 'deep' },
								{ v: d.lightMin ?? 0, c: STAGE.light, l: 'core' },
								{ v: d.remMin ?? 0, c: STAGE.rem, l: 'REM' }
							]}
							{#each segs as seg, i (seg.l)}
								{@const below = segs.slice(0, i).reduce((n, s) => n + s.v, 0)}
								{#if seg.v > 0}
									<rect
										{x}
										y={yScale(below + seg.v)}
										width={w}
										height={Math.max(1, yScale(below) - yScale(below + seg.v))}
										fill={seg.c}
										opacity={isMarked ? 1 : 0.8}
									>
										<title>{seg.l}: {fmt(seg.v)}</title>
									</rect>
								{/if}
							{/each}
							{#if (d.awakeMin ?? 0) > 2}
								<rect
									x={x + 0.75}
									y={yScale(topOf(d)) + 0.75}
									width={Math.max(1, w - 1.5)}
									height={Math.max(1.5, yScale(d.asleepMin) - yScale(topOf(d)) - 1.5)}
									fill="none"
									stroke={STAGE.awake}
									stroke-width="1.25"
									opacity={isMarked ? 0.95 : 0.65}
									rx="1.5"
								>
									<title>awake: {fmt(d.awakeMin ?? 0)}</title>
								</rect>
							{/if}
						{:else}
							<!-- No stage data (phone-only night): the honest single bar. -->
							<rect
								{x}
								y={yScale(d.asleepMin)}
								width={w}
								height={Math.max(2, height - yScale(d.asleepMin))}
								fill={STAGE.light}
								opacity={isMarked ? 1 : 0.7}
								rx="2.5"
							>
								<title>asleep: {fmt(d.asleepMin)} (no stage data)</title>
							</rect>
						{/if}
						{#if isMarked}
							<circle
								cx={x + w / 2}
								cy={Math.max(4, yScale(topOf(d)) - 5)}
								r="1.75"
								fill={STAGE.rem}
							/>
						{/if}
						{#if onSelect}
							<rect
								{x}
								y="0"
								width={w}
								{height}
								fill="transparent"
								role="button"
								tabindex="0"
								aria-label="{dayLabel(d.date)}: {fmt(d.asleepMin)} asleep — open the day's detail"
								class="cursor-pointer focus:outline-none"
								onclick={() => onSelect?.(d.date)}
								onkeydown={(e) => {
									if (e.key === 'Enter' || e.key === ' ') {
										e.preventDefault();
										onSelect?.(d.date);
									}
								}}
							/>
						{/if}
					{/each}

					{#if band.min > 0}
						<text
							x={width + 5}
							y={yScale(band.min) + 3}
							class="fill-muted-foreground text-[9px] tabular-nums">{fmt(band.min)}</text
						>
					{/if}
					{#if band.max != null}
						<text
							x={width + 5}
							y={yScale(band.max) + 3}
							class="fill-muted-foreground text-[9px] tabular-nums">{fmt(band.max)}</text
						>
					{/if}
					<text x="0" y={height + 12} class="fill-muted-foreground text-[9px]"
						>{dayLabel(data[0].date)}</text
					>
					{#if data.length > 1}
						{@const last = data[data.length - 1]}
						<text
							x={width}
							y={height + 12}
							text-anchor="end"
							class={last.date === today
								? 'fill-foreground text-[9px] font-medium'
								: 'fill-muted-foreground text-[9px]'}
							>{last.date === today ? 'Today' : dayLabel(last.date)}</text
						>
					{/if}
				</Svg>
			</LayerCake>
		{/if}
	</div>
	{#if anyStaged}
		<p class="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-muted-foreground">
			{#each LEGEND as item (item.key)}
				<span class="inline-flex items-center gap-1">
					<span
						class="size-1.5 rounded-full"
						style="background: {STAGE[item.key]}"
						aria-hidden="true"
					></span>{item.label}
				</span>
			{/each}
		</p>
	{/if}
</div>
