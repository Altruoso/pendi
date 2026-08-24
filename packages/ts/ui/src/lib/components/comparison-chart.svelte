<script lang="ts" module>
	import PlotBox from './plot-box.svelte';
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
		/** An `<img>`-usable URL for this member's photo. ABSENT OR NULL IS
		 *  ORDINARY: the member is drawn with their initials at the same size in
		 *  the same ring. Resolving a `userId` to a picture is the consumer's job,
		 *  exactly as resolving it to a `label` is. */
		avatarUrl?: string | null;
		/** Local ISO day → that day's value. An ABSENT day is un-logged, never a
		 *  measured zero, and is drawn as a bridge rather than a dive to the
		 *  floor. */
		counts: Record<string, number>;
		/** Their ordinary day — the median of their positive days. 0 means
		 *  "nothing to say yet", not "a typical day of zero". */
		typical: number;
		total: number;
		/** Their `typical` sits above `band.axisMax`, so they are drawn ONCE as an
		 *  off-scale series instead of rescaling everyone else. A drawing
		 *  instruction, never a verdict about a person. */
		aboveAxis: boolean;
		/**
		 * The unit THIS member's numbers speak — their own tracker's, resolved
		 * server-side by `memberCriterion`, falling back to the chart's `unit` prop.
		 * Per member because they genuinely differ, and NOTHING anywhere converts
		 * between them: every number printed for a member is in this unit.
		 */
		unit?: string;
		/**
		 * This member's own daily goal, in their own `unit` — the denominator behind
		 * a line drawn in fraction mode. A DRAWING INPUT and never a verdict.
		 *
		 * ABSENT means there is nothing here to be a fraction of, which includes a
		 * goal of ZERO: an abstinence goal is a real thing to have set and cannot be
		 * a denominator.
		 */
		goal?: number;
	};
</script>

<script lang="ts">
	import { Html, LayerCake, Svg } from 'layercake';
	import { scaleLinear } from 'd3-scale';
	import { SvelteSet } from 'svelte/reactivity';
	import {
		formatCalendarDate,
		type ComparisonBand,
		type ComparisonOutlierPoint
	} from '@pendi/types';
	import {
		avatarDiameter,
		dayTicks,
		describeChart,
		enumerateDays,
		fitChrome,
		fitsFaces,
		initials,
		paletteColor,
		placeAvatars,
		resolveAxis,
		routeOutliers,
		stackLabels,
		toTrack
	} from '$lib/internal/comparison-plot.js';
	import * as Avatar from '$lib/components/ui/avatar/index.js';
	import { cn } from '$lib/utils.js';

	/**
	 * A metric several friends watch together, drawn so everybody's ordinary day
	 * stays legible. `docs/COMPARISONS.md` is the doc of record — §"Two axes, and a
	 * percentage is never printed", §"Nothing is paid out for reaching the goal
	 * line" and §"Drawing rules the wire shape cannot enforce" are the refusals
	 * this component implements. The geometry is `internal/comparison-plot.ts`.
	 *
	 * COLOUR NEVER SAYS WHO SOMEBODY IS. The palette repeats past eight members and
	 * several themes put two slots within 30° of hue, so identity is carried by the
	 * face at the end of each line and by the strip that keeps the name attached to
	 * it. A member with no photo gets their initials in the same ring at the same
	 * size — the second channel, not a fallback.
	 *
	 * Purely presentational: series in, paths out. No store, no fetching — a
	 * member's photo arrives as a resolved `avatarUrl`, never a `userId` this
	 * component goes and looks up.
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
		/**
		 * The comparison's PARTICIPANTS — members with a bound tracker — in the
		 * order they should be listed. Order is never re-derived from the values.
		 *
		 * Not everyone in a comparison: a member may join to WATCH, binding
		 * nothing and contributing no series, and the server sends series for
		 * participants only. So this is who the chart draws, and nothing here may
		 * be read as a roll-call of who is in it.
		 */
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
		/**
		 * "glasses", "min" — the comparison's shared unit, and the FALLBACK for a
		 * member who names none of their own. A member's own `unit` always wins:
		 * this labels the axis in value mode, never somebody else's numbers.
		 */
		unit?: string;
		/**
		 * The group's shared daily intention, drawn as a dashed line. Never a
		 * threshold anyone fails.
		 *
		 * VALUE-SPACE ONLY, and ignored entirely in fraction mode — there is no
		 * raw amount that means anything on an axis of goal-fractions, and letting
		 * one through would inflate the axis by whatever the shared number happens
		 * to be. `resolveAxis` is what drops it; see `PlotAxis.target`.
		 */
		target?: number;
		ariaLabel: string;
		/**
		 * Sizes the PLOT, not the whole component — the name strip always grows
		 * underneath it at its natural height, so pass a height and the component
		 * adds the strip to it. Put the class on the outer column instead and the
		 * plot collapses: its only content is an absolutely-positioned `<svg>`, so
		 * its min-content height is zero and the strip takes the budget.
		 *
		 * It also decides whether faces fit IN the plot: a 4rem card has no room for
		 * one, so there they live only in the strip (`avatarDiameter`).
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

	/** Resolved ONCE, from the full `series` and never the visible subset — letting
	 *  the legend flip the axis would hand a value-space band to a fraction-space
	 *  chart the moment somebody hid the one member with no goal. */
	const axis = $derived(resolveAxis({ band, series, target }));
	const axisMax = $derived(axis.axisMax);

	/** Colour is fixed to the member, by their position in the FULL list — so
	 *  toggling somebody off never repaints the people still on screen. */
	const colorOf = $derived(
		new Map(series.map((s, i) => [s.userId, s.color ?? paletteColor(i)] as const))
	);

	const visible = $derived(series.filter((s) => !hiddenIds.has(s.userId)));
	const routed = $derived(routeOutliers(visible, outlierPoints));

	/** A label that actually names something. Blank names nothing, exactly as
	 *  `sameUnit` in `@pendi/types` has it, so a tracker with an empty unit never
	 *  gets handed out as one. */
	const named = (u: string | undefined | null): string | undefined =>
		typeof u === 'string' && u.trim().length > 0 ? u : undefined;

	const sharedUnit = $derived(named(unit));

	/** The unit THIS member's numbers speak — their own, falling back to the
	 *  comparison's shared one, and never converted into it. Every number printed
	 *  about a member goes through here. */
	const suffixOf = (m: { unit?: string }): string => {
		const own = named(m.unit) ?? sharedUnit;
		return own ? ` ${own}` : '';
	};

	/** Only markers for days inside the window, carrying their member's colour
	 *  and — because a day is only a number in the unit it was counted in —
	 *  their own unit rather than the group's. */
	const markers = $derived(
		routed.dayMarkers
			.map((p) => {
				const member = series.find((s) => s.userId === p.userId);
				return {
					...p,
					x: days.indexOf(p.day),
					label: member?.label ?? '',
					unitText: member ? suffixOf(member) : ''
				};
			})
			.filter((p) => p.x >= 0)
	);
	// Stacked so two unusual days close together never overprint each other.
	const placedMarkers = $derived(stackLabels(markers, (m) => m.x, Math.max(1, dayCount / 9)));
	const markerRows = $derived(placedMarkers.reduce((n, p) => Math.max(n, p.row + 1), 0));

	/**
	 * One off-scale rail's slice of the top padding, and the face that rides on
	 * it. Both fixed rather than derived from the in-plot face size: the plot's
	 * height is the container minus this padding, and the face size is chosen
	 * from the plot's height, so letting the rail follow the face would be a
	 * definition that eats its own tail.
	 */
	const RAIL_PITCH = 20;
	const RAIL_FACE = 16;

	/**
	 * The plot box, measured. Needed BEFORE LayerCake, not from inside it: the
	 * rails and the marker numbers are drawn in the top PADDING, so their room
	 * comes out of the plot's own height, and asking for more than the box holds
	 * makes LayerCake hand `yScale` a negative range and quietly invert the axis
	 * into the padding. Measuring here is what lets `fitChrome` refuse.
	 */
	let boxHeight = $state(0);

	const railBand = $derived(routed.offScale.length * RAIL_PITCH);
	const markerBand = $derived(markerRows * 13);
	const chrome = $derived(fitChrome({ boxHeight, railBand, markerBand }));

	/** Each member's line, in the pieces the plot draws separately. An off-scale
	 *  member has no line at all — they are their rail.
	 *
	 *  A member CAN reach here in fraction mode with NO goal: `resolveAxis` gives a
	 *  vote only to members it can draw, so somebody with no days cannot veto the
	 *  mode. `toTrack` divides by 1 rather than by `undefined` for them — a NaN
	 *  would reach a path `d` and render as nothing at all, with no error to find
	 *  it by. They have no days either, so the honest answer and the guarded one
	 *  agree: an empty track. */
	const trackOf = $derived(
		new Map(
			visible
				.filter((s) => !s.aboveAxis)
				.map(
					(s) =>
						[
							s.userId,
							toTrack(s.counts, days, axisMax, axis.fraction ? s.goal : undefined)
						] as const
				)
		)
	);

	/** Where each face wants to sit, in DAY/VALUE space — the pixels come from
	 *  the scales inside the plot. A member who has logged nothing has no line
	 *  end to sit on, so they appear only in the strip. */
	const faceAnchors = $derived(
		visible
			.filter((s) => !s.aboveAxis)
			.map((s) => ({ userId: s.userId, last: trackOf.get(s.userId)?.last ?? null }))
			.flatMap((s) => (s.last ? [{ userId: s.userId, x: s.last.x, y: s.last.y }] : []))
	);

	const anyLogged = $derived(
		series.some((s) => Object.values(s.counts).some((v) => Number.isFinite(v) && v > 0))
	);
	const allHidden = $derived(series.length > 0 && visible.length === 0);

	/** The comparison's shared unit, for the things that belong to the GROUP —
	 *  the axis rail, the band edges, the shared goal line. Never for one
	 *  member's numbers; `suffixOf` is what those go through. */
	const u = $derived(sharedUnit ? ` ${sharedUnit}` : '');
	const fmt = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(1));

	/**
	 * One member's own numbers, raw and in their own unit on either axis. A
	 * `typical` of 0 means "nothing to say yet" rather than "a typical day of
	 * zero", and is said that way.
	 *
	 * Their goal is named only in fraction mode, where the chart is actually
	 * drawn against it — and only once they have days to measure, because
	 * attaching a goal to somebody who has logged nothing turns an absence into a
	 * shortfall. It is stated as the amount it is ("goal 12 cups a day"), never
	 * as how much of it they have reached.
	 */
	const numbersOf = (m: ComparisonChartSeries): string => {
		if (m.typical <= 0) return 'nothing logged yet';
		const mu = suffixOf(m);
		const goal = axis.fraction && m.goal != null ? `, goal ${fmt(m.goal)}${mu} a day` : '';
		return `typically ${fmt(m.typical)}${mu} a day, ${fmt(m.total)}${mu} in all${goal}`;
	};

	/** The same numbers with the member's name on the front — what pointing at
	 *  their face, on the plot or in the strip, tells you. */
	const summaryOf = (m: ComparisonChartSeries): string =>
		`${m.label} — ${numbersOf(m)}${m.aboveAxis ? ', above what this chart draws' : ''}`;

	// `memberCount` is what lets the empty case tell "all toggled off" apart from
	// "nobody here", so the accessible name never contradicts the visible overlay.
	// The band and the shared goal are passed only where the chart draws them, so
	// the description and the picture always describe the same chart.
	const description = $derived(
		describeChart({
			members: visible,
			memberCount: series.length,
			band: axis.bandDrawable ? { low: band.low, high: band.high } : undefined,
			unit: sharedUnit,
			target: axis.target ?? undefined,
			dayCount,
			fraction: axis.fraction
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

<!--
	One member's face, at whatever size the caller has room for.

	The photo and the initials are the SAME object — same diameter, same ring in
	the member's colour — because a member with no photo is not a member drawn
	worse. The glyph takes the foreground ink rather than the member's colour:
	the palette runs from `oklch(0.48 …)` on High contrast to `oklch(0.77 …)` on
	Umber, so no single choice of text colour clears contrast against every
	theme's card. The ring carries the colour, the glyph carries the legibility,
	and the name beside it in the strip carries the identity.
-->
{#snippet memberFace(member: ComparisonChartSeries, size: number)}
	<Avatar.Root
		class="bg-card shrink-0"
		style="width:{size}px;height:{size}px;box-shadow:0 0 0 2px {colorOf.get(member.userId)}"
	>
		{#if member.avatarUrl}
			<Avatar.Image src={member.avatarUrl} alt="" class="object-cover" />
		{/if}
		<Avatar.Fallback
			class="bg-card text-foreground font-semibold"
			style="font-size:{Math.max(8, Math.round(size * 0.42))}px"
		>
			{initials(member.label)}
		</Avatar.Fallback>
	</Avatar.Root>
{/snippet}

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
		<!-- The plot owns its height; the strip grows underneath it. `class` is
		     the caller's say over that height (tailwind-merge lets their `h-*`
		     beat the default), so an empty comparison and a drawn one occupy the
		     same box on whichever surface asked. -->
		<PlotBox class={cn('relative h-56 w-full', className)} bind:boxHeight>
			<LayerCake
				data={frame}
				x="x"
				y="y"
				xScale={scaleLinear()}
				{xDomain}
				yScale={scaleLinear()}
				yDomain={[0, axisMax]}
				padding={{ top: chrome.padTop, right: 34, bottom: chrome.padBottom, left: 0 }}
				let:xScale
				let:yScale
				let:width
				let:height
			>
				<!-- Sized and placed once, here, because both layers need the answer:
				     the SVG draws the leader line back to the point a crowded face was
				     moved off, and the HTML layer draws the face itself. `height` is
				     the plot after padding, which is exactly the room a face has, and
				     `placeAvatars` is given the box so no face can leave it. -->
				{@const faceSize = avatarDiameter(height, faceAnchors.length)}
				{@const faces = placeAvatars(
					faceAnchors.map((a) => ({ userId: a.userId, x: xScale(a.x), y: yScale(a.y) })),
					{ width, height, size: faceSize }
				)}
				<!-- Whether a rail can carry a face is a question about the PLOT's
				     height alone. It must not follow `faceSize`, which is 0 whenever
				     nothing is anchored in the plot: a comparison where everyone is
				     off-scale would otherwise lose the faces off its only rails. -->
				{@const railFaces = chrome.bands && fitsFaces(height)}
				<Svg label={description}>
					<!-- The group's ordinary range: a soft home, not a target and not a
					     pass/fail line. Neutral, because the band belongs to everybody.
					     Drawn in VALUE mode only — docs/COMPARISONS.md §"The band is
					     computed in fraction mode, and deliberately not drawn". -->
					{#if axis.bandDrawable && band.high > band.low}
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
					     most people log, not a mark to hit. Value mode only, for the
					     same reason the shading is. -->
					{#if axis.bandDrawable && band.center > 0 && band.center <= axisMax}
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
					     band's centre, and neutral so it belongs to no one member.
					     `axis.target` is already null in fraction mode, where a raw
					     amount would name nobody's day. -->
					{#if axis.target != null && axis.target <= axisMax}
						{@const ty = yScale(axis.target)}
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
							goal {fmt(axis.target)}{u}
						</text>
					{/if}

					<!-- Everybody's own finished day, at one height. Labelled "goal" and
					     NOTHING else: each member's goal is a different number in a
					     different unit, so a figure here would state one person's day as
					     everyone's. Theirs is in their own tooltip, raw.

					     NOT PINNED at the floor case — the line DESCENDS as a group
					     routinely overshoots, because the axis grows to cover what the
					     band judges ordinary. `yScale(1)` reads it off the domain, which
					     is the only way to get that right.

					     `goalLine` rather than `fraction`, though the gate makes the two
					     agree today. They are different questions — "may this chart be
					     drawn in goal-fractions" and "is there a goal here to label a line
					     with" — and asking the second one directly is what keeps a line
					     labelled "goal" from ever referring to nothing. -->
					{#if axis.goalLine}
						{@const gy = yScale(1)}
						<line
							x1="0"
							x2={width}
							y1={gy}
							y2={gy}
							class="stroke-muted-foreground"
							stroke-width="1"
							stroke-dasharray="5 4"
							opacity="0.6"
						/>
						<text x="2" y={gy - 4} class="fill-muted-foreground text-[9px]">goal</text>
					{/if}

					<!-- Each member's days, as ONE line you can follow, in three marks
					     that mean three different things. A dot is a day they logged. A
					     solid stroke joins days that really did follow one another. A
					     faint dashed bridge joins the days either side of a gap — it is
					     the reader's own eye-line, drawn as such, and it is what stops
					     the chart being a scatter of unconnected dots for anyone who
					     logs Mon/Wed/Fri rather than daily. What none of the three do is
					     dive to the floor across an un-logged day: absence is not a
					     measured zero, and drawing one states a number nobody recorded. -->
					{#each visible as member (member.userId)}
						{@const color = colorOf.get(member.userId)}
						{@const track = trackOf.get(member.userId)}
						{#if track}
							<g class="transition-opacity duration-200 motion-reduce:transition-none">
								{#each track.bridges as bridge (bridge.from.day)}
									<line
										x1={xScale(bridge.from.x)}
										y1={yScale(bridge.from.y)}
										x2={xScale(bridge.to.x)}
										y2={yScale(bridge.to.y)}
										stroke={color}
										stroke-width="1.5"
										stroke-dasharray="1.5 3.5"
										stroke-linecap="round"
										opacity="0.4"
									/>
								{/each}
								{#each track.runs as run, i (i)}
									{#if run.length > 1}
										<path
											d={run
												.map((p, j) => `${j ? 'L' : 'M'}${xScale(p.x)},${yScale(p.y)}`)
												.join(' ')}
											fill="none"
											stroke={color}
											stroke-width="2"
											stroke-linecap="round"
											stroke-linejoin="round"
											opacity="0.9"
										/>
									{/if}
								{/each}
								<!-- Every logged day, marked. On a densely-logged line these sit
								     inside the stroke and read as texture; on a sparse one they
								     ARE the measurements, which is the case that needed them. -->
								{#each track.points as point (point.day)}
									<circle cx={xScale(point.x)} cy={yScale(point.y)} r="2.1" fill={color} />
								{/each}
							</g>
						{/if}
					{/each}

					<!-- A face that crowding moved off its own line end keeps a thread
					     back to the day it belongs to, so a nudge never hands somebody's
					     face to a neighbour's line. -->
					{#each faces as face (face.userId)}
						{#if face.nudged}
							<line
								x1={face.ax}
								y1={face.ay}
								x2={face.cx}
								y2={face.cy}
								stroke={colorOf.get(face.userId)}
								stroke-width="1"
								opacity="0.5"
							/>
						{/if}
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
								{m.label} logged {fmt(m.value)}{m.unitText} on {formatCalendarDate(m.day)} — above what
								this chart draws
							</title>
							<path
								d={`M${mx - 4},3 L${mx},-2 L${mx + 4},3`}
								fill="none"
								stroke={color}
								stroke-width="1.75"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
							<!-- The number lives in the top padding, so it is drawn only
							     where `fitChrome` found the room; the chevron always is, and
							     the value stays in the tooltip either way. It carries its
							     unit exactly where the axis cannot — on a fraction axis the
							     person beside them may be counting something else. -->
							{#if chrome.bands}
								<text
									x={mx}
									y={-(6 + placed.row * 13)}
									text-anchor="middle"
									class="fill-muted-foreground text-[9px] tabular-nums"
									>{fmt(m.value)}{axis.fraction ? m.unitText : ''}</text
								>
							{/if}
						</g>
					{/each}

					<!-- A member whose ordinary day is above the ceiling: ONE rail,
					     drawn once, carrying their real number. Their per-day series is
					     deliberately not plotted — it cannot go on this axis without
					     rescaling everyone else, which is the thing this chart exists to
					     avoid. This IS a summary: their day-to-day shape is not drawn and
					     their individual daily values are dropped by `routeOutliers`. What
					     survives is their typical and their total, said on the rail
					     itself, which is the trade the rail is making rather than
					     something it avoids. Where the plot is tall enough for faces at
					     all the rail carries theirs, at its left end, so an off-scale
					     member is found the same way as everybody else — by looking for
					     them.

					     The whole band lives in the top padding, so a box with no room
					     for it draws no rails; the strip under the chart still flags
					     every off-scale member, and their number is still in the
					     tooltip and the description. -->
					{#each chrome.bands ? routed.offScale : [] as off, i (off.userId)}
						{@const member = series.find((s) => s.userId === off.userId)}
						{@const mu = member ? suffixOf(member) : u}
						{@const railY = -(markerBand + 8 + i * RAIL_PITCH)}
						{@const textX = railFaces ? RAIL_FACE + 8 : 2}
						<g>
							<title>
								{member?.label} logs more than this chart shows — typically {fmt(off.typical)}{mu} a day
							</title>
							<line
								x1={textX}
								x2={width}
								y1={railY}
								y2={railY}
								stroke={colorOf.get(off.userId)}
								stroke-width="2"
								stroke-dasharray="6 4"
								stroke-linecap="round"
								opacity="0.75"
							/>
							<text x={textX} y={railY - 3} class="fill-muted-foreground text-[9px]">
								{member?.label} · typically {fmt(off.typical)}{mu} a day, above this chart
							</text>
						</g>
					{/each}

					<!-- Right rail. The top is where the CHART stops, not where the data
					     does. Every figure on it belongs to the band, so it is drawn
					     exactly where the band's numbers are in the chart's own units —
					     on a fraction axis all three are multiples of a day nobody
					     shares. -->
					{#if axis.bandDrawable}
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

				<!-- The faces, in real HTML on top of the plot: an SVG `<image>` has no
				     answer for a member with no photo, and a second initials fallback in
				     SVG would be a lesser copy of `Avatar`. The layer takes no pointer
				     events so the SVG's own tooltips still work; each face takes its
				     own back. -->
				<Html pointerEvents={false}>
					<!-- Hidden from assistive tech on purpose: every name and number here
					     is already in the chart's description and in the strip below, and
					     a screen reader does not need the picture of it twice. -->
					<div class="pointer-events-none absolute inset-0" aria-hidden="true">
						<!-- `faces` is already empty when there is no room, so this needs no
						     gate of its own — the size decides it. -->
						{#each faces as face (face.userId)}
							{@const member = series.find((s) => s.userId === face.userId)}
							{#if member}
								<div
									class="pointer-events-auto absolute"
									style="left:{face.cx}px;top:{face.cy}px;transform:translate(-50%,-50%)"
									title={summaryOf(member)}
								>
									{@render memberFace(member, faceSize)}
								</div>
							{/if}
						{/each}

						{#each railFaces ? routed.offScale : [] as off, i (off.userId)}
							{@const member = series.find((s) => s.userId === off.userId)}
							{@const railY = -(markerBand + 8 + i * RAIL_PITCH)}
							{#if member}
								<div
									class="pointer-events-auto absolute"
									style="left:{RAIL_FACE / 2}px;top:{railY}px;transform:translate(-50%,-50%)"
									title={summaryOf(member)}
								>
									{@render memberFace(member, RAIL_FACE)}
								</div>
							{/if}
						{/each}
					</div>
				</Html>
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
		</PlotBox>

		<!-- The name strip: a face beside its name so the picture can be read
		     without looking anything up, and the toggle, which is a real control and
		     not a key. NOT a statistics legend — a per-member line of numbers is a
		     wall in a nine-member circle, so those live in each member's tooltip and
		     in the chart's description.

		     Kept in the order it was given: no ranking, never sorted by value. -->
		<ul class="flex flex-wrap gap-x-2 gap-y-1.5">
			{#each series as member (member.userId)}
				{@const isHidden = hiddenIds.has(member.userId)}
				<li>
					<button
						type="button"
						aria-pressed={!isHidden}
						onclick={() => toggle(member.userId)}
						title={summaryOf(member)}
						class="focus-visible:ring-ring inline-flex items-center gap-1.5 rounded-full py-0.5 pr-2 pl-0.5 text-[11px] transition-opacity duration-200 focus-visible:ring-2 focus-visible:outline-none motion-reduce:transition-none {isHidden
							? 'opacity-45'
							: ''}"
					>
						{@render memberFace(member, 20)}
						<span class="text-foreground font-medium">{member.label}</span>
						{#if member.aboveAxis}
							<!-- Says why this member has no line down in the plot. -->
							<span class="text-muted-foreground">· above this chart</span>
						{/if}
						<span class="sr-only">
							{numbersOf(member)}. {isHidden ? '(hidden — show)' : '(shown — hide)'}
						</span>
					</button>
				</li>
			{/each}
		</ul>

		{#if series.length === 1}
			<!-- One line in the chart. Person-language, conditional tense, NO SECOND
			     PERSON: the reader may be a WATCHER, who binds nothing and is not the
			     person named in the strip. It must not say the rest will fill in
			     either — one participant among several watchers is a whole comparison,
			     not a half-built one, and nobody may be told they are waiting. -->
			<p class="text-muted-foreground text-[11px]">
				One person's days so far — anyone who picks a tracker shows up beside them.
			</p>
		{/if}
	{/if}
</div>
