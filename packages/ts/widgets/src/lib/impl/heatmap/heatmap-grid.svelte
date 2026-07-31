<script lang="ts">
	// A GitHub-style cell heatmap that FILLS its measured box. `gridFit` (cells.ts)
	// decides two things from the box alone: which way round the grid runs — weeks
	// ACROSS with the seven weekdays down (the classic row), or weeks DOWN with the
	// weekdays across (a calendar column) — and how big a day cell can be while the
	// whole window still fits. Whichever orientation shows more of the window wins.
	//
	// That replaces the old "size to the height, cap at 16px, trim the width": in a
	// 616 × 300 strip the cap left a 252 × 124 grid floating in the middle (rule 6),
	// and in a 124px rail the trim cut a quarter down to five weeks. When the window
	// will not fit at a legible cell we still trim to the most RECENT weeks rather
	// than shrinking cells into texture — legibility first, then history.
	//
	// Pure presentational: counts in, styled cells out, shaded by the shared
	// `cellVisual` (so a day looks identical here and in the retro-edit calendar).
	// Two shading modes live in that helper: with a `target` (the daily goal) days
	// are judged against it; without, they're judged relative to their own
	// distribution.
	//
	// READ-ONLY, deliberately. Days used to be individual buttons, but a day cell is
	// 7–20px on every box a phone board hands out — an order under `TAP_MIN_PX`, and
	// rule 7 says a control that can't hold that is dropped, not shrunk. Editing a
	// past day lives on the widget's Edit button, which opens the month calendar
	// where a day is a real target.
	import {
		weekColumns,
		fmtShort,
		gridFit,
		GRID_GAP_PX,
		GRID_LABEL_H_PX,
		GRID_LABEL_W_PX
	} from './cells.js';
	import type { ISODate } from './cells.js';
	import { MONTH_LABELS, parseISO, stats } from './cells.js';
	import { cellVisual, type ShadeContext } from './palette.js';
	import { createTip } from './tip.svelte.js';
	import ChartTip from './chart-tip.svelte';

	let {
		counts,
		colorKey,
		end,
		weeks = 20,
		unit = '',
		target,
		weekStart = 0,
		labels = false
	}: {
		counts: Record<ISODate, number>;
		colorKey?: string;
		end: ISODate;
		weeks?: number;
		unit?: string;
		/** The tracker's daily goal. When set (> 0), cells shade by fraction of it. */
		target?: number;
		weekStart?: number;
		/** Month marks along the grid's leading edge — a `rich` extra, never on a tile. */
		labels?: boolean;
	} = $props();

	let cw = $state(0);
	let ch = $state(0);

	// Hover (pointer) / tap (touch) tooltip showing the day's date + count.
	const tip = createTip();
	let wrap = $state<HTMLElement | null>(null);
	let wrapW = $state(0);

	const cols = $derived<(ISODate | null)[][]>(weekColumns(end, weeks, weekStart));

	// The one layout decision, taken from the measured box. `null` before the box
	// is measured (and in a box too small for seven legible weekdays), which paints
	// nothing rather than a first frame of sub-pixel cells that then jumps.
	const fit = $derived(gridFit(cw, ch, cols.length, labels));
	// Columns are chronological, newest last — so a trim keeps the RECENT end.
	const visibleCols = $derived(fit ? cols.slice(Math.max(0, cols.length - fit.weeks)) : []);
	const cell = $derived(fit?.cell ?? 0);
	const radius = $derived(Math.max(1, Math.round(cell * 0.22)));
	// The shading inputs, computed once per series (`dist` only bites in no-target mode).
	const shade = $derived<ShadeContext>({
		hasTarget: typeof target === 'number' && target > 0,
		target: target ?? 0,
		dist: stats(Object.values(counts)),
		colorKey
	});
	// Only draw the outlier dot when the cell is big enough to actually read it.
	const dot = $derived(cell >= 7 ? Math.max(3, Math.round(cell * 0.42)) : 0);

	// Month marks run along the grid's leading edge: across the top when weeks run
	// across, down the left when they run down. Positioned by week index, so the
	// same numbers serve both orientations.
	const monthMarks = $derived.by(() => {
		if (!labels || !fit) return [] as { col: number; label: string }[];
		const out: { col: number; label: string }[] = [];
		let last = -1;
		visibleCols.forEach((col, i) => {
			const first = col.find((d) => d);
			if (!first) return;
			const m = parseISO(first).getMonth();
			if (m !== last) {
				out.push({ col: i, label: MONTH_LABELS[m] });
				last = m;
			}
		});
		return out;
	});

	const step = $derived(cell + GRID_GAP_PX);
</script>

<div bind:this={wrap} bind:clientWidth={wrapW} class="relative h-full w-full">
	<div
		bind:clientWidth={cw}
		bind:clientHeight={ch}
		role="presentation"
		class="flex h-full w-full items-center justify-center overflow-hidden"
		onpointerleave={tip.leave}
	>
		{#if fit}
			<div class="flex {fit.vertical ? 'flex-row' : 'flex-col'}" style="gap: {GRID_GAP_PX}px">
				{#if labels}
					<!-- The label track sits on the grid's leading edge and is sized in the
					     cross axis only, so the grid's own box is unchanged by it. Down the
					     side the marks are right-aligned against the grid; across the top
					     they start at their week's column. -->
					<div
						class="relative shrink-0"
						style={fit.vertical
							? `width: ${GRID_LABEL_W_PX}px; height: ${fit.h}px`
							: `height: ${GRID_LABEL_H_PX}px; width: ${fit.w}px`}
					>
						{#each monthMarks as m (m.col)}
							<span
								class="absolute text-[9px] leading-none text-muted-foreground"
								style={fit.vertical
									? `top: ${m.col * step}px; right: 4px`
									: `left: ${m.col * step}px`}>{m.label}</span
							>
						{/each}
					</div>
				{/if}
				<div
					class="grid"
					style="gap: {GRID_GAP_PX}px; grid-auto-flow: {fit.vertical
						? 'row'
						: 'column'}; {fit.vertical
						? `grid-template-columns: repeat(7, ${cell}px); grid-auto-rows: ${cell}px;`
						: `grid-template-rows: repeat(7, ${cell}px); grid-auto-columns: ${cell}px;`}"
					role="presentation"
				>
					{#each visibleCols as group, gi (gi)}
						{#each group as iso, ci (ci)}
							{#if iso == null}
								<div style="width: {cell}px; height: {cell}px"></div>
							{:else}
								{@const v = counts[iso] ?? 0}
								{@const cv = cellVisual(v, shade)}
								{@const vlabel = `${v}${unit ? ` ${unit}` : ''}`}
								{@const dlabel = fmtShort(iso)}
								<div
									class="relative"
									role="img"
									aria-label="{dlabel}: {vlabel}"
									style="width: {cell}px; height: {cell}px; border-radius: {radius}px; background: {cv.bg}; border: {cv.border}"
									onpointerenter={(e) => tip.enter(e, wrap, vlabel, dlabel)}
									onpointermove={(e) => tip.move(e, wrap, vlabel, dlabel)}
									onpointerdown={(e) => tip.tap(e, wrap, vlabel, dlabel)}
								>
									{#if cv.tier === 'high' && dot > 0}
										<span
											class="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full"
											style="width: {dot}px; height: {dot}px; background: var(--background)"
										></span>
									{/if}
								</div>
							{/if}
						{/each}
					{/each}
				</div>
			</div>
		{/if}
	</div>
	{#if tip.data}
		<ChartTip
			x={tip.data.x}
			y={tip.data.y}
			w={wrapW}
			value={tip.data.value}
			date={tip.data.date}
			{colorKey}
		/>
	{/if}
</div>
