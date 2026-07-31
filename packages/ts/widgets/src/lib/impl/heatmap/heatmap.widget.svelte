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
	// of which the header (a 36px control plus its 6px gap) takes 42, leaving 64.
	// A dedicated value block costs 38 of that + a 4px gap and leaves 22 — under
	// the 61 that seven legible weekday rows need (`GRID_MIN_CELL_PX` × 7 + gaps),
	// which is how the smallest tile ended up as one 56px digit and the word
	// "today", with the heatmap itself dropped. So AT `micro` THE COUNT MOVES INTO
	// THE HEADER (`hoistsValue`), where the row is already 36px tall for the log
	// button and a number costs nothing, and the grid takes the whole 64: twelve
	// weeks at 124, the full quarter from 144 up. The value block below is the
	// fallback for the boxes where even that is not enough — a 124 × 98 tile in
	// edit mode, where the tile really is one number.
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
	import { shellShowsMark } from '../../shell-metrics.js';
	import { Plus, Pencil, BarChart3 } from '@lucide/svelte';
	import { todayISO, addDays, dayWindow, series, gridFit, type ISODate } from './cells.js';
	import { baseColor, textColor } from './palette.js';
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
	/** Is the tracker's emoji already in the header at this tier? The body draws it
	 *  beside the count, and two copies of the same mark on one tile is noise — but
	 *  a rail drops the header's mark to save its title, and there the body's copy
	 *  is the only thing identifying WHICH tracker this is. `header` is forced on
	 *  below, so the header exists at every tier above `nano`. */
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

	// What the WINDOW says, as opposed to what today says. Two facts the headline
	// number cannot carry — how much in total, and on how many days — and the whole
	// reason a 2×2 is worth more than a 1×1 (rule 2): before this, a 616 × 616 block
	// showed exactly the same two facts as a 124px tile. Both are datums, not a
	// gloss on them, and neither is a streak: nothing here rewards a run or mourns
	// a break (rule 9).
	//
	// NAME THE WINDOW, NOT A CALENDAR PERIOD. Every span is a TRAILING run of days
	// ending today, so "this quarter" was simply false: the `quarter` window is 98
	// days, which on any date spans four calendar months — the tile said "this
	// quarter" directly above a month axis reading Apr · May · Jun · Jul. On 5
	// January a "year" window is mostly last year. A wrong line is worse than no
	// line, so it says what the window IS. Derived from `windowDays` rather than
	// written out per span, so re-tuning `SPAN_DAYS` cannot make the copy lie again.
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
	 *  `micro` no longer PAYS this in the normal case — the count sits in the
	 *  header there (`hoistsValue`) and the grid gets the whole body. The number
	 *  below is what the fallback costs: the boxes with no room for a grid at all
	 *  (a 124 × 98 tile in edit mode), where the value is the tile and the caption
	 *  is what stops an unlabelled numeral reading as a window total. `nano` is one
	 *  glyph by definition. */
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

	/**
	 * At `micro`, does today's count move INTO the header line?
	 *
	 * The 124px and 144px tiles are the two boxes where a dedicated value row and
	 * a grid cannot both be paid for. Reserving one spent 38px + 4px of a 64px
	 * body on a numeral and left 22px for the chart — under the 61px seven legible
	 * weekday rows need — so the whole tile became one 56px digit and the word
	 * "today" (rule 2 backwards: the widget's own subject dropped so its caption
	 * could stay). Moved into the header the number costs NOTHING: the row is
	 * already 36px tall because the log button lives there, and the grid gets the
	 * entire body — twelve weeks at 124, the whole quarter at 144.
	 *
	 * Conditional, because a box that cannot hold a grid even with the whole body
	 * (a 124 × 98 tile in edit mode) still wants the big centred numeral rather
	 * than an empty panel — so this asks the real question, "does the chart fit
	 * when it has everything?", and the layout below reads the same answer.
	 *
	 * IT MUST NOT CHANGE THE HEADER'S HEIGHT, or `box.h` (which this reads) would
	 * depend on its own output and oscillate. That is what {@link HEAD_VALUE_H}
	 * pins: the hoisted block is exactly as tall as the title's own line box, and
	 * the numeral overhangs it optically instead of pushing the row taller.
	 */
	function hoistsValue(box: ContentBox): boolean {
		return box.tier === 'micro' && chartFits(box.w, box.h, box.tier);
	}
	/** The hoisted value's LAYOUT height — the 11px title's line box, so a header
	 *  with the value in it measures exactly like one without. */
	const HEAD_VALUE_H = 13;

	/** What the unconfigured tile's invitation costs, as a reserve for the
	 *  placeholder grid under it. OVER-stated on purpose (see the note at the
	 *  branch): the label is clamped to two lines and the app ships faces whose
	 *  line box is half again Inter's, so these are the tall cases — 40px circle
	 *  beside one line, or 36px circle above two 20px ones. */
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

<!-- What the window says, from `card` up. One line where it sits under the value
     in a stacked layout, stacked itself where it sits in the value COLUMN — a
     140px column truncates "42 episodes this quarter" to nothing useful. -->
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
     2×2-or-larger placement, and every day in there is a full-size target.
     `micro` also parks today's COUNT in here (see `hoistsValue`), left of the
     controls: it is not a control, but the header line is the only row on a 124px
     tile that the grid is not already paying for. -->
{#snippet controls(box: ContentBox)}
	{#if hoistsValue(box)}
		<!-- Fixed `HEAD_VALUE_H`, so the header measures the same with the value in
		     it as without: the numeral is set larger than its own box and overhangs
		     it optically (digits have no descender, so the ink still lands inside the
		     line). Anything that made this row taller would shrink `box.h`, which is
		     what decided to hoist in the first place. -->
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
		     tinted border is decoration (it measures ~1.5:1 against the tile and can
		     never be the thing that says "button"); tinting the `+` as well took the
		     one control rule 8 exists to protect down to 2.7:1 on the light themes —
		     under both WCAG 2.2 SC 1.4.11's 3:1 for the visual information
		     identifying a component and PRODUCT.md's "AA on every theme/accent
		     pairing we ship". The hue is still on this button, in its outline. -->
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
	     so the whole body is the target that opens it.
	     RULE 6 BINDS HERE TOO, and this is the branch that gets away with breaking
	     it: the dashed `absolute inset-0` span stretches the audit's bounding box
	     over the whole cell, so a 36px circle adrift in 616 × 932 — about 6% ink —
	     scores a clean 0 violations and a 100% fill. So the layout grows with the
	     box instead: from `card` up the chrome becomes a real header row and an
	     EMPTY grid of the span this widget would draw fills the rest. That is an
	     honest placeholder rather than decoration — it is literally the shape the
	     tile takes once a tracker is picked, at the size it will be. -->
	<WidgetShell {size} {editing}>
		{#snippet children(box)}
			{@const t = box.tier}
			<!-- The invitation on one line where a label really fits beside the circle —
			     `box.wide` is the SDK's own answer to that, and it is width alone, so no
			     part of this layout can feed back into the decision below. -->
			{@const row = box.wide}
			{@const chromeH = row ? EMPTY_CHROME_ROW : EMPTY_CHROME_STACK}
			<!-- Is there room UNDER the chrome for the grid this tile is going to be?
			     Deliberately pessimistic (`EMPTY_CHROME_*` reserve the two-line, tall-
			     face case), because being wrong in the other direction is what leaves a
			     top-pinned lump over a void. `HeatmapGrid` measures its own region and
			     paints nothing when it cannot fit, so a near miss costs a little empty
			     space and never a clipped cell. -->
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
					<!-- Clamped, not truncated: "Set up a tracker" is the call to action, and
					     a 124px column in OpenDyslexic turns one line of it into "Set up a…".
					     Two lines are affordable everywhere it stacks (rule 5 allows the
					     clamp; it is the ellipsis on the CTA itself that is not affordable). -->
					<span
						class="line-clamp-2 min-w-0 font-medium {row
							? 'text-left text-sm'
							: 'mt-2 w-full text-center text-xs'}"
					>
						Set up a tracker
					</span>
				</span>
				{#if grid}
					<!-- The window this placement is already configured for, drawn with no
					     data in it: every day is the faint "nothing logged" cell the real
					     grid uses, so nothing here can be mistaken for a reading. Hidden
					     from assistive tech and from the pointer — the button's own label
					     is the whole accessible control. -->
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
	<!-- The header slot is claimed at EVERY tier, for every source. It is the log
	     button on a `manual` tracker and the pencil from `card` up on an `external`
	     one — but it is also where `micro` parks today's count, and a `derived`
	     tracker (which has neither button) needs that just as much: its 124px tile
	     has the same choice between a numeral and a grid. The cost of claiming it
	     when nothing renders is the header's 6px gap; the cost of not claiming it is
	     that read-only trackers keep the layout finding 1 is about. -->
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
			<!-- `micro` spends its header line on the count and gives the WHOLE body to
			     the grid (`hoistsValue`). It implies `!wantSide` — a `micro` box is under
			     one cell on both axes, so `box.wide` is false there by construction. -->
			{@const hoisted = hoistsValue(box)}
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
			{@const ch = hoisted ? box.h : wantSide ? box.h : box.h - HERO_H[t] - GAP - statH}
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
