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
		/**
		 * An `<img>`-usable URL for this member's photo — a presigned link, a
		 * provider CDN URL or a `data:` URL, whatever the consumer's avatar
		 * resolver hands back.
		 *
		 * **Absent or null is ordinary, not an error.** Plenty of people have no
		 * photo, and one who does not is drawn with their initials at the same
		 * size in the same ring, which identifies them just as well. Resolving a
		 * `userId` to a picture is the consumer's job, exactly as resolving it to
		 * a `label` is; this component never fetches.
		 */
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
		routeOutliers,
		stackLabels,
		toTrack
	} from '$lib/internal/comparison-plot.js';
	import * as Avatar from '$lib/components/ui/avatar/index.js';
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
	 * **Each member's line ends in their face**, so finding yourself and your
	 * friends is looking at the picture rather than cross-referencing a key. A
	 * member with no photo gets their initials in the same ring at the same size
	 * — the second identity channel, and the one that matters, because the
	 * palette repeats past eight members and several themes put two slots within
	 * 30° of hue. Colour alone never says who somebody is here; the face and the
	 * name do, and the strip under the plot keeps the name attached to the face.
	 *
	 * Nobody is ranked. The strip keeps the order it was given, never sorts by
	 * value, and there is no "behind" state to derive — the wire deliberately
	 * carries a high-side flag and no low-side one. A member who logs less gets
	 * a shorter line, which is the whole of what the data says.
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
		/** "glasses", "min" — labels the numbers. */
		unit?: string;
		/** The group's shared daily intention, drawn as a dashed line. Never a
		 *  threshold anyone fails. */
		target?: number;
		ariaLabel: string;
		/**
		 * Sizes the PLOT, not the whole component — the name strip always grows
		 * underneath it at its natural height.
		 *
		 * That split is the only one that works for both callers. A compact card
		 * wants a 4rem plot and the full view wants 14rem, but each still needs a
		 * legible strip below: putting the class on the outer column instead made
		 * `h-16` a 4rem budget for plot AND strip, and since the plot's only
		 * content is an absolutely-positioned `<svg>` its min-content height is
		 * zero, so it shrank to a few pixels behind its own axis labels while the
		 * strip held its line. `h-56` on the full view lost about 30px the same
		 * way. Pass a height; the component adds the strip to it.
		 *
		 * It also decides whether faces fit IN the plot: a 4rem card has no room
		 * for one, so there they live only in the strip (`avatarDiameter`).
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

	/** Each member's line, in the pieces the plot draws separately: solid where
	 *  their days ran consecutively, faint bridges over the days they did not
	 *  log, a dot on every day they did. An off-scale member has no line at all
	 *  — they are their rail. */
	const trackOf = $derived(
		new Map(
			visible
				.filter((s) => !s.aboveAxis)
				.map((s) => [s.userId, toTrack(s.counts, days, axisMax)] as const)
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

	const u = $derived(unit ? ` ${unit}` : '');
	const fmt = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(1));

	/** One member's own numbers. A `typical` of 0 means "nothing to say yet"
	 *  rather than "a typical day of zero", and is said that way. */
	const numbersOf = (m: ComparisonChartSeries): string =>
		m.typical > 0
			? `typically ${fmt(m.typical)}${u} a day, ${fmt(m.total)}${u} in all`
			: 'nothing logged yet';

	/** The same numbers with the member's name on the front — what pointing at
	 *  their face, on the plot or in the strip, tells you. */
	const summaryOf = (m: ComparisonChartSeries): string =>
		`${m.label} — ${numbersOf(m)}${m.aboveAxis ? ', above what this chart draws' : ''}`;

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
		<div class={cn('relative h-56 w-full', className)} bind:clientHeight={boxHeight}>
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
				     nothing is anchored in the plot — a comparison where everyone is
				     off-scale, or one where the reader toggled the on-axis members
				     away, would otherwise strip the faces off the only rails left. -->
				{@const railFaces = chrome.bands && fitsFaces(height)}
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
							<!-- The number lives in the top padding, so it is only drawn
							     where `fitChrome` found the room. The chevron always is: it
							     sits at the plot's own ceiling, and the value stays in the
							     tooltip and the description either way. -->
							{#if chrome.bands}
								<text
									x={mx}
									y={-(6 + placed.row * 13)}
									text-anchor="middle"
									class="fill-muted-foreground text-[9px] tabular-nums">{fmt(m.value)}</text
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
						{@const railY = -(markerBand + 8 + i * RAIL_PITCH)}
						{@const textX = railFaces ? RAIL_FACE + 8 : 2}
						<g>
							<title>
								{member?.label} logs more than this chart shows — typically {fmt(off.typical)}{u} a day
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

				<!-- The faces, in real HTML on top of the plot. An `<image>` in the SVG
				     could carry a photo but has no answer for the many members who have
				     none, and hand-rolling a second initials fallback in SVG would be a
				     lesser copy of the `Avatar` every other surface already uses. The
				     layer takes no pointer events so the SVG's own tooltips still work;
				     each face takes its own back. -->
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
		</div>

		<!-- The name strip. It used to be a legend — a colour swatch, a name and a
		     sentence of statistics per member — and the swatch's job is now done in
		     the plot, by the faces. What is left is the face beside its name, so
		     the picture can be read without looking anything up, and the toggle,
		     which is a real control and not a key. The numbers moved to each
		     member's tooltip and stayed in the chart's description; a per-member
		     line of statistics under the chart was a wall in a nine-member circle,
		     and the surfaces around the chart are where a table belongs.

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
			<!-- One line in the chart. Says who is drawn, in person-language, without
			     claiming who is HERE and without promising anyone else will bind.

			     Three things it must not do, each learned the hard way. It must not
			     say "you": the reader may be a WATCHER, who binds nothing and is not
			     the person named in the strip. It must not say the rest will fill
			     in: watchers never do pick a tracker, and one participant among
			     several watchers is a whole comparison rather than a half-built one,
			     so nobody may be told they are waiting. And it must not retreat into
			     counting things to stay safe — a line about one person's effort,
			     read most often by that person, should sound like the rest of this
			     component ("as soon as someone picks a tracker, they show up") and
			     not like an inventory of trackers. Person-language, conditional
			     tense, no second person. -->
			<p class="text-muted-foreground text-[11px]">
				One person's days so far — anyone who picks a tracker shows up beside them.
			</p>
		{/if}
	{/if}
</div>
