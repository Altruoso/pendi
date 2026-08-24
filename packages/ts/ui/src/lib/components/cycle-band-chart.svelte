<script lang="ts">
	import { LayerCake, Svg } from 'layercake';
	import { scaleBand } from 'd3-scale';
	import { max } from 'd3-array';
	import { formatCalendarDate } from '@pendi/types';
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
		color = 'var(--kind-rest-mark)',
		today,
		marked,
		mode = 'band',
		aboveOk = false,
		dots,
		dotLabel = 'planned',
		onSelect,
		ariaLabel,
		class: className
	}: {
		/** One value (minutes) per cycle, oldest first, ≤ ~14. */
		data: { date: string; value: number }[];
		/** Comfort band in minutes; `max` omitted → open-topped (a floor). */
		band: { min: number; max?: number; target?: number };
		unit?: 'h' | 'min';
		/** Any CSS color, but it is drawn as a MARK: the bars carry their meaning
		 *  alone, so this owes 3:1 against the surface and takes a member of the
		 *  `-mark` family — `var(--kind-*-mark)`, `var(--leisure-mark)`,
		 *  `var(--mind-mark)` — never the raw hue beside it, which is tuned as a
		 *  block tint to sit UNDER text and falls short of that floor for four of
		 *  the six kinds. Every caller passes one; see DESIGN.md § "Accent
		 *  presets". */
		color?: string;
		/** ISO date to mark as today — drives the "Today" label on the rail. */
		today?: string;
		/** ISO date whose bar carries the dot + emphasis (the donut's selected
		 *  cycle). Defaults to `today`; a date outside the data marks nothing. */
		marked?: string;
		/** 'band' = a shaded comfort zone; 'ceiling' = just a dashed max line
		 *  (for obligations — under it is simply fine, no zone to be "in"). */
		mode?: 'band' | 'ceiling';
		/** Values above the band still render solid (you-time: above is never
		 *  a problem, only an invitation). */
		aboveOk?: boolean;
		/** A second, dot-rendered series on the same scale (movement: the plan's
		 *  committed minutes while the bars carry what the device recorded).
		 *  Each dot sits exactly at its value — above, under, or inside the
		 *  band; the reading belongs to the user. */
		dots?: { date: string; value: number }[];
		/** Tooltip word for the dot series. */
		dotLabel?: string;
		/** Tapping a column hands back its date — the page opens the "how this
		 *  day holds it" detail. Omit and columns stay inert. */
		onSelect?: (date: string) => void;
		ariaLabel: string;
		class?: string;
	} = $props();

	const yMax = $derived(
		Math.max(
			(max(data, (d) => d.value) ?? 0) * 1.1,
			(max(dots ?? [], (d) => d.value) ?? 0) * 1.1,
			(band.max ?? band.target ?? band.min) * 1.2,
			60
		)
	);
	const inBand = (v: number): boolean => {
		if (mode === 'ceiling') return band.max == null || v <= band.max;
		if (v < band.min) return false;
		if (band.max != null && v > band.max && !aboveOk) return false;
		return true;
	};
	const fmt = (m: number): string => (unit === 'h' ? `${Math.round(m / 30) / 2}h` : `${m}m`);

	const dayLabel = (iso: string): string => formatCalendarDate(iso);

	// The chart's own box, measured. LayerCake derives the plot from the container
	// minus padding, so mounting inside a hidden ancestor — an inactive
	// `Tabs.Content` keeps its panel mounted — makes that `0 - 4 - 16 = -20`: it
	// warns about the container, and every mark inherits nonsense geometry. Waiting
	// for a real box is also what makes a chart nobody is looking at cost nothing.
	// The binding is a ResizeObserver, so becoming visible mounts it.
	let boxW = $state(0);
	let boxH = $state(0);
</script>

<div class={cn('h-28 w-full', className)} bind:clientWidth={boxW} bind:clientHeight={boxH}>
	{#if data.length > 0 && boxW > 0 && boxH > 0}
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
				{#if mode === 'band'}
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
				{:else if band.max != null}
					<!-- Ceiling mode: just the line — under it is simply fine. -->
					<line
						x1="0"
						x2={width}
						y1={yScale(band.max)}
						y2={yScale(band.max)}
						stroke={color}
						stroke-width="1"
						stroke-dasharray="4 4"
						opacity="0.45"
					/>
				{/if}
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
					{@const isToday = (marked ?? today) != null && d.date === (marked ?? today)}
					{#if d.value <= 0}
						<!-- A free day, by the user's own schedule — it just rests. -->
						<rect
							{x}
							y={height - 2}
							width={xScale.bandwidth()}
							height="2"
							rx="1"
							fill={color}
							opacity={isToday ? 0.55 : 0.3}
						/>
					{:else if inBand(d.value)}
						<rect
							{x}
							{y}
							width={xScale.bandwidth()}
							height={h}
							fill={color}
							opacity={isToday ? 1 : 0.75}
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
							stroke-width={isToday ? 2 : 1.5}
							opacity={isToday ? 0.9 : 0.5}
							rx="2.5"
						/>
					{/if}
					{#if isToday}
						<!-- Today's pin — a quiet dot floating just above the bar. -->
						<circle cx={x + xScale.bandwidth() / 2} cy={Math.max(4, y - 5)} r="1.75" fill={color} />
					{/if}
					{#if onSelect}
						<!-- Full-height hit target: columns are easy to tap, bars stay slim. -->
						<rect
							{x}
							y="0"
							width={xScale.bandwidth()}
							{height}
							fill="transparent"
							role="button"
							tabindex="0"
							aria-label="{dayLabel(d.date)}: {fmt(d.value)} — open the day's detail"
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

				<!-- Band edges, right rail (a floor of 0 goes without saying). -->
				{#if dots}
					{#each dots as d (d.date)}
						{@const dx = xScale(d.date)}
						{#if dx != null && d.value > 0}
							<!-- The committed value, as a quiet hollow dot at exactly its
							     height — above, under, or inside the zone; no verdict. -->
							<circle
								cx={dx + xScale.bandwidth() / 2}
								cy={yScale(d.value)}
								r="2.4"
								class="fill-background"
								stroke={color}
								stroke-width="1.5"
								opacity="0.95"
							>
								<title>{dotLabel}: {fmt(d.value)}</title>
							</circle>
						{/if}
					{/each}
				{/if}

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

				<!-- First/last cycle, bottom rail. -->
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
