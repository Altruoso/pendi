<script lang="ts">
	// The tracker widget: a heatmap / histogram / line VIEW over a shared tracker
	// (a named metric + dated series). The data source is the tracker entity, so
	// every placement of the same tracker shows one live series. `manual` trackers
	// log + edit here; `derived` (ambient signal) and `external` are read-only.
	// DESIGN.md §"The tier ladder" and §"Content rules (project law)" are the
	// layout calibration — every size below comes off the MEASURED box.
	//
	// A TRACKER EXISTS TO BE LOGGED TO (rule 8), so the log `+` is a real, visible
	// 36 px target in the header at EVERY size. A `derived` tracker cannot be
	// logged, so it shows no button rather than a control that lies.
	//
	// THE 124 px BUDGET, which the layout below is solved against: 124 − 2 border
	// − 16 padding = 106 square, of which the header (a 36 px control + its 6 px
	// gap) takes 42, leaving 64. A dedicated value block costs 38 + a 4 px gap and
	// leaves 22 — under the 61 that seven legible weekday rows need
	// (`GRID_MIN_CELL_PX` × 7 + gaps). So at `micro` the count moves INTO the
	// header ({@link hoistsValue}), where the row is already 36 px tall for the log
	// button, and the grid takes the whole 64: twelve weeks at 124, the full
	// quarter from 144 up. The value block is the fallback for the boxes with no
	// room for a grid at all — a 124 × 98 tile in edit mode.
	//
	// THE TILE IS THE WHOLE WIDGET: `heatmap` declares no `detail` in
	// `registry.ts` (rule 4), so no `onActivate` is passed and the shell does not
	// paint the frame as pressable. Restore it in the same change that lands a
	// detail component, not before.
	import type { WidgetProps } from '../../types.js';
	import { trackerSignalDef } from '@pendi/types';
	import { tierAtLeast, type ContentBox, type ContentTier } from '../../sizes.js';
	import WidgetShell from '../../widget-shell.svelte';
	import { shellShowsMark } from '../../shell-metrics.js';
	import { Plus, Pencil, BarChart3 } from '@lucide/svelte';
	import { todayISO, addDays, dayWindow, series, gridFit, type ISODate } from './cells.js';
	import { baseColor, textColor } from './palette.js';
	import HeatmapGrid from './heatmap-grid.svelte';
	import MiniBars from './mini-bars.svelte';
	import MiniLine from './mini-line.svelte';
	import HeatmapConfig from './config.svelte';
	import HeatmapEditor from './editor.svelte';

	// `onOpen` is deliberately NOT destructured — see the note above.
	let { ctx, size, editing, configuring, onConfigureDone, onConfigChange }: WidgetProps = $props();

	let configOpen = $state(false);
	let editorOpen = $state(false);
	let editorSeedDate = $state<ISODate>(todayISO());
	$effect(() => {
		if (configuring) configOpen = true;
	});
	let prevOpen = false;
	$effect(() => {
		if (prevOpen && !configOpen) onConfigureDone?.();
		prevOpen = configOpen;
	});

	type HeatView = 'heatmap' | 'histogram' | 'line';
	type HeatSpan = 'month' | 'quarter' | 'year';
	const SPAN_DAYS: Record<HeatSpan, number> = { month: 35, quarter: 98, year: 371 };
	const SPAN_BUCKET: Record<HeatSpan, 'day' | 'week' | 'month'> = {
		month: 'day',
		quarter: 'week',
		year: 'month'
	};
	const trackerId = $derived(
		typeof ctx.config.trackerId === 'string' ? ctx.config.trackerId : undefined
	);
	const view = $derived<HeatView>(
		ctx.config.view === 'histogram' || ctx.config.view === 'line'
			? (ctx.config.view as HeatView)
			: 'heatmap'
	);
	const span = $derived<HeatSpan>(
		ctx.config.span === 'month' || ctx.config.span === 'year'
			? (ctx.config.span as HeatSpan)
			: 'quarter'
	);

	const tracker = $derived(trackerId ? ctx.resolveTracker?.(trackerId) : undefined);
	const end = todayISO();
	const windowDays = $derived(SPAN_DAYS[span]);
	const isDerived = $derived(tracker?.source === 'derived');

	// The host computes a `derived` tracker's series from its ambient signal spec;
	// `undefined` there means still loading, not "no days".
	const derivedCounts = $derived(
		isDerived && trackerId && ctx.getTrackerSeries
			? ctx.getTrackerSeries(trackerId, addDays(end, -(windowDays - 1)), end)
			: undefined
	);
	const counts = $derived<Record<ISODate, number>>(
		tracker ? (isDerived ? (derivedCounts ?? {}) : tracker.data.counts) : {}
	);
	/** Is the tracker's emoji already in the header at this tier? Two copies of the
	 *  same mark on one tile is noise — but a rail drops the header's mark to save
	 *  its title, and there the body's copy is the only thing saying WHICH tracker
	 *  this is. `header` is forced on below, so a header exists above `nano`. */
	const headerCarriesMark = (t: ContentTier) => !!tracker?.emoji && shellShowsMark(t, true);

	const editable = $derived(tracker?.source === 'manual' || tracker?.source === 'external');
	const canLog = $derived(tracker?.source === 'manual');
	const signalDef = $derived(
		tracker?.signal ? trackerSignalDef(tracker.signal.system, tracker.signal.metric) : undefined
	);
	const unit = $derived(tracker?.unit ?? signalDef?.unit ?? '');
	const target = $derived(tracker?.target);
	const colorKey = $derived(tracker?.color);
	const todayVal = $derived(counts[end] ?? 0);
	const weeks = $derived(Math.ceil(windowDays / 7));
	const ser = $derived(tracker ? series(counts, end, windowDays, SPAN_BUCKET[span]) : []);

	// What the WINDOW says, as opposed to what today says — two datums the headline
	// number cannot carry, and neither is a streak (rule 9).
	//
	// NAME THE WINDOW, NOT A CALENDAR PERIOD. Every span is a TRAILING run of days
	// ending today, so "this quarter" is simply false: a 98-day window spans four
	// calendar months on any date, and on 5 January a "year" window is mostly last
	// year. Derived from `windowDays` rather than written out per span, so
	// re-tuning `SPAN_DAYS` cannot make the copy lie.
	const spanWord = $derived(
		windowDays >= 350 ? 'in the past year' : `in the past ${Math.round(windowDays / 7)} weeks`
	);
	const windowStats = $derived.by(() => {
		let total = 0;
		let days = 0;
		for (const iso of dayWindow(end, windowDays)) {
			const v = counts[iso] ?? 0;
			if (v > 0) {
				days++;
				total += v;
			}
		}
		return { total, days };
	});

	// The configured representation holds at EVERY size — the chart never silently
	// swaps type. What the box decides is whether there is room for one at all.
	const effView = $derived<HeatView>(view);

	// This widget's own chrome, in pixels — the `reserve` side of rule 2. These are
	// the sizes the value block is RENDERED at, not estimates: a guess here is the
	// overflow the arithmetic exists to prevent.

	/** Height of the value block above the chart: the numeral's line box
	 *  (`leading-none`, so exactly the type step) + 2 px + the caption's line box.
	 *  At `micro` this is only the fallback cost, for the boxes with no room for a
	 *  grid ({@link hoistsValue}); `nano` is one glyph by definition. */
	const HERO_H: Record<ContentTier, number> = {
		nano: 26,
		micro: 38,
		strip: 40,
		rail: 44,
		card: 48,
		rich: 56
	};
	/** Height of the summary line under the value in a STACKED layout, its top gap
	 *  included. Zero below `card`, where every px goes to the number and the grid;
	 *  zero in a SIDE layout too, where it rides the value column for free. */
	const STAT_H: Record<ContentTier, number> = {
		nano: 0,
		micro: 0,
		strip: 0,
		rail: 0,
		card: 18,
		rich: 20
	};
	/** Width of the value block when it sits BESIDE the chart (landscape boxes). */
	const HERO_W: Record<ContentTier, number> = {
		nano: 60,
		micro: 72,
		strip: 88,
		rail: 88,
		card: 120,
		rich: 140
	};
	/** The numeral's type step per tier (`leading-none` — the px above). */
	const VALUE_TEXT: Record<ContentTier, string> = {
		nano: 'text-[24px]',
		micro: 'text-[26px]',
		strip: 'text-[28px]',
		rail: 'text-[30px]',
		card: 'text-[34px]',
		rich: 'text-[40px]'
	};
	/** The emoji, sized to sit beside the numeral without leading it. */
	const EMOJI_TEXT: Record<ContentTier, string> = {
		nano: 'text-xs',
		micro: 'text-sm',
		strip: 'text-sm',
		rail: 'text-base',
		card: 'text-lg',
		rich: 'text-xl'
	};
	/** Gap between the value block and the chart. */
	const GAP = 4;
	/** The caption's own line box, reserved out of the no-chart value block. */
	const CAPTION_H = 14;
	/** A bar/line thinner than this is a smear, not a trend — the same "drop it
	 *  rather than shrink it" call `gridFit` makes for the grid. */
	const MIN_TREND_PX = 28;

	function log() {
		if (canLog && trackerId && !editing) ctx.logTracker?.(trackerId);
	}
	function fmtVal(v: number): string {
		return Number.isInteger(v) ? `${v}` : v.toFixed(1);
	}
	/** Month marks are a `rich` extra; a tile shows the days, not the axis. */
	const axisAt = (t: ContentTier) => tierAtLeast(t, 'rich');
	/** Does the configured representation fit this region WHOLE (rule 2)? For the
	 *  grid that is `gridFit`'s answer; a trend needs thickness to read. */
	function chartFits(w: number, h: number, t: ContentTier): boolean {
		if (!(w > 0) || !(h > 0)) return false;
		if (effView === 'heatmap') return !!gridFit(w, h, weeks, axisAt(t));
		return w >= 48 && h >= MIN_TREND_PX + (axisAt(t) ? 12 : 0);
	}
	/** The caption under the value. Only one of the unit and "today" fits below
	 *  `strip`, and it is "today" — the header already carries the noun, so the
	 *  unit there says the same word twice and leaves the number unqualified. */
	function caption(t: ContentTier): string {
		if (!unit) return 'today';
		return tierAtLeast(t, 'strip') ? `${unit} today` : 'today';
	}

	/**
	 * At `micro`, does today's count move INTO the header line? (See the 124 px
	 * budget at the top: a value row and a grid cannot both be paid for there, and
	 * the header row is already 36 px tall for the log button.)
	 *
	 * Conditional, because a box that cannot hold a grid even with the whole body
	 * still wants the big centred numeral rather than an empty panel — so the
	 * question is "does the chart fit when it has everything?", which the layout
	 * below asks again and gets the same answer.
	 *
	 * IT MUST NOT CHANGE THE HEADER'S HEIGHT, or `box.h` (which this reads) would
	 * depend on its own output and oscillate. {@link HEAD_VALUE_H} is what pins
	 * that.
	 */
	function hoistsValue(box: ContentBox): boolean {
		return box.tier === 'micro' && chartFits(box.w, box.h, box.tier);
	}
	/** The hoisted value's LAYOUT height — the 11 px title's line box, so a header
	 *  with the value in it measures exactly like one without. */
	const HEAD_VALUE_H = 13;

	/** What the unconfigured tile's invitation costs, as a reserve for the
	 *  placeholder grid under it. OVER-stated on purpose (see the branch): the
	 *  label is clamped to two lines and the app ships faces whose line box is half
	 *  again Inter's, so these are the tall cases — a 40 px circle beside one line,
	 *  or a 36 px circle above two 20 px ones. */
	const EMPTY_CHROME_ROW = 44;
	const EMPTY_CHROME_STACK = 36 + 8 + 2 * 20;
</script>

{#snippet chart(t: ContentTier)}
	{#if effView === 'histogram'}
		<MiniBars series={ser} {colorKey} {unit} axis={axisAt(t)} />
	{:else if effView === 'line'}
		<MiniLine series={ser} {colorKey} {unit} />
	{:else}
		<HeatmapGrid {counts} {colorKey} {end} {weeks} {unit} {target} labels={axisAt(t)} />
	{/if}
{/snippet}

<!-- What the window says, from `card` up. Stacked when it sits in the value
     COLUMN, because a 140 px column truncates "42 episodes in the past 14 weeks"
     to nothing useful. -->
{#snippet summary(t: ContentTier, oneLine: boolean)}
	{@const s = windowStats}
	{@const amount = `${fmtVal(s.total)}${unit ? ` ${unit}` : ''}`}
	{@const logged = `${s.days} days logged`}
	{#if oneLine}
		<span class="min-w-0 shrink-0 truncate text-[11px] leading-tight text-muted-foreground"
			>{amount} {spanWord}{tierAtLeast(t, 'rich') ? ` · ${logged}` : ''}</span
		>
	{:else}
		<div class="flex min-w-0 shrink-0 flex-col text-[11px] leading-tight text-muted-foreground">
			<span class="truncate">{amount}</span>
			<span class="truncate">{spanWord}</span>
			{#if tierAtLeast(t, 'rich')}<span class="truncate">{logged}</span>{/if}
		</div>
	{/if}
{/snippet}

<!-- The headline datum: today's count, the emoji beside it, the unit under it.
     Two branches, because a value that shares the body with a chart and one that
     IS the body are different layouts, not one layout at two sizes. `ownH` is the
     height the block really owns — the box only when it has the box to itself, or
     a grow branch sized off `box.h` overflows the summary line under it. -->
{#snippet hero(box: ContentBox, grow: boolean, sideW: number, ownH: number)}
	{@const t = box.tier}
	{#if grow}
		<!-- The value OWNS the height and centres in it (rule 6). Its type step is a
		     share of the MEASURED height, so the same branch fits the 64 px body of a
		     320-phone tile and the 38 px one edit mode leaves. -->
		{@const px = Math.max(20, Math.min(56, Math.round((ownH - CAPTION_H) * 0.82)))}
		<div class="flex h-full min-h-0 w-full min-w-0 flex-col">
			<span class="flex min-h-0 min-w-0 flex-1 items-center justify-center gap-1.5">
				{#if tracker?.emoji && !headerCarriesMark(t)}
					<span class="shrink-0 {EMOJI_TEXT[t]} leading-none">{tracker.emoji}</span>
				{/if}
				<span
					class="truncate font-display leading-none font-semibold tabular-nums"
					style="color: {textColor(colorKey)}; font-size: {px}px">{fmtVal(todayVal)}</span
				>
			</span>
			<span class="block shrink-0 truncate text-center text-[10px] text-muted-foreground"
				>{caption(t)}</span
			>
		</div>
	{:else}
		<div
			class="flex min-w-0 shrink-0 flex-col justify-center"
			style={sideW > 0 ? `width: ${sideW}px` : `height: ${HERO_H[t]}px`}
		>
			<span class="flex min-w-0 items-baseline gap-1.5">
				{#if tracker?.emoji && !headerCarriesMark(t)}
					<span class="shrink-0 {EMOJI_TEXT[t]} leading-none">{tracker.emoji}</span>
				{/if}
				<span
					class="truncate font-display {VALUE_TEXT[t]} leading-none font-semibold tabular-nums"
					style="color: {textColor(colorKey)}">{fmtVal(todayVal)}</span
				>
			</span>
			{#if tierAtLeast(t, 'micro')}
				<span class="mt-0.5 truncate text-[10px] leading-none text-muted-foreground"
					>{caption(t)}</span
				>
			{/if}
			<!-- In a side layout the summary belongs HERE — the value column is the
			     empty part of a landscape box, so it costs the chart no height. -->
			{#if sideW > 0 && tierAtLeast(t, 'card')}
				<div class="mt-2 min-w-0">{@render summary(t, false)}</div>
			{/if}
		</div>
	{/if}
{/snippet}

<!-- Header controls, primary last (right-most). The pencil is SECONDARY and drops
     below `card`, where a second 36 px button would eat the title (rule 7) —
     retro-editing stays reachable from any 2×2-or-larger placement. `micro` also
     parks today's COUNT in here ({@link hoistsValue}), left of the controls. -->
{#snippet controls(box: ContentBox)}
	{#if hoistsValue(box)}
		<!-- Fixed `HEAD_VALUE_H`, so the header measures the same with the value in
		     it as without: the numeral is set larger than its own box and overhangs
		     it optically (digits have no descender, so the ink still lands inside the
		     line). A taller row here would shrink the `box.h` that decided to hoist. -->
		<span
			class="flex shrink-0 items-center font-display text-[17px] leading-none font-semibold tabular-nums"
			style="height: {HEAD_VALUE_H}px; color: {textColor(colorKey)}"
			>{fmtVal(todayVal)}<span class="sr-only"> {unit || 'logged'} today</span></span
		>
	{/if}
	{#if editable && tierAtLeast(box.tier, 'card')}
		<button
			type="button"
			class="grid size-9 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
			disabled={editing}
			onclick={() => ((editorSeedDate = end), (editorOpen = true))}
			aria-label="Edit past days for {tracker?.name}"
		>
			<Pencil class="size-4" />
		</button>
	{/if}
	{#if canLog}
		<!-- THE GLYPH CARRIES THE AFFORDANCE, so it stays at foreground contrast. The
		     tinted border is decoration — it measures ~1.5:1 against the tile and can
		     never be the thing that says "button" — and tinting the `+` too takes the
		     one control rule 8 protects down to 2.7:1 on the light themes, under WCAG
		     2.2 SC 1.4.11's 3:1 for the information identifying a component. -->
		<button
			type="button"
			class="grid size-9 place-items-center rounded-lg border text-foreground transition-colors hover:bg-muted/60 disabled:opacity-50"
			style="border-color: color-mix(in srgb, {baseColor(colorKey)} 40%, transparent)"
			disabled={editing}
			onclick={log}
			aria-label="Log one for {tracker?.name} today"
		>
			<Plus class="size-4" />
		</button>
	{/if}
{/snippet}

{#if !ctx.resolveTracker}
	<WidgetShell {size} {editing}>
		{#snippet children(box)}
			<div class="relative flex h-full min-h-0 w-full min-w-0 flex-col items-center justify-center">
				<!-- A surface that OWNS the box, so an unavailable tile reads as a resting
				     panel rather than two glyphs in a void (rule 6). -->
				<span class="pointer-events-none absolute inset-0 rounded-lg bg-muted/25"></span>
				<BarChart3 class="relative size-5 shrink-0 text-muted-foreground" />
				<p class="relative mt-1 line-clamp-2 w-full text-center text-[11px] text-muted-foreground">
					{tierAtLeast(box.tier, 'strip') ? "Trackers aren't available here." : 'Not available'}
				</p>
			</div>
		{/snippet}
	</WidgetShell>
{:else if tracker === undefined && trackerId}
	<WidgetShell {size} {editing}>
		<div class="flex h-full items-center justify-center">
			<div class="size-8 animate-pulse rounded-full bg-muted/60"></div>
		</div>
	</WidgetShell>
{:else if !tracker}
	<!-- Unconfigured or deleted. ONE short line, no pitch (rule 3): the tile IS the
	     picker, so the whole body is the target that opens it.
	     RULE 6 BINDS HERE TOO, and the audit cannot see it: the dashed
	     `absolute inset-0` span stretches the probe's bounding box over the whole
	     cell, so a 36 px circle adrift in 616 × 932 — about 6% ink — scores a clean
	     100% fill. So the layout grows with the box instead, and the placeholder is
	     an EMPTY grid of the span this placement would really draw. -->
	<WidgetShell {size} {editing}>
		{#snippet children(box)}
			{@const t = box.tier}
			<!-- `box.wide` is width ALONE, so no part of this layout can feed back into
			     the fit decision below. -->
			{@const row = box.wide}
			{@const chromeH = row ? EMPTY_CHROME_ROW : EMPTY_CHROME_STACK}
			<!-- Is there room UNDER the chrome for the grid this tile is going to be?
			     Deliberately pessimistic: being wrong the other way leaves a top-pinned
			     lump over a void, while `HeatmapGrid` paints nothing when its region is
			     too small, so a near miss costs empty space and never a clipped cell. -->
			{@const grid = !!gridFit(box.w, box.h - chromeH - GAP, weeks, axisAt(t))}
			<button
				type="button"
				class="group relative flex h-full w-full min-w-0 flex-col rounded-lg transition-colors disabled:opacity-50 {grid
					? 'items-stretch'
					: 'items-center justify-center'}"
				disabled={editing}
				onclick={() => (configOpen = true)}
			>
				<span
					class="pointer-events-none absolute inset-0 rounded-lg border border-dashed bg-muted/20 transition-colors group-hover:bg-muted/40"
				></span>
				<span
					class="relative flex min-w-0 shrink-0 {row
						? 'flex-row items-center gap-2'
						: 'flex-col items-center'}"
				>
					<span
						class="flex shrink-0 items-center justify-center rounded-full bg-muted {row
							? 'size-10'
							: 'size-9'}"
					>
						<Plus class="{row ? 'size-5' : 'size-4'} text-primary" />
					</span>
					<!-- Clamped, not truncated (rule 5's multi-line form): a 124 px column in
					     OpenDyslexic turns one line of the call to action into "Set up a…",
					     and two lines are affordable everywhere it stacks. -->
					<span
						class="line-clamp-2 min-w-0 font-medium {row
							? 'text-left text-sm'
							: 'mt-2 w-full text-center text-xs'}"
					>
						Set up a tracker
					</span>
				</span>
				{#if grid}
					<!-- Every day is the faint "nothing logged" cell the real grid uses, so
					     nothing here can be mistaken for a reading. Hidden from assistive
					     tech and the pointer — the button's label is the whole control. -->
					<span
						aria-hidden="true"
						class="pointer-events-none relative min-h-0 w-full min-w-0 flex-1 opacity-70"
						style="margin-top: {GAP}px"
					>
						<HeatmapGrid counts={{}} {colorKey} {end} {weeks} labels={axisAt(t)} />
					</span>
				{/if}
			</button>
		{/snippet}
	</WidgetShell>
{:else}
	<!-- The header slot is claimed at EVERY tier, for every source — a `derived`
	     tracker has neither button, but its 124 px tile faces the same choice
	     between a numeral and a grid, and the hoisted count needs the row. Claiming
	     it when nothing renders costs the header's 6 px gap. -->
	<WidgetShell
		{size}
		{editing}
		title={tracker.name}
		icon={BarChart3}
		iconText={tracker.emoji}
		header
		action={controls}
		actionFrom="nano"
	>
		{#snippet children(box)}
			{@const t = box.tier}
			<!-- Implies `!wantSide`: a `micro` box is under one cell on both axes, so
			     `box.wide` is false there by construction. -->
			{@const hoisted = hoistsValue(box)}
			<!-- Two grid cells of width AND landscape. `tierAtLeast(t,'strip')` would
			     say yes inside a 124 px rail, the narrowest box on the board. -->
			{@const wantSide = box.landscape && box.wide}
			<!-- The summary is free in a side layout and costs a line plus a gap in a
			     stacked one, so it comes off the chart's budget only in the second. -->
			{@const wantsSummary = tierAtLeast(t, 'card')}
			{@const statH = wantsSummary && !wantSide ? STAT_H[t] : 0}
			{@const cw = wantSide ? box.w - HERO_W[t] - GAP : box.w}
			{@const ch = hoisted ? box.h : wantSide ? box.h : box.h - HERO_H[t] - GAP - statH}
			{@const withChart = t !== 'nano' && chartFits(cw, ch, t)}
			{@const side = wantSide && withChart}
			<!-- Its own line wherever the value column never materialised, the landscape
			     box whose chart did not fit included. -->
			{@const inlineStat = wantsSummary && !side}
			<div
				class="flex h-full min-h-0 w-full min-w-0 {side ? 'flex-row items-stretch' : 'flex-col'}"
				style="gap: {GAP}px"
			>
				{#if !hoisted}
					{@render hero(
						box,
						!withChart,
						side ? HERO_W[t] : 0,
						withChart ? HERO_H[t] : box.h - (inlineStat ? STAT_H[t] : 0)
					)}
				{/if}
				{#if inlineStat}
					{@render summary(t, true)}
				{/if}
				{#if withChart}
					<div class="min-h-0 min-w-0 flex-1">{@render chart(t)}</div>
				{/if}
			</div>
		{/snippet}
	</WidgetShell>
{/if}

{#if editorOpen && trackerId && tracker}
	<HeatmapEditor
		bind:open={editorOpen}
		{ctx}
		{trackerId}
		name={tracker.name}
		unit={tracker.unit}
		{colorKey}
		seedDate={editorSeedDate}
	/>
{/if}

<HeatmapConfig
	bind:open={configOpen}
	{ctx}
	{trackerId}
	initial={ctx.config}
	onsave={(cfg) => onConfigChange?.({ ...cfg })}
/>
