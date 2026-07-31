<script lang="ts">
	// The tracker widget: a heatmap / histogram / line VIEW over a shared tracker
	// (a named metric + dated series). The data source is the tracker entity, so
	// every placement of the same tracker shows one live series; logging or a
	// retroactive edit here updates them all. `manual` trackers log + edit here;
	// `derived` (ambient signal) and `external` are read-only (a derived tracker's
	// series is computed by the host).
	//
	// LAYOUT IS DRIVEN BY THE MEASURED BOX, not by the size token. `WidgetShell`
	// hands the body a `ContentBox`; the body asks it two questions and nothing
	// else — "how much layout can I afford" (`tier`) and "side by side or
	// stacked" (`landscape` + `wide`). The old code branched on `shapeOf(size)`,
	// which says a `tile` is `micro` whether the cell is 124px or 300px.
	//
	// A TRACKER EXISTS TO BE LOGGED TO (rule 8), so the log button is the one
	// thing that never moves: a real, visible, 36px `+` in the header at EVERY
	// size, including the 124px 1×1 — where the whole row used to be invisibly
	// clickable, logging a manual tracker and opening a derived one with no visual
	// difference between the two. A derived tracker (which cannot be logged) now
	// shows no button at all rather than a control that lies.
	//
	// The 124px budget, for the record: 124 − 2 border − 16 padding = 106 square,
	// of which the header (a 36px control plus its 6px gap) takes 42 and the value
	// block 38. The 26px left over cannot hold seven legible weekday rows
	// (`GRID_MIN_CELL_PX` × 7 + gaps = 61), so at that ONE box the grid drops and
	// the value owns the space. It comes back the moment the box can hold it — a
	// 430-phone tile fits the whole quarter at 9px cells.
	//
	// THE TILE IS THE WHOLE WIDGET: `heatmap` declares no `detail` in `registry.ts`
	// (DESIGN.md rule 4 names it), so no `onActivate` is passed. The shell would
	// otherwise paint the entire frame as pressable — cursor, hover, and a full-tile
	// `role="button"` on a read-only tracker — for a press that only pushes
	// `?w=heatmap` onto history and renders nothing. Restore it in the same change
	// that lands a detail component, not before.
	import type { WidgetProps } from '../../types.js';
	import { trackerSignalDef } from '@pendi/types';
	import { tierAtLeast, type ContentBox, type ContentTier } from '../../sizes.js';
	import WidgetShell from '../../widget-shell.svelte';
	import { Plus, Pencil, BarChart3 } from '@lucide/svelte';
	import { todayISO, addDays, dayWindow, series, gridFit, type ISODate } from './cells.js';
	import { baseColor } from './palette.js';
	import HeatmapGrid from './heatmap-grid.svelte';
	import MiniBars from './mini-bars.svelte';
	import MiniLine from './mini-line.svelte';
	import HeatmapConfig from './config.svelte';
	import HeatmapEditor from './editor.svelte';

	// `onOpen` is deliberately NOT destructured: there is no detail surface to open
	// (see the note above), and a tile that looks pressable and does nothing is
	// worse than one that doesn't.
	let { ctx, size, editing, configuring, onConfigureDone, onConfigChange }: WidgetProps = $props();

	// ── config UI ownership (board gear ⇄ our modal) ──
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

	// ── per-placement config ──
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

	// ── the shared tracker ──
	const tracker = $derived(trackerId ? ctx.resolveTracker?.(trackerId) : undefined);
	const end = todayISO();
	const windowDays = $derived(SPAN_DAYS[span]);
	const isDerived = $derived(tracker?.source === 'derived');

	// `derived` source: the host computes the per-day series from the tracker's
	// ambient signal spec (reactive + cached; `undefined` while loading). `manual`
	// / `external` trackers read their stored `data.counts`.
	const derivedCounts = $derived(
		isDerived && trackerId && ctx.getTrackerSeries
			? ctx.getTrackerSeries(trackerId, addDays(end, -(windowDays - 1)), end)
			: undefined
	);
	const counts = $derived<Record<ISODate, number>>(
		tracker ? (isDerived ? (derivedCounts ?? {}) : tracker.data.counts) : {}
	);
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

	// What the WINDOW says, as opposed to what today says. Two facts the headline
	// number cannot carry — how much in total, and on how many days — and the whole
	// reason a 2×2 is worth more than a 1×1 (rule 2): before this, a 616 × 616 block
	// showed exactly the same two facts as a 124px tile. Both are datums, not a
	// gloss on them, and neither is a streak: nothing here rewards a run or mourns
	// a break (rule 9).
	const SPAN_WORD: Record<HeatSpan, string> = {
		month: 'this month',
		quarter: 'this quarter',
		year: 'this year'
	};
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

	// Honor the configured representation at EVERY size, including the smallest
	// tile — the chart never silently swaps to another type. What DOES change with
	// the box is whether there is room for one at all.
	const effView = $derived<HeatView>(view);

	// ── the widget's own chrome, as numbers ─────────────────────────────────────
	// `box.h`/`box.w` are the whole body, so anything else this body paints has to
	// come off before asking "does a chart still fit?" (rule 2). These are the
	// heights/widths the value block is RENDERED at, not estimates — a guess here
	// is the overflow it was meant to prevent.

	/** Height of the value block when it sits above the chart: the numeral's line
	 *  box (`leading-none`, so exactly the type step) + 2px + the caption's own
	 *  `leading-none` line box.
	 *
	 *  `micro` pays the twelve px for the caption like every other tier: an
	 *  unlabelled numeral above a heatmap dense with logged days reads as a total
	 *  and contradicts the grid, and "today" is the one word that fixes it. It
	 *  costs the grid nothing at 159 (the cell is pinned by the width there, so the
	 *  same fourteen weeks fit either way) and `nano` is one glyph by definition. */
	const HERO_H: Record<ContentTier, number> = {
		nano: 26,
		micro: 38,
		strip: 40,
		rail: 44,
		card: 48,
		rich: 56
	};
	/** Height of the summary line under the value in a STACKED layout, its top gap
	 *  included. Zero below `card`: a 124–181px tile spends every px it has on the
	 *  headline number and the grid. In a SIDE layout it costs nothing at all — it
	 *  goes in the value column, which is the part of those boxes that was empty. */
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
	/** The tracker's emoji, sized to sit beside the numeral without leading it. */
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
	 *  rather than shrink it" call `gridFit` makes for the heatmap. */
	const MIN_TREND_PX = 28;

	function log() {
		if (canLog && trackerId && !editing) ctx.logTracker?.(trackerId);
	}
	function fmtVal(v: number): string {
		return Number.isInteger(v) ? `${v}` : v.toFixed(1);
	}
	/** Month marks are a `rich` extra; a tile shows the days, not the axis. */
	const axisAt = (t: ContentTier) => tierAtLeast(t, 'rich');
	/** Does the configured representation fit this region WHOLE? For the heatmap
	 *  that is `gridFit`'s answer (seven legible weekday cells and at least a month
	 *  of them); a trend just needs enough thickness to read. */
	function chartFits(w: number, h: number, t: ContentTier): boolean {
		if (!(w > 0) || !(h > 0)) return false;
		if (effView === 'heatmap') return !!gridFit(w, h, weeks, axisAt(t));
		return w >= 48 && h >= MIN_TREND_PX + (axisAt(t) ? 12 : 0);
	}
	/** The caption under the value. The unit is a DATUM ("2 episodes", not "2") and
	 *  "today" is what makes the number legible — but only one of them fits below
	 *  `strip`, and it is "today": the header is already carrying the noun (it says
	 *  "Episodes"), so spending that line on the unit says the same word twice and
	 *  leaves the number unqualified. */
	function caption(t: ContentTier): string {
		if (!unit) return 'today';
		return tierAtLeast(t, 'strip') ? `${unit} today` : 'today';
	}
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

<!-- What the window says, from `card` up. One line where it sits under the value
     in a stacked layout, stacked itself where it sits in the value COLUMN — a
     140px column truncates "42 episodes this quarter" to nothing useful. -->
{#snippet summary(t: ContentTier, oneLine: boolean)}
	{@const s = windowStats}
	{@const amount = `${fmtVal(s.total)}${unit ? ` ${unit}` : ''}`}
	{@const logged = `${s.days} days logged`}
	{#if oneLine}
		<span class="min-w-0 shrink-0 truncate text-[11px] leading-tight text-muted-foreground"
			>{amount} {SPAN_WORD[span]}{tierAtLeast(t, 'rich') ? ` · ${logged}` : ''}</span
		>
	{:else}
		<div class="flex min-w-0 shrink-0 flex-col text-[11px] leading-tight text-muted-foreground">
			<span class="truncate">{amount}</span>
			<span class="truncate">{SPAN_WORD[span]}</span>
			{#if tierAtLeast(t, 'rich')}<span class="truncate">{logged}</span>{/if}
		</div>
	{/if}
{/snippet}

<!-- The headline datum: today's count, the tracker's emoji beside it, the unit
     under it. Two branches, because a value that shares the body with a chart and
     one that IS the body are different layouts, not the same one at two sizes.
     `ownH` is the height the block really owns, which is the box only when it has
     the box to itself — a grow branch sized off `box.h` while a summary line sits
     under it is the overflow this arithmetic exists to prevent. -->
{#snippet hero(box: ContentBox, grow: boolean, sideW: number, ownH: number)}
	{@const t = box.tier}
	{#if grow}
		<!-- The value OWNS the height (`flex-1`) and centres inside it, with the unit
		     pinned under it — not a lump hugging its own content at one edge. Its
		     type step is a share of the MEASURED height, capped by the height it is a
		     share of, so the same branch fits the 64px body of a 320-phone tile and
		     the 38px one it becomes the moment the board goes into edit mode. -->
		{@const px = Math.max(20, Math.min(56, Math.round((ownH - CAPTION_H) * 0.82)))}
		<div class="flex h-full min-h-0 w-full min-w-0 flex-col">
			<span class="flex min-h-0 min-w-0 flex-1 items-center justify-center gap-1.5">
				{#if tracker?.emoji}
					<span class="shrink-0 {EMOJI_TEXT[t]} leading-none">{tracker.emoji}</span>
				{/if}
				<span
					class="truncate font-display leading-none font-semibold tabular-nums"
					style="color: {baseColor(colorKey)}; font-size: {px}px">{fmtVal(todayVal)}</span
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
				{#if tracker?.emoji}
					<span class="shrink-0 {EMOJI_TEXT[t]} leading-none">{tracker.emoji}</span>
				{/if}
				<span
					class="truncate font-display {VALUE_TEXT[t]} leading-none font-semibold tabular-nums"
					style="color: {baseColor(colorKey)}">{fmtVal(todayVal)}</span
				>
			</span>
			{#if tierAtLeast(t, 'micro')}
				<span class="mt-0.5 truncate text-[10px] leading-none text-muted-foreground"
					>{caption(t)}</span
				>
			{/if}
			<!-- In a side layout the window summary belongs HERE: the value column is
			     the empty part of a landscape box, and putting it there costs the chart
			     no height at all. -->
			{#if sideW > 0 && tierAtLeast(t, 'card')}
				<div class="mt-2 min-w-0">{@render summary(t, false)}</div>
			{/if}
		</div>
	{/if}
{/snippet}

<!-- Header controls, primary last (right-most). The log `+` is a real 36px target
     at every tier; the pencil is SECONDARY and drops below `card`, where a second
     36px button would eat the title — retro-editing stays reachable from any
     2×2-or-larger placement, and every day in there is a full-size target. -->
{#snippet controls(box: ContentBox)}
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
		<button
			type="button"
			class="grid size-9 place-items-center rounded-lg border transition-colors hover:bg-muted/60 disabled:opacity-50"
			style="border-color: color-mix(in srgb, {baseColor(colorKey)} 40%, transparent)"
			disabled={editing}
			onclick={log}
			aria-label="Log one for {tracker?.name} today"
		>
			<Plus class="size-4" style="color: {baseColor(colorKey)}" />
		</button>
	{/if}
{/snippet}

{#if !ctx.resolveTracker}
	<WidgetShell {size} {editing}>
		{#snippet children(box)}
			<div class="relative flex h-full min-h-0 w-full min-w-0 flex-col items-center justify-center">
				<!-- A calm surface that OWNS the box, so an unavailable tile reads as a
				     resting panel rather than two glyphs floating in a void (rule 6). -->
				<span class="pointer-events-none absolute inset-0 rounded-lg bg-muted/25"></span>
				<BarChart3 class="relative size-5 shrink-0 text-muted-foreground" />
				<p class="relative mt-1 line-clamp-2 w-full text-center text-[11px] text-muted-foreground">
					{tierAtLeast(box.tier, 'strip') ? "Trackers aren't available here." : 'Not available'}
				</p>
			</div>
		{/snippet}
	</WidgetShell>
{:else if tracker === undefined && trackerId}
	<!-- loading -->
	<WidgetShell {size} {editing}>
		<div class="flex h-full items-center justify-center">
			<div class="size-8 animate-pulse rounded-full bg-muted/60"></div>
		</div>
	</WidgetShell>
{:else if !tracker}
	<!-- Unconfigured or deleted. ONE short line, no pitch: the tile IS the picker,
	     so the whole body is the target that opens it — an empty slot that fills its
	     box, not a caption hanging in the middle of one. -->
	<WidgetShell {size} {editing}>
		{#snippet children(box)}
			<button
				type="button"
				class="group relative flex h-full w-full min-w-0 flex-col items-center justify-center rounded-lg transition-colors disabled:opacity-50"
				disabled={editing}
				onclick={() => (configOpen = true)}
			>
				<span
					class="pointer-events-none absolute inset-0 rounded-lg border border-dashed bg-muted/20 transition-colors group-hover:bg-muted/40"
				></span>
				<span
					class="relative flex size-9 shrink-0 items-center justify-center rounded-full bg-muted"
				>
					<Plus class="size-4 text-primary" />
				</span>
				<span
					class="relative mt-2 w-full min-w-0 truncate text-center font-medium {tierAtLeast(
						box.tier,
						'card'
					)
						? 'text-sm'
						: 'text-xs'}"
				>
					Set up a tracker
				</span>
			</button>
		{/snippet}
	</WidgetShell>
{:else}
	<WidgetShell
		{size}
		{editing}
		title={tracker.name}
		header
		action={canLog || editable ? controls : undefined}
		actionFrom={canLog ? 'nano' : 'card'}
	>
		{#snippet children(box)}
			{@const t = box.tier}
			<!-- Side by side only where there are genuinely two grid cells of width AND
			     the box is landscape; `tierAtLeast(t,'strip')` would say yes inside a
			     124px rail, which is the narrowest box on the board. -->
			{@const wantSide = box.landscape && box.wide}
			<!-- The summary is free in a side layout (it goes in the value column) and
			     costs its own line plus a gap in a stacked one, so it comes off the
			     chart's budget only in the second case. -->
			{@const wantsSummary = tierAtLeast(t, 'card')}
			{@const statH = wantsSummary && !wantSide ? STAT_H[t] : 0}
			{@const cw = wantSide ? box.w - HERO_W[t] - GAP : box.w}
			{@const ch = wantSide ? box.h : box.h - HERO_H[t] - GAP - statH}
			{@const withChart = t !== 'nano' && chartFits(cw, ch, t)}
			{@const side = wantSide && withChart}
			<!-- It goes in the value column when there IS one, and on its own line
			     otherwise — including the landscape box whose chart did not fit, where
			     the column never materialised. -->
			{@const inlineStat = wantsSummary && !side}
			<div
				class="flex h-full min-h-0 w-full min-w-0 {side ? 'flex-row items-stretch' : 'flex-col'}"
				style="gap: {GAP}px"
			>
				{@render hero(
					box,
					!withChart,
					side ? HERO_W[t] : 0,
					withChart ? HERO_H[t] : box.h - (inlineStat ? STAT_H[t] : 0)
				)}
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
