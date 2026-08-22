<script lang="ts">
	// The daily-balance ring — how the day's 24 hours sit against your targets, and
	// the doorway into the wellbeing detail (`onOpen` → `detail.svelte`, morphed
	// through the shared `wellbeing-donut` view-transition name). DESIGN.md §"The
	// tier ladder" and §"How a widget spends its vertical surplus" are the layout
	// calibration.
	//
	// The ring is always on; everything else is a BLOCK added in priority order
	// while the ring keeps a floor of the box — the needs, then the REST of the
	// ring in hours (the complement, never the whole: naming a slice the needs
	// block already stated is a row spent saying nothing), then the lens legend.
	//
	// EVERY BLOCK'S HEIGHT IS EXACT — explicit `leading-4`, a fixed-column grid
	// rather than a wrap, meters whose line box Tailwind pins — so the budget
	// cannot be off by a font. The ring is the flexible one, so any error lands on
	// it and nothing overflows. It is also NOT given the surplus: an SVG
	// letterboxes, so a taller ring box is the same circle inside more air, which
	// MEASURES as filled while looking exactly as empty.
	//
	// The tile carries the DATA (the hours, the target, the meter) and none of the
	// gloss (rule 3) — the sentences live in the detail, one tap away, where
	// `composeFulfillment` already says the same thing with something to do about
	// it.
	//
	// Reality over allotment: measured sleep/movement win (threaded in via ctx —
	// the package cannot reach the app's health snapshot directly).
	import type { WidgetProps } from '../../types.js';
	import type { CycleNeedRow } from '@pendi/types';
	import { cycleDonutModel, type CycleDonutSlice } from '@pendi/engine';
	import CycleDonut from '@pendi/ui/cycle-donut';
	import NeedsBars from '@pendi/ui/needs-bars';
	import { HeartPulse } from '@lucide/svelte';
	import WidgetShell from '../../widget-shell.svelte';
	import { rowsThatFit, tierAtLeast, TIER_BREAKPOINTS, type ContentBox } from '../../sizes.js';

	let { ctx, editing, size, onOpen }: WidgetProps = $props();

	const todayStr = new Date().toISOString().slice(0, 10);
	const isPast = $derived(!ctx.isToday && ctx.date < todayStr);
	// The only words inside the ring, and the only place the viewed day is named
	// now that the header subtitle is gone.
	const centerTitle = $derived(ctx.isToday ? 'Today' : isPast ? 'That day' : 'Planned');

	const model = $derived.by(() => {
		if (!ctx.plan?.balance || !ctx.profile) return null;
		try {
			return cycleDonutModel({
				balance: ctx.plan.balance,
				quota: ctx.plan.quota,
				profile: ctx.profile,
				measuredSleepMin: ctx.measuredSleepMin,
				measuredMovementMin: ctx.measuredMovementMin
			});
		} catch {
			return null;
		}
	});

	const hoursish = (min: number): string => {
		const h = Math.round(min / 30) / 2;
		return h === Math.floor(h) ? `${h}h` : `${Math.floor(h)}½h`;
	};

	/** One legend cell: a colour, a name, and the hours it stands for. */
	interface Chip {
		key: string;
		name: string;
		hours: string;
		color: string;
	}
	const chipOf = (s: { label: string; name?: string; minutes: number; color: string }): Chip => ({
		key: s.label,
		name: s.name ?? s.label,
		hours: hoursish(s.minutes),
		color: s.color
	});

	/**
	 * The ring the TILE draws, and the slices its legend names. The engine carves
	 * `Projects` out of `Obligations`; folding it back makes the picture and the
	 * needs block's number the same fact (the detail page keeps the split).
	 *
	 * It also closes a hole, because that slice paints TRANSPARENT today.
	 * `PROJECT_COLOR` (`engine/src/cycle-donut.ts`) mixes `--kind-work` with the
	 * accent's Tailwind theme variable, and Tailwind v4 emits only theme variables
	 * it can SEE used — the engine is TypeScript, not a scanned template, so the
	 * variable is absent at runtime and the mix is invalid. NOTE THE TRAP: writing
	 * that variable's name into any scanned template is enough to make Tailwind
	 * emit it again, so a comment here can change what the ring looks like. The
	 * fold is right on density grounds either way.
	 */
	const fold = (slices: CycleDonutSlice[]): CycleDonutSlice[] => {
		const projects = slices.find((s) => s.label === 'Projects')?.minutes ?? 0;
		return slices.flatMap((s) =>
			s.label === 'Projects'
				? []
				: [s.label === 'Obligations' ? { ...s, minutes: s.minutes + projects } : s]
		);
	};
	const segments = $derived(fold(model?.segments ?? []));
	const ideal = $derived(fold(model?.ideal ?? []));

	const needs = $derived<CycleNeedRow[]>(model?.needRows ?? []);
	/** The meters, with the engine's gloss line dropped. `note` is the sentence
	 *  that tells you what the bar means ("runs short of the target"); the bar,
	 *  its band and its reading already say it, and the detail keeps the words.
	 *  Engine order, not {@link ranked}: the meters only render when ALL of them
	 *  do, and a list nobody is choosing from should not reshuffle daily. */
	const meterRows = $derived(needs.map((r) => ({ ...r, note: null })));
	/**
	 * How far a need sits from where it should be, as a share of its own target —
	 * so an hour of missing sleep and an hour of missing you-time are compared on
	 * one scale. 0 means "inside the band", which is most needs on most days, and
	 * is why the sort below has to be a stable one.
	 */
	const offBy = (r: CycleNeedRow): number => {
		const scale = r.target ?? r.ceil ?? r.floor ?? 0;
		if (!(scale > 0)) return 0;
		const over = r.ceil != null ? r.value - r.ceil : 0;
		// A ceiling is not a floor: an obligations row is never "under".
		const under = r.ceilingMode || r.floor == null ? 0 : r.floor - r.value;
		return Math.max(0, over, under) / scale;
	};
	/**
	 * Rule 2's ranking, and it only decides WHICH facts a box too small to hold
	 * them all shows: the need furthest outside its band leads, so the one row a
	 * `micro` tile has carries the day's real news rather than whichever need the
	 * engine happens to push first. `sort` is stable, so a day with nothing out
	 * of band keeps the engine's own order (sleep first) instead of shuffling.
	 */
	const ranked = $derived([...needs].sort((a, b) => offBy(b) - offBy(a)));
	/** The ring's own slices. Where the 24 hours actually go: the one reading the
	 *  donut cannot give without a hover, which a phone does not have. */
	const sliceChips = $derived(segments.filter((s) => s.minutes > 0).map(chipOf));
	/** The three cross-cutting arcs drawn inside the ring. */
	const lensChips = $derived((model?.lenses ?? []).filter((l) => l.minutes > 0).map(chipOf));

	// Heights, in pixels, of everything this body can render. They are exact, not
	// estimates: each is a line box Tailwind pins plus spacing this file sets.

	/** A one-line fact row: `leading-4`. */
	const LINE_PX = 16;
	/** `space-y-1` between fact rows. */
	const LINE_GAP = 4;
	/** One `NeedsBars` row: the `text-sm` line box (20) + `mt-1` (4) + the 6 px
	 *  meter, and 22 rather than 20 on the rows that carry a provenance chip
	 *  ("measured"), whose border sits a pixel outside the line box. */
	const METER_PX = 32;
	/** `NeedsBars`' own `space-y-2.5`. */
	const METER_GAP = 10;
	/** A legend row: `leading-4`, in a grid with no row gap. */
	const LEGEND_PX = 16;
	/** `gap-2` between the blocks the body stacks. */
	const BLOCK_GAP = 8;
	/** Under this the ring stops reading as a ring at all. */
	const RING_MIN = 56;
	/**
	 * Share of a STACKED box the ring keeps before any block is added. Without a
	 * floor a tall column buries the widget's one picture under a wall of 11 px
	 * rows; with it, a 300 × 616 tile is a ring with facts under it rather than a
	 * list with a bookmark on top.
	 */
	const RING_SHARE = 0.55;
	/**
	 * Width a meter column needs. A meter row is a label, a reading and a track
	 * side by side; that is a two-cell job, and {@link TIER_BREAKPOINTS.cell} is
	 * where the ladder already puts the line between one cell and two.
	 */
	const METERS_MIN_W = TIER_BREAKPOINTS.cell;
	/** Width one legend column needs to hold the longest name the engine emits
	 *  ("Breaks & easing") AND its hours. Narrower than this the column keeps the
	 *  NAME whole and drops the hours: naming the ring's colours is what a legend
	 *  is for, and a whole fact beats a truncated pair (DESIGN.md rule 2). */
	const LEGEND_COL_W = 124;
	/**
	 * Two typographic minimums for a fact row, MEASURED: the widest label the
	 * engine emits ("Obligations") beside the widest reading at 11 px, plus the dot
	 * and its gaps. Above {@link LINE_PROSE_W} the comparison is spelled out, below
	 * it compact, and below {@link LINE_TARGET_W} the TARGET is dropped rather than
	 * the label truncated — a 98 px column fits one of them, and "You time 3½h"
	 * says more than "You… 3½h/3½h".
	 */
	const LINE_PROSE_W = 150;
	const LINE_TARGET_W = 118;
	/** The most a single gap may grow when the surplus is spread as rhythm — past
	 *  this a gap stops being spacing and becomes the dead band it was meant to
	 *  remove. Above the widest ROW gap any shipped board asks for (the 744
	 *  `column`, ≈ 37), so it guards a box we have not seen. Whatever it refuses is
	 *  centred, not pooled. */
	const RHYTHM_MAX = 40;
	/** How much more of the surplus a gap BETWEEN blocks takes than a gap between
	 *  two rows of the same block. Proximity is what makes the meters read as one
	 *  group and the legend as another; equal shares erase it. */
	const BLOCK_RHYTHM_W = 2;
	/** The quiet ring's stroke and its inset, as a share of the box's short side —
	 *  the proportions of the real donut (`stroke-width: 14`, outer edge at 53 of
	 *  a 120 viewBox), so the empty tile and the planned one are the same object. */
	const GHOST_STROKE = 0.117;
	const GHOST_INSET = 0.055;

	/** What the body renders at one measured box. */
	interface BodyPlan {
		/** Facts BESIDE the ring rather than under it. */
		row: boolean;
		/** Width of the ring's column, `row` only. */
		ringW: number;
		/** Width the facts get, whichever way they sit. */
		factsW: number;
		meters: boolean;
		/** How many one-line facts, when meters do not fit. */
		lines: number;
		/** Ring slices the needs block did not name, and how many rows they get. */
		rest: Chip[];
		restLines: number;
		lensLines: number;
		legendCols: number;
		/** A legend column wide enough to carry its hours as well as its name. */
		legendHours: boolean;
		/** Too narrow for the hours BESIDE the name, tall enough for them UNDER
		 *  it — the first thing the surplus buys, because it is a fact rather
		 *  than a space. Costs one extra {@link LEGEND_PX} per legend row. */
		legendStack: boolean;
		/** Pixels added to EVERY gap in the stacked layout, so height the ring
		 *  cannot absorb reads as rhythm instead of as three holes. 0 in the row
		 *  layout, where the ring already owns the full height. */
		rhythm: number;
	}

	/**
	 * Rule 2, applied: rank the facts, keep the ones that fit WHOLE.
	 *
	 * Pre-measure (`box.w`/`box.h` still 0) and at nano this returns the ring
	 * alone, which is the SMALLEST layout — a first paint can never be the frame
	 * that overflows.
	 */
	function planFor(box: ContentBox): BodyPlan {
		const solo: BodyPlan = {
			row: false,
			ringW: 0,
			factsW: box.w,
			meters: false,
			lines: 0,
			rest: [],
			restLines: 0,
			lensLines: 0,
			legendCols: 1,
			legendHours: false,
			legendStack: false,
			rhythm: 0
		};
		if (!tierAtLeast(box.tier, 'micro') || !(box.w > 0) || !(box.h > 0) || !needs.length)
			return solo;

		// Two grid cells of ANYTHING buys the blocks past the first fact. One cell
		// square is `micro`, where the tile is the ring and a single fact: the
		// legend would be naming colours nobody has room to compare, and a second
		// 20 px fact row comes straight off the widget's only picture.
		const detailed = tierAtLeast(box.tier, 'strip');

		// Side by side once the box is properly landscape, stacked otherwise. The
		// ladder cannot answer this (`card` and `rich` cover both orientations), so
		// the BOX does.
		const row = box.landscape;
		// A stacked ring is paid for before anything else; a ring beside the facts
		// already owns its column's full height.
		const floor = row ? 0 : Math.min(box.w, Math.round(box.h * RING_SHARE));
		const budget = box.h - floor;

		// Meters or one-line facts, decided BEFORE the ring takes its width — the
		// answer is what the facts' minimum width is.
		const metersH = needs.length * METER_PX + (needs.length - 1) * METER_GAP;
		const widestFacts = row ? box.w - RING_MIN - BLOCK_GAP : box.w;
		const meters =
			widestFacts >= METERS_MIN_W && metersH + (row ? 0 : BLOCK_GAP) <= budget && metersH > 0;

		let ringW = 0;
		let factsW = box.w;
		if (row) {
			// The ring is a square of the row's height, and gives width back only
			// when the facts would otherwise be unreadable.
			ringW = Math.min(
				box.h,
				Math.max(RING_MIN, box.w - (meters ? METERS_MIN_W : LINE_PROSE_W) - BLOCK_GAP)
			);
			factsW = box.w - ringW - BLOCK_GAP;
		}

		// Blocks, in priority order, each paying for the gap above it. The two SLOT
		// counts are the gaps rhythm can grow into, kept apart because they are
		// weighted differently: `blockSlots` is the gap above each block, `rowSlots`
		// the gaps between a block's own rows.
		let used = 0;
		let siblings = row ? 0 : 1;
		let blockSlots = 0;
		let rowSlots = 0;
		const add = (h: number, innerGaps = 0): boolean => {
			const cost = h + (siblings > 0 ? BLOCK_GAP : 0);
			if (h <= 0 || used + cost > budget) return false;
			used += cost;
			if (siblings > 0) blockSlots++;
			siblings++;
			rowSlots += innerGaps;
			return true;
		};

		let lines = 0;
		if (meters) {
			add(metersH, needs.length - 1);
		} else {
			const room = budget - used - (siblings > 0 ? BLOCK_GAP : 0);
			const most = detailed ? needs.length : 1;
			lines = Math.min(most, rowsThatFit(room, LINE_PX, LINE_GAP));
			if (lines > 0) add(lines * LINE_PX + (lines - 1) * LINE_GAP, lines - 1);
		}

		// A fixed-column grid, not a wrap: the height of `n` cells over `c` columns
		// is then arithmetic rather than a guess about how wide a name renders in
		// whichever of the app's five faces is loaded. Cells truncate.
		const legendCols = Math.max(1, Math.floor(factsW / LEGEND_COL_W));
		const legendHours = factsW / legendCols >= LEGEND_COL_W;
		const addLegend = (count: number): number => {
			if (count <= 0) return 0;
			const rows = Math.ceil(count / legendCols);
			return add(rows * LEGEND_PX, rows - 1) ? rows : 0;
		};
		// The complement of what the needs block just said, computed from the rows
		// that really RENDERED — a truncated needs list hands its dropped needs
		// back to the legend rather than losing them off the tile entirely.
		const named = new Set((meters ? needs : ranked.slice(0, lines)).map((r) => r.label));
		const rest = detailed ? sliceChips.filter((c) => !named.has(c.key)) : [];
		const restLines = addLegend(rest.length);
		const lensLines = detailed ? addLegend(lensChips.length) : 0;

		// The ring takes what is left of the column, UP TO SQUARE — past that it is
		// an SVG letterboxing, which is air wearing the ring's name. So the real
		// surplus is what remains once the ring is square.
		const ringH = row ? 0 : Math.min(box.w, Math.max(0, box.h - used));
		let spare = row ? 0 : Math.max(0, box.h - used - ringH);

		// A fact first: hours the column is too narrow to put BESIDE the name go
		// under it, if the surplus can pay for the row it costs. Only worth it
		// when there are legend rows to improve, and only when the whole legend
		// can afford it — half a legend in two lines is noise.
		const legendRows = restLines + lensLines;
		const legendStack = !legendHours && legendRows > 0 && spare >= legendRows * LEGEND_PX;
		if (legendStack) spare -= legendRows * LEGEND_PX;

		// The rest becomes rhythm, in every gap there is but NOT in equal shares:
		// spread it evenly and the meters end up as far from each other as they are
		// from the legend, which is a list of eight unrelated rows.
		const weighted = rowSlots + BLOCK_RHYTHM_W * blockSlots;
		const rhythm = weighted > 0 ? Math.min(RHYTHM_MAX, Math.floor(spare / weighted)) : 0;

		return {
			row,
			ringW,
			factsW,
			meters,
			lines,
			rest,
			restLines,
			lensLines,
			legendCols,
			legendHours,
			legendStack,
			rhythm
		};
	}

	/**
	 * The datum a compact fact row carries: the hours, and what they are measured
	 * against. A CEILING is not a goal, so an obligations row shows its hours
	 * alone rather than "5h of 8h", which would read as progress towards a target
	 * nobody is aiming for.
	 */
	const factAmount = (r: CycleNeedRow, width: number): string => {
		const value = hoursish(r.value);
		if (r.ceilingMode || r.target == null || width < LINE_TARGET_W) return value;
		const target = hoursish(r.target);
		return width >= LINE_PROSE_W ? `${value} of ${target}` : `${value}/${target}`;
	};
</script>

{#snippet ring()}
	<!-- The SVG letterboxes itself into whatever box it is given (its own
	     viewBox + the default `preserveAspectRatio`), so the ring is sized by the
	     layout rather than by a number this file computes, and the pixels no
	     block claimed are automatically the ring's. -->
	<CycleDonut
		{segments}
		{ideal}
		lenses={model!.lenses}
		{centerTitle}
		centerSub=""
		ariaLabel="How the day's 24 hours are shaped against your targets (the dashed inner ring)"
		class="size-full"
	/>
{/snippet}

{#snippet quietRing(pulse: boolean, w: number, h: number)}
	<!-- The same object as the real ring, drawn quiet — and it takes the SHAPE of
	     the box rather than letterboxing a circle inside it. A `viewBox` that IS
	     the measured body means the stroke never distorts, and `rx` = half the
	     short side keeps it a circle wherever the box is square (the tile, the
	     block) and eases it into a capsule where the box is a column. The old
	     fixed `0 0 120 120` could only ever paint a `box.w` circle, so a 274 × 880
	     empty tile was a small ghost marooned in 600 px of nothing. -->
	{@const s = Math.max(6, Math.round(Math.min(w, h) * GHOST_STROKE))}
	{@const pad = Math.round(Math.min(w, h) * GHOST_INSET) + s / 2}
	<svg
		viewBox="0 0 {Math.max(w, 1)} {Math.max(h, 1)}"
		class="size-full {pulse ? 'animate-pulse' : ''}"
		aria-hidden="true"
	>
		<rect
			x={pad}
			y={pad}
			width={Math.max(0, w - 2 * pad)}
			height={Math.max(0, h - 2 * pad)}
			rx={Math.max(0, (Math.min(w, h) - 2 * pad) / 2)}
			fill="none"
			stroke="var(--muted)"
			stroke-width={s}
			opacity="0.6"
		/>
	</svg>
{/snippet}

{#snippet facts(rows: CycleNeedRow[], p: BodyPlan)}
	<!-- `leading-4` pins the row at 16 px whatever face is loaded, which is what
	     lets the budget above be arithmetic. `min-w-0` on the row is what makes
	     the label's `truncate` do anything. The gap is `LINE_GAP` plus this box's
	     share of the surplus — a flex column rather than `space-y-1` because that
	     share is a number, not a Tailwind step. -->
	<ul
		class="flex w-full shrink-0 flex-col text-[11px] leading-4"
		style="gap: {LINE_GAP + p.rhythm}px"
	>
		{#each rows as r (r.label)}
			<li class="flex min-w-0 items-center gap-1.5">
				<span class="size-1.5 shrink-0 rounded-full" style="background: {r.color}"></span>
				<span class="min-w-0 truncate font-medium">{r.label}</span>
				<span class="ml-auto shrink-0 text-muted-foreground tabular-nums"
					>{factAmount(r, p.factsW)}</span
				>
			</li>
		{/each}
	</ul>
{/snippet}

{#snippet legend(chips: Chip[], lines: number, p: BodyPlan)}
	<!-- A GRID with a fixed column count, not a wrapped flex row: `lines × 16` is
	     then the block's real height in any of the app's five faces, so the budget
	     that admitted it cannot be wrong about what it costs. `legendStack` makes
	     a cell two of those lines — the name over its hours — on the columns too
	     narrow to hold both side by side, which is the surplus buying a fact. -->
	<ul
		class="grid w-full shrink-0 gap-x-2.5 text-[11px] leading-4 text-muted-foreground"
		style="grid-template-columns: repeat({p.legendCols}, minmax(0, 1fr)); row-gap: {p.rhythm}px"
	>
		{#each chips.slice(0, lines * p.legendCols) as c (c.key)}
			<!-- `mt-[5px]` centres the 6 px dot on the first 16 px line box, which
			     `items-center` cannot do once the cell is two lines tall. -->
			<li class="flex min-w-0 items-start gap-1">
				<span class="mt-[5px] size-1.5 shrink-0 rounded-full" style="background: {c.color}"></span>
				{#if p.legendStack}
					<span class="flex min-w-0 flex-col">
						<span class="truncate">{c.name}</span>
						<span class="truncate tabular-nums">{c.hours}</span>
					</span>
				{:else}
					<span class="min-w-0 truncate">{c.name}</span>
					{#if p.legendHours}<span class="shrink-0 tabular-nums">{c.hours}</span>{/if}
				{/if}
			</li>
		{/each}
	</ul>
{/snippet}

{#snippet blocks(p: BodyPlan)}
	{#if p.meters}
		<!-- The arbitrary variant is how a rhythm computed in pixels reaches a child
		     that only takes a `class`. It lands on the same axis as `NeedsBars`'s own
		     `space-y-2.5`, so the two COLLAPSE (adjacent-sibling block margins): the
		     applied gap is `max(METER_GAP, rhythm)` and never their sum, which is why
		     the budget can keep counting `METER_GAP` and still never overflow. -->
		<NeedsBars rows={meterRows} class="[&>*+*]:mt-[var(--wb-rhythm,0px)]" />
	{:else if p.lines}
		{@render facts(ranked.slice(0, p.lines), p)}
	{/if}
	{#if p.restLines}
		{@render legend(p.rest, p.restLines, p)}
	{/if}
	{#if p.lensLines}
		{@render legend(lensChips, p.lensLines, p)}
	{/if}
{/snippet}

<WidgetShell
	title="Wellbeing"
	icon={HeartPulse}
	chevron
	{size}
	{editing}
	onActivate={onOpen}
	label="Open wellbeing"
	class="wellbeing-tile"
>
	{#snippet children(box)}
		{@const p = planFor(box)}
		{#if model}
			{#if p.row}
				<div class="flex h-full min-h-0 w-full items-stretch gap-2" style="--wb-rhythm: 0px">
					<div class="h-full shrink-0" style="width: {p.ringW}px">{@render ring()}</div>
					<div class="flex min-h-0 min-w-0 flex-1 flex-col justify-center gap-2">
						{@render blocks(p)}
					</div>
				</div>
			{:else}
				<!-- The ring keeps its square cap — a taller box would letterbox the
				     same circle in more air — so `rhythm` is what the height it cannot
				     take is spent on: the same number of pixels in EVERY gap, this
				     container's included. `justify-center` then holds whatever the cap
				     refused, which is margin around the stack rather than a void
				     inside it. -->
				<div
					class="flex h-full min-h-0 w-full flex-col justify-center"
					style="gap: {BLOCK_GAP + BLOCK_RHYTHM_W * p.rhythm}px; --wb-rhythm: {p.rhythm}px"
				>
					<div class="min-h-0 w-full flex-1" style="max-height: {box.w}px">{@render ring()}</div>
					{@render blocks(p)}
				</div>
			{/if}
		{:else if box.landscape}
			<!-- Landscape keeps the ring in its own column with the caption beside
			     it: the ghost has to REACH both edges of a wide box, and a stadium
			     stretched across 590 px reads as an arena, not as a quiet ring. -->
			{@const side = Math.min(box.h, box.w / 2)}
			<div class="flex h-full min-h-0 w-full items-stretch gap-3">
				<div class="h-full shrink-0" style="width: {side}px">
					{@render quietRing(ctx.planLoading, side, box.h)}
				</div>
				{#if !ctx.planLoading && tierAtLeast(box.tier, 'micro')}
					<p class="line-clamp-3 min-w-0 flex-1 self-center text-[11px] text-muted-foreground">
						Nothing planned yet.
					</p>
				{/if}
			</div>
		{:else}
			<!-- ONE object, not two marooned ones. The quiet ring takes the shape of
			     the box (see the snippet) and the caption sits in its middle —
			     exactly where "Today" sits once there IS a plan, so the empty tile
			     and the planned one are the same composition. The old pair put a
			     `box.w` circle in the centre of the column and pinned the caption to
			     the far bottom edge, which is ~600 px of nothing on a 744 board.

			     The caption stays down to `micro`, where the header is suppressed:
			     without it a 124 px tile is an anonymous grey donut on an empty card,
			     which is a shrug rather than a state. It is clamped and held to the
			     hole's width so it never crosses the stroke. -->
			{@const s = Math.max(6, Math.round(Math.min(box.w, box.h) * GHOST_STROKE))}
			{@const hole = box.w - 2 * (Math.round(Math.min(box.w, box.h) * GHOST_INSET) + s)}
			<div class="relative grid h-full w-full place-items-center">
				<div class="absolute inset-0">{@render quietRing(ctx.planLoading, box.w, box.h)}</div>
				{#if !ctx.planLoading && tierAtLeast(box.tier, 'micro')}
					<p
						class="relative line-clamp-3 text-center text-[11px] leading-tight text-muted-foreground"
						style="max-width: {Math.max(48, hole - 8)}px"
					>
						Nothing planned yet.
					</p>
				{/if}
			</div>
		{/if}
	{/snippet}
</WidgetShell>

<style>
	/* The morph into the detail page, which carries the same name on its own
	   root. It is a rule and not a `style=` attribute because the FRAME is the
	   shell's element now and the shell only takes a `class` — and not a Tailwind
	   arbitrary property (`[view-transition-name:…]`) because Tailwind 4.3 does
	   not emit that one, so the transition would silently stop morphing with
	   nothing on screen to show for it. `:global` because the class is handed to
	   a child component, where Svelte's scoping hash never lands. */
	:global(.wellbeing-tile) {
		view-transition-name: wellbeing-donut;
	}
</style>
