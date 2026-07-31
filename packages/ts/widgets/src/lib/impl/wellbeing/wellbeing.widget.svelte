<script lang="ts">
	// The daily-balance ring — how the day's 24 hours sit against your targets,
	// and the doorway into the wellbeing detail (`onOpen` → `detail.svelte`,
	// morphed through the shared `wellbeing-donut` view-transition name).
	//
	// DENSITY IS DECIDED BY THE MEASURED BOX, never by the size token: the same
	// `tall` token is 124 × 264 on an iPhone SE and 300 × 616 on an iPad mini in
	// portrait. `WidgetShell` owns the frame, the padding, the one-line header
	// (suppressed at micro) and the measurement; this body reads the `ContentBox`
	// it is handed and picks what fits. The old `cw < 150 && ch < 150` /
	// `bw - donutPx > 150` pair is exactly the bug the tier ladder replaced.
	//
	// THE SHAPE OF THE LAYOUT. The ring is always on. Everything else is a BLOCK
	// added in priority order while the ring keeps a floor of the box, so a small
	// box shows fewer facts WHOLE rather than more of them clipped (DESIGN.md
	// rule 2):
	//
	//   1. the needs — value against its band, as meters when they all fit and
	//      the column has a second cell of width, as one-line facts otherwise,
	//      ranked so a box that holds only some of them holds the ones that are
	//      actually off
	//   2. the REST of the ring — the slices the needs block did not already
	//      name, in hours. The slices carry only an SVG <title>, which touch
	//      never sees, so without this "Breaks & easing" is an unnamed colour.
	//      It is the complement and not the whole ring on purpose: naming a
	//      slice the needs block has already stated is a row spent saying
	//      nothing.
	//   3. the lens legend — the three hairline arcs inside the ring.
	//
	// At `micro` — the phone 1×1, 106–161 px of body — the ladder stops at (1)
	// and takes ONE row of it, which is DESIGN.md's micro to the letter: one
	// headline fact. A second row is 20 px off the only picture the widget has,
	// and an unlabelled donut over the word "Today" is a shrug, not a glance.
	//
	// Every block's height is EXACT (explicit `leading-4`, a fixed-column grid
	// rather than a wrap, meters whose line box Tailwind pins), so the budget
	// cannot be off by a font: Atkinson and OpenDyslexic change the glyphs, not
	// the line boxes, and a legend cell truncates instead of wrapping. The ring
	// is the flexible one, so any error lands on it and nothing overflows.
	//
	// WHAT WAS CUT, AND WHERE IT WENT. The gloss: the header subtitle ("How
	// today's hours sit"), the three quota state lines ("Sleep runs a little
	// short", "You-time in a good place", …) and the needs bars' own notes ("runs
	// short of the target", "plenty, spend some on something alive"). Each re-said
	// in a sentence what the ring and the meter already show, and together they
	// are what gave a 334 × 159 strip a scrollbar. The DATA is still here (the
	// hours, the target, the meter); the sentences live in the detail, one tap
	// away, which is where `composeFulfillment` already says the same thing with
	// something to do about it.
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
	 * The ring the TILE draws, and the slices its legend names.
	 *
	 * The engine carves `Projects` OUT of `Obligations` — the same ceiling, its
	 * own face on the ring — and a tile cannot pay for that distinction twice.
	 * It costs exactly what a glance must not lose: the needs block reads
	 * `Obligations 5h` (the quota's figure, project time INCLUDED) while the arc
	 * carrying that colour is 3½h, and the 1½h difference then takes a whole
	 * legend row to name. Folding it back makes the picture and the number the
	 * same fact, and the detail page keeps the split.
	 *
	 * It also closes a hole in the ring, because that slice is currently
	 * INVISIBLE. `PROJECT_COLOR` (`engine/src/cycle-donut.ts`) is the engine's
	 * one computed colour — a `color-mix` of `--kind-work` with the accent's
	 * Tailwind theme variable — and Tailwind v4 emits only the theme variables
	 * it can SEE being used. That one is referenced nowhere a `@source` glob
	 * reaches: `@theme inline` makes the utilities inline `--primary` instead,
	 * and the engine is TypeScript, not a scanned template. So it is absent at
	 * runtime, the mix is invalid at computed-value time, and the browser paints
	 * `transparent` — the arc renders as bare track (a gap in a ring that has to
	 * add up to 24h) and the legend dot renders as nothing at all. Measured in
	 * the gallery (computed `rgba(0, 0, 0, 0)`), not deduced, and reported as
	 * the engine/theme bug it is. Note the trap it comes with, and why the name
	 * is spelled out nowhere above: writing that variable into any scanned
	 * template is enough to make Tailwind emit it again, so a comment can change
	 * what the ring looks like. The fold is right on density grounds either way,
	 * so this file does not wait on the fix.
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

	// ── the block budget ──────────────────────────────────────────────────────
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
	 * Two typographic minimums for a fact row, measured rather than guessed: the
	 * widest label the engine emits ("Obligations") beside the widest reading
	 * ("3½h of 3½h" / "3½h/3½h") at 11 px, plus the dot and its gaps.
	 *
	 * Above {@link LINE_PROSE_W} the comparison is spelled out ("7h of 8h").
	 * Between the two it goes compact ("7h/8h"). Below {@link LINE_TARGET_W} the
	 * target is DROPPED rather than the label truncated: a 98 px column (the 320
	 * phone's `tall`) fits one of them, and "You time 3½h" says more than
	 * "You… 3½h/3½h". The comparison is still on every wider tile, on every
	 * meter, and in the detail.
	 */
	const LINE_PROSE_W = 150;
	const LINE_TARGET_W = 118;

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
			legendHours: false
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

		// Blocks, in priority order, each paying for the gap above it. The ring is
		// a sibling in the stacked layout and a separate column in the row one.
		let used = 0;
		let siblings = row ? 0 : 1;
		const add = (h: number): boolean => {
			const cost = h + (siblings > 0 ? BLOCK_GAP : 0);
			if (h <= 0 || used + cost > budget) return false;
			used += cost;
			siblings++;
			return true;
		};

		let lines = 0;
		if (meters) {
			add(metersH);
		} else {
			const room = budget - used - (siblings > 0 ? BLOCK_GAP : 0);
			const most = detailed ? needs.length : 1;
			lines = Math.min(most, rowsThatFit(room, LINE_PX, LINE_GAP));
			if (lines > 0) add(lines * LINE_PX + (lines - 1) * LINE_GAP);
		}

		// A fixed-column grid, not a wrap: the height of `n` cells over `c` columns
		// is then arithmetic rather than a guess about how wide a name renders in
		// whichever of the app's five faces is loaded. Cells truncate.
		const legendCols = Math.max(1, Math.floor(factsW / LEGEND_COL_W));
		const legendHours = factsW / legendCols >= LEGEND_COL_W;
		const addLegend = (count: number): number => {
			if (count <= 0) return 0;
			const rows = Math.ceil(count / legendCols);
			return add(rows * LEGEND_PX) ? rows : 0;
		};
		// The complement of what the needs block just said, computed from the rows
		// that really RENDERED — a truncated needs list hands its dropped needs
		// back to the legend rather than losing them off the tile entirely.
		const named = new Set((meters ? needs : ranked.slice(0, lines)).map((r) => r.label));
		const rest = detailed ? sliceChips.filter((c) => !named.has(c.key)) : [];
		const restLines = addLegend(rest.length);
		const lensLines = detailed ? addLegend(lensChips.length) : 0;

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
			legendHours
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

{#snippet quietRing(pulse: boolean)}
	<svg viewBox="0 0 120 120" class="size-full {pulse ? 'animate-pulse' : ''}" aria-hidden="true">
		<circle
			cx="60"
			cy="60"
			r="46"
			fill="none"
			stroke="var(--muted)"
			stroke-width="14"
			opacity="0.6"
		/>
	</svg>
{/snippet}

{#snippet facts(rows: CycleNeedRow[], width: number)}
	<!-- `leading-4` pins the row at 16 px whatever face is loaded, which is what
	     lets the budget above be arithmetic. `min-w-0` on the row is what makes
	     the label's `truncate` do anything. -->
	<ul class="w-full shrink-0 space-y-1 text-[11px] leading-4">
		{#each rows as r (r.label)}
			<li class="flex min-w-0 items-center gap-1.5">
				<span class="size-1.5 shrink-0 rounded-full" style="background: {r.color}"></span>
				<span class="min-w-0 truncate font-medium">{r.label}</span>
				<span class="ml-auto shrink-0 text-muted-foreground tabular-nums"
					>{factAmount(r, width)}</span
				>
			</li>
		{/each}
	</ul>
{/snippet}

{#snippet legend(chips: Chip[], lines: number, p: BodyPlan)}
	<!-- A GRID with a fixed column count, not a wrapped flex row: `lines × 16` is
	     then the block's real height in any of the app's five faces, so the budget
	     that admitted it cannot be wrong about what it costs. -->
	<ul
		class="grid w-full shrink-0 gap-x-2.5 text-[11px] leading-4 text-muted-foreground"
		style="grid-template-columns: repeat({p.legendCols}, minmax(0, 1fr))"
	>
		{#each chips.slice(0, lines * p.legendCols) as c (c.key)}
			<li class="flex min-w-0 items-center gap-1">
				<span class="size-1.5 shrink-0 rounded-full" style="background: {c.color}"></span>
				<span class="min-w-0 truncate">{c.name}</span>
				{#if p.legendHours}<span class="shrink-0 tabular-nums">{c.hours}</span>{/if}
			</li>
		{/each}
	</ul>
{/snippet}

{#snippet blocks(p: BodyPlan)}
	{#if p.meters}
		<NeedsBars rows={meterRows} />
	{:else if p.lines}
		{@render facts(ranked.slice(0, p.lines), p.factsW)}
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
				<div class="flex h-full min-h-0 w-full items-stretch gap-2">
					<div class="h-full shrink-0" style="width: {p.ringW}px">{@render ring()}</div>
					<div class="flex min-h-0 min-w-0 flex-1 flex-col justify-center gap-2">
						{@render blocks(p)}
					</div>
				</div>
			{:else}
				<!-- `justify-between` plus a ring capped at its own width: when the
				     blocks and the ring do not use the whole column the surplus is
				     spread BETWEEN them, instead of pooling into one dead band. -->
				<div class="flex h-full min-h-0 w-full flex-col justify-between gap-2">
					<div class="min-h-0 w-full flex-1" style="max-height: {box.w}px">{@render ring()}</div>
					{@render blocks(p)}
				</div>
			{/if}
		{:else if box.landscape}
			<div class="flex h-full min-h-0 w-full items-stretch gap-3">
				<div class="h-full shrink-0" style="width: {Math.min(box.h, box.w / 2)}px">
					{@render quietRing(ctx.planLoading)}
				</div>
				{#if !ctx.planLoading && tierAtLeast(box.tier, 'micro')}
					<p class="line-clamp-3 min-w-0 flex-1 self-center text-[11px] text-muted-foreground">
						Nothing planned yet.
					</p>
				{/if}
			</div>
		{:else}
			<!-- The quiet ring is deliberately UNCAPPED here (unlike the real one,
			     which stops at square so the surplus can be spread between blocks):
			     an empty tile has one caption and nothing to spread it between, so
			     the ring owning the whole column is what keeps a 124 × 404 from
			     being a circle with 250 px of nothing under it.

			     The caption stays down to `micro`, where the header is suppressed
			     and the ring is quiet: without it a 124 px tile is an anonymous
			     grey donut on an empty card, which is a shrug rather than a state.
			     Two clamped lines cost ~32 px and the ring is the flexible one, so
			     it simply gives them back. -->
			<div class="flex h-full min-h-0 w-full flex-col items-center justify-center gap-2">
				<div class="min-h-0 w-full flex-1">{@render quietRing(ctx.planLoading)}</div>
				{#if !ctx.planLoading && tierAtLeast(box.tier, 'micro')}
					<p class="line-clamp-2 w-full shrink-0 text-center text-[11px] text-muted-foreground">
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
