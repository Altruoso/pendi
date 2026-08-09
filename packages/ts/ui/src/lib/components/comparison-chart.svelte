<script lang="ts" module>
	/**
	 * One member's numbers, already resolved for display. Mirrors
	 * `ComparisonMemberSeries` from `@pendi/types` with the user turned into a
	 * name the chart can print — resolving `userId` to a person is the
	 * consumer's job, not a presentational component's.
	 */
	export type ComparisonChartSeries = {
		userId: string;
		/** Display name, already resolved ("You", "Sam"). */
		label: string;
		/** Any CSS colour. Omitted, the component assigns one by position. */
		color?: string;
		/** Local ISO day → that day's value. An ABSENT day is un-logged, never a
		 *  measured zero, and is drawn as a break in the line. */
		counts: Record<string, number>;
		/** Their ordinary day — the median of their positive days. 0 means
		 *  "nothing to say yet", not "a typical day of zero". */
		typical: number;
		total: number;
		/** Their `typical` sits above `band.axisMax`, so they are drawn ONCE as an
		 *  off-scale series instead of rescaling everyone else. A drawing
		 *  instruction, never a verdict about a person. */
		aboveAxis: boolean;
	};
</script>

<script lang="ts">
	import { LayerCake, Svg } from 'layercake';
	import { scaleLinear } from 'd3-scale';
	import { SvelteSet } from 'svelte/reactivity';
	import {
		formatCalendarDate,
		type ComparisonBand,
		type ComparisonOutlierPoint
	} from '@pendi/types';
	import {
		dayTicks,
		describeChart,
		enumerateDays,
		paletteColor,
		routeOutliers,
		stackLabels,
		toSegments
	} from '$lib/internal/comparison-plot.js';
	import { cn } from '$lib/utils.js';

	/**
	 * A metric several friends watch together, drawn so that everybody's
	 * ordinary day stays legible.
	 *
	 * **The axis tops out at `band.axisMax`, never at the largest value.** That
	 * is the whole point: one person's enormous Saturday must not squash four
	 * people's twelve into the floor of the chart. Anything past the ceiling is
	 * drawn APART rather than by stretching the picture to meet it, and there
	 * are exactly two ways that happens:
	 *
	 *  - A member whose `aboveAxis` is true gets ONE rail above the plot,
	 *    labelled with their real number. Not one badge per day — someone
	 *    logging twenty among people logging twelve is having their ordinary
	 *    days, higher up, and thirty "beyond the chart" markers aimed at one
	 *    person is scorekeeping dressed as chart furniture.
	 *  - A single unusual day from someone whose ordinary day DOES fit gets a
	 *    per-day marker, pinned at the top edge with its real value printed. The
	 *    number is never hidden; it is just not allowed to set the scale.
	 *
	 * Nobody is ranked. The legend keeps the order it was given, never sorts by
	 * value, and there is no "behind" state to derive — the wire deliberately
	 * carries a high-side flag and no low-side one. A member who logs less gets
	 * a shorter line, which is the whole of what the data says.
	 *
	 * Purely presentational: series in, paths out. No store, no fetching.
	 */
	let {
		series,
		band,
		outlierPoints = [],
		from,
		to,
		unit,
		target,
		ariaLabel,
		class: className
	}: {
		/** Accepted members with a bound tracker, in the order they should be
		 *  listed. Order is never re-derived from the values. */
		series: ComparisonChartSeries[];
		/** The group's shape, computed server-side by `robustBand`. The chart
		 *  never recomputes it — not even when members are toggled off. */
		band: ComparisonBand;
		/** Days above `band.axisMax`, routed into off-scale rails and per-day
		 *  markers by `routeOutliers`. Never iterated flat. */
		outlierPoints?: ComparisonOutlierPoint[];
		/** Inclusive ISO day the window starts on. */
		from: string;
		/** Inclusive ISO day it ends on. */
		to: string;
		/** "glasses", "min" — labels the numbers. */
		unit?: string;
		/** The group's shared daily intention, drawn as a dashed line. Never a
		 *  threshold anyone fails. */
		target?: number;
		ariaLabel: string;
		/**
		 * Sizes the PLOT, not the whole component — the legend always grows
		 * underneath it at its natural height.
		 *
		 * That split is the only one that works for both callers. A compact card
		 * wants a 4rem plot and the full view wants 14rem, but each still needs a
		 * legible legend below: putting the class on the outer column instead made
		 * `h-16` a 4rem budget for plot AND legend, and since the plot's only
		 * content is an absolutely-positioned `<svg>` its min-content height is
		 * zero, so it shrank to a few pixels behind its own axis labels while the
		 * legend held its line. `h-56` on the full view lost about 30px the same
		 * way. Pass a height; the component adds the legend to it.
		 */
		class?: string;
	} = $props();

	/** Members the reader has toggled off. Only what is DRAWN changes — the band
	 *  arrived computed and is never re-derived from who is visible. */
	const hiddenIds = new SvelteSet<string>();
	const toggle = (userId: string) => {
		if (hiddenIds.has(userId)) hiddenIds.delete(userId);
		else hiddenIds.add(userId);
	};

	const days = $derived(enumerateDays(from, to));
	const dayCount = $derived(days.length);

	// The server promises `axisMax` is non-zero and never below `target`; the
	// floor here rescues a payload that broke that promise rather than dividing
	// by zero or drawing the goal line off the top of the chart.
	const axisMax = $derived(Math.max(band.axisMax, target ?? 0, 1));

	/** Colour is fixed to the member, by their position in the FULL list — so
	 *  toggling somebody off never repaints the people still on screen. */
	const colorOf = $derived(
		new Map(series.map((s, i) => [s.userId, s.color ?? paletteColor(i)] as const))
	);

	const visible = $derived(series.filter((s) => !hiddenIds.has(s.userId)));
	const routed = $derived(routeOutliers(visible, outlierPoints));

	/** Only markers for days inside the window, carrying their member's colour. */
	const markers = $derived(
		routed.dayMarkers
			.map((p) => ({
				...p,
				x: days.indexOf(p.day),
				label: series.find((s) => s.userId === p.userId)?.label ?? ''
			}))
			.filter((p) => p.x >= 0)
	);
	// Stacked so two unusual days close together never overprint each other.
	const placedMarkers = $derived(stackLabels(markers, (m) => m.x, Math.max(1, dayCount / 9)));
	const markerRows = $derived(placedMarkers.reduce((n, p) => Math.max(n, p.row + 1), 0));

	const railBand = $derived(routed.offScale.length * 16);
	const markerBand = $derived(markerRows * 13);
	const padTop = $derived(10 + markerBand + railBand);

	const anyLogged = $derived(
		series.some((s) => Object.values(s.counts).some((v) => Number.isFinite(v) && v > 0))
	);
	const allHidden = $derived(series.length > 0 && visible.length === 0);

	const u = $derived(unit ? ` ${unit}` : '');
	const fmt = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(1));

	// `memberCount` is what lets the empty case tell "all toggled off" apart from
	// "nobody here", so the accessible name never contradicts the visible overlay.
	const description = $derived(
		describeChart({
			members: visible,
			memberCount: series.length,
			band: { low: band.low, high: band.high },
			unit,
			target,
			dayCount
		})
	);

	// Two points at the domain corners: the scales are set explicitly below, and
	// LayerCake only needs something to hand its accessors.
	const frame = $derived([
		{ x: 0, y: 0 },
		{ x: Math.max(1, dayCount - 1), y: axisMax }
	]);
	const xDomain = $derived<[number, number]>(dayCount > 1 ? [0, dayCount - 1] : [-0.5, 0.5]);
	const ticks = $derived(dayTicks(dayCount));
</script>

<div class="flex flex-col gap-3" role="group" aria-label={ariaLabel}>
	{#if series.length === 0}
		<!-- Nobody has bound a tracker yet. The common first state of a brand-new
		     comparison, and not a failure — so it says what happens next. Picking
		     a tracker is the whole condition: a member who has bound one but
		     logged nothing still arrives in `series`, so this must not promise
		     that a day has to be logged first. -->
		<div
			class={cn(
				'border-border/70 text-muted-foreground flex h-56 w-full items-center justify-center rounded-xl border border-dashed px-6 text-center text-sm',
				className
			)}
		>
			Nothing here yet — as soon as someone picks a tracker, they show up.
		</div>
	{:else}
		<!-- The plot owns its height; the legend grows underneath it. `class` is
		     the caller's say over that height (tailwind-merge lets their `h-*`
		     beat the default), so an empty comparison and a drawn one occupy the
		     same box on whichever surface asked. -->
		<div class={cn('relative h-56 w-full', className)}>
			<LayerCake
				data={frame}
				x="x"
				y="y"
				xScale={scaleLinear()}
				{xDomain}
				yScale={scaleLinear()}
				yDomain={[0, axisMax]}
				padding={{ top: padTop, right: 34, bottom: 17, left: 0 }}
				let:xScale
				let:yScale
				let:width
				let:height
			>
				<Svg label={description}>
					<!-- The group's ordinary range: a soft home, not a target and not a
					     pass/fail line. Neutral on purpose — the band belongs to
					     everybody, so it never wears one member's colour. -->
					{#if band.high > band.low}
						{@const top = yScale(Math.min(band.high, axisMax))}
						<rect
							x="0"
							y={top}
							width={Math.max(0, width)}
							height={Math.max(0, yScale(band.low) - top)}
							class="fill-muted-foreground"
							opacity="0.13"
							rx="4"
						/>
					{/if}

					<!-- A quiet reference, deliberately unlabelled: the middle of what
					     most people log, not a mark to hit. -->
					{#if band.center > 0 && band.center <= axisMax}
						<line
							x1="0"
							x2={width}
							y1={yScale(band.center)}
							y2={yScale(band.center)}
							class="stroke-muted-foreground"
							stroke-width="1"
							stroke-dasharray="2 4"
							opacity="0.35"
						/>
					{/if}

					<!-- The shared intention. Labelled so it can't be mistaken for the
					     band's centre, and neutral so it belongs to no one member. -->
					{#if target != null && target <= axisMax}
						{@const ty = yScale(target)}
						<line
							x1="0"
							x2={width}
							y1={ty}
							y2={ty}
							class="stroke-muted-foreground"
							stroke-width="1"
							stroke-dasharray="5 4"
							opacity="0.6"
						/>
						<text x="2" y={ty - 4} class="fill-muted-foreground text-[9px]">
							goal {fmt(target)}{u}
						</text>
					{/if}

					<!-- Each member's days. One path per contiguous run, so an un-logged
					     day is a break in the line and never a dive to zero. -->
					{#each visible as member (member.userId)}
						{@const color = colorOf.get(member.userId)}
						{@const segments = member.aboveAxis ? [] : toSegments(member.counts, days, axisMax)}
						<g class="transition-opacity duration-200 motion-reduce:transition-none">
							{#each segments as run, i (i)}
								{#if run.length > 1}
									<path
										d={run.map((p, j) => `${j ? 'L' : 'M'}${xScale(p.x)},${yScale(p.y)}`).join(' ')}
										fill="none"
										stroke={color}
										stroke-width="2"
										stroke-linecap="round"
										stroke-linejoin="round"
										opacity="0.9"
									/>
								{:else}
									<!-- A lone logged day still shows up, rather than vanishing
									     for want of a second point to draw a line to. -->
									<circle cx={xScale(run[0].x)} cy={yScale(run[0].y)} r="2.6" fill={color} />
								{/if}
							{/each}
						</g>
					{/each}

					<!-- One unusual day from someone whose ordinary day fits on this
					     axis: pinned at the ceiling with its real number printed. The
					     value is never hidden — it just doesn't get to set the scale. -->
					{#each placedMarkers as placed (placed.item.userId + placed.item.day)}
						{@const m = placed.item}
						{@const mx = xScale(m.x)}
						{@const color = colorOf.get(m.userId)}
						<g>
							<title>
								{m.label} logged {fmt(m.value)}{u} on {formatCalendarDate(m.day)} — above what this chart
								draws
							</title>
							<path
								d={`M${mx - 4},3 L${mx},-2 L${mx + 4},3`}
								fill="none"
								stroke={color}
								stroke-width="1.75"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
							<text
								x={mx}
								y={-(6 + placed.row * 13)}
								text-anchor="middle"
								class="fill-muted-foreground text-[9px] tabular-nums">{fmt(m.value)}</text
							>
						</g>
					{/each}

					<!-- A member whose ordinary day is above the ceiling: ONE rail,
					     drawn once, carrying their real number. Their per-day series is
					     deliberately not plotted — it cannot go on this axis without
					     rescaling everyone else, which is the thing this chart exists to
					     avoid. This IS a summary: their day-to-day shape is not drawn and
					     their individual daily values are dropped by `routeOutliers`. What
					     survives is their typical and their total, in the legend, which is
					     the trade the rail is making rather than something it avoids. -->
					{#each routed.offScale as off, i (off.userId)}
						{@const member = series.find((s) => s.userId === off.userId)}
						{@const railY = -(markerBand + 8 + i * 16)}
						<g>
							<title>
								{member?.label} logs more than this chart shows — typically {fmt(off.typical)}{u} a day
							</title>
							<line
								x1="0"
								x2={width}
								y1={railY}
								y2={railY}
								stroke={colorOf.get(off.userId)}
								stroke-width="2"
								stroke-dasharray="6 4"
								stroke-linecap="round"
								opacity="0.75"
							/>
							<text x="2" y={railY - 3} class="fill-muted-foreground text-[9px]">
								{member?.label} · typically {fmt(off.typical)}{u} a day, above this chart
							</text>
						</g>
					{/each}

					<!-- Right rail. The top is where the chart stops, not where the
					     data does — the band edges say what "ordinary" was. -->
					<text x={width + 4} y="3" class="fill-muted-foreground text-[9px] tabular-nums"
						>{fmt(axisMax)}</text
					>
					{#if band.high > 0 && yScale(band.high) - yScale(axisMax) >= 11}
						<text
							x={width + 4}
							y={yScale(band.high) + 3}
							class="fill-muted-foreground text-[9px] tabular-nums">{fmt(band.high)}</text
						>
					{/if}
					{#if band.low > 0 && yScale(band.low) - yScale(band.high) >= 11}
						<text
							x={width + 4}
							y={yScale(band.low) + 3}
							class="fill-muted-foreground text-[9px] tabular-nums">{fmt(band.low)}</text
						>
					{/if}

					<!-- Day rail. -->
					{#each ticks as t (t)}
						<text
							x={xScale(t)}
							y={height + 13}
							text-anchor={t === 0 ? 'start' : t === dayCount - 1 ? 'end' : 'middle'}
							class="fill-muted-foreground text-[9px]">{formatCalendarDate(days[t])}</text
						>
					{/each}
				</Svg>
			</LayerCake>

			{#if allHidden}
				<div
					class="text-muted-foreground pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center text-xs"
				>
					Everyone's tucked away — pick a name below to bring them back.
				</div>
			{:else if !anyLogged}
				<div
					class="text-muted-foreground pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center text-xs"
				>
					No days logged in this window yet — the lines start as soon as anyone does.
				</div>
			{/if}
		</div>

		<!-- Legend. Kept in the order it was given: no ranking, no sorting by
		     value, and each entry carries the member's own real numbers. -->
		<ul class="flex flex-wrap gap-x-4 gap-y-1.5">
			{#each series as member (member.userId)}
				{@const isHidden = hiddenIds.has(member.userId)}
				<li>
					<button
						type="button"
						aria-pressed={!isHidden}
						onclick={() => toggle(member.userId)}
						class="focus-visible:ring-ring inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 text-[11px] transition-opacity duration-200 focus-visible:ring-2 focus-visible:outline-none motion-reduce:transition-none {isHidden
							? 'opacity-45'
							: ''}"
					>
						<span
							class="size-2 shrink-0 rounded-full"
							style="background:{isHidden
								? 'transparent'
								: colorOf.get(member.userId)};box-shadow:inset 0 0 0 1.5px {colorOf.get(
								member.userId
							)}"
						></span>
						<span class="text-foreground font-medium">{member.label}</span>
						<span class="text-muted-foreground tabular-nums">
							{#if member.typical > 0}
								typically {fmt(member.typical)}{u} · {fmt(member.total)}{u} in all
							{:else}
								nothing logged yet
							{/if}
						</span>
						{#if member.aboveAxis}
							<span class="text-muted-foreground">· above this chart</span>
						{/if}
						<span class="sr-only">{isHidden ? '(hidden — show)' : '(shown — hide)'}</span>
					</button>
				</li>
			{/each}
		</ul>

		{#if series.length === 1}
			<!-- One person bound so far. Warm, and about what happens next. -->
			<p class="text-muted-foreground text-[11px]">
				Just you so far — the rest fills in as everyone picks a tracker.
			</p>
		{/if}
	{/if}
</div>
