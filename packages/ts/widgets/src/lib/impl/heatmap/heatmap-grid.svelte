<script lang="ts">
	// A GitHub-style cell heatmap that FITS its measured box — cells are sized to
	// the smaller of (width/cols, height/rows) so 7 weekday rows always fit, never
	// overflow. Two layouts: `weeks` (weeks as columns, the year/quarter view) and
	// `month` (a calendar month grid). Pure presentational: counts in, styled cells
	// out. Two shading modes: with a `target` (the tracker's daily goal) each day is
	// judged against it (met → colored + a circle, short → ramped by value ÷ target);
	// with NO target, days are judged RELATIVE to their own distribution (low outliers
	// → outline, around-the-mean → colored, high outliers → colored + a circle).
	// Optional `onPick` makes each day tappable (retro-edit).
	import {
		weekColumns,
		monthGrid,
		stats,
		classify,
		classifyTarget,
		midWeight,
		fmtShort,
		type ISODate,
		MONTH_LABELS,
		parseISO
	} from './cells.js';
	import { cellBorder, cellFill, fracBg } from './palette.js';
	import { createTip } from './tip.svelte.js';
	import ChartTip from './chart-tip.svelte';

	let {
		counts,
		colorKey,
		end,
		mode = 'weeks',
		weeks = 20,
		year,
		month,
		unit = '',
		target,
		weekStart = 0,
		labels = false,
		onPick
	}: {
		counts: Record<ISODate, number>;
		colorKey?: string;
		end: ISODate;
		mode?: 'weeks' | 'month';
		weeks?: number;
		year?: number;
		month?: number;
		unit?: string;
		/** The tracker's daily goal. When set (> 0), cells shade by fraction of it. */
		target?: number;
		weekStart?: number;
		labels?: boolean;
		onPick?: (date: ISODate) => void;
	} = $props();

	let cw = $state(0);
	let ch = $state(0);

	// Hover (pointer) / tap (touch) tooltip showing the day's date + count.
	const tip = createTip();
	let wrap = $state<HTMLElement | null>(null);
	let wrapW = $state(0);

	const cols = $derived.by<(ISODate | null)[][]>(() => {
		if (mode === 'month') {
			const now = parseISO(end);
			const rows = monthGrid(year ?? now.getFullYear(), month ?? now.getMonth() + 1, weekStart);
			// month grid is row-major (weeks as rows); transpose isn't needed — we
			// render row-major below, so just return rows.
			return rows;
		}
		return weekColumns(end, weeks, weekStart);
	});

	const rowCount = $derived(mode === 'month' ? cols.length : 7);
	const colCount = $derived(mode === 'month' ? 7 : cols.length);
	const labelH = $derived(labels ? 12 : 0);
	const gap = 2;

	// Square cells sized to FIT the box. Rows are the fixed constraint (7 weekdays,
	// or the month's weeks), so size the cell to the height; a month grid also fits
	// its 7 columns to the width. Capped so a tall box doesn't balloon the cells.
	const cell = $derived.by(() => {
		if (cw <= 0 || ch <= 0) return 10;
		const byH = (ch - labelH - gap * (rowCount - 1)) / rowCount;
		if (mode === 'month') {
			const byW = (cw - gap * (colCount - 1)) / colCount;
			return Math.max(3, Math.floor(Math.min(byW, byH)));
		}
		return Math.max(3, Math.min(16, Math.floor(byH)));
	});
	// In weeks mode, render only the most RECENT columns that fit the width, so the
	// grid never spills outside its box (columns are chronological, newest last).
	const fitCols = $derived(cw <= 0 ? colCount : Math.max(1, Math.floor((cw + gap) / (cell + gap))));
	const visibleCols = $derived(
		mode === 'weeks' && cols.length > fitCols ? cols.slice(cols.length - fitCols) : cols
	);
	const radius = $derived(Math.max(1, Math.round(cell * 0.22)));
	// With a daily goal, shade each day by how much of it was met; otherwise judge each
	// day against its OWN distribution (low outliers → outline, middle band → colored,
	// high outliers → centered dot). `dist` is only used in the no-target mode.
	const hasTarget = $derived(typeof target === 'number' && target > 0);
	const dist = $derived(stats(Object.values(counts)));
	// Only draw the outlier dot when the cell is big enough to actually read it.
	const dot = $derived(cell >= 7 ? Math.max(3, Math.round(cell * 0.42)) : 0);

	// Month labels across the top of a `weeks` grid: the column index where each
	// month first appears.
	const monthMarks = $derived.by(() => {
		if (mode !== 'weeks' || !labels) return [] as { col: number; label: string }[];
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
</script>

<div bind:this={wrap} bind:clientWidth={wrapW} class="relative h-full w-full">
	<div
		bind:clientWidth={cw}
		bind:clientHeight={ch}
		role="presentation"
		class="flex h-full w-full items-center justify-center overflow-hidden"
		onpointerleave={tip.leave}
	>
		<div class="flex flex-col" style="gap: {gap}px">
			{#if labels && mode === 'weeks'}
				<div class="relative" style="height: {labelH}px">
					{#each monthMarks as m (m.col)}
						<span
							class="absolute text-[9px] text-muted-foreground"
							style="left: {m.col * (cell + gap)}px">{m.label}</span
						>
					{/each}
				</div>
			{/if}
			<div
				class="grid"
				style="gap: {gap}px; {mode === 'month'
					? `grid-template-columns: repeat(${colCount}, ${cell}px);`
					: `grid-auto-flow: column; grid-template-rows: repeat(7, ${cell}px); grid-auto-columns: ${cell}px;`}"
			>
				{#each visibleCols as group, gi (gi)}
					{#each group as iso, ci (ci)}
						{#if iso == null}
							<div style="width: {cell}px; height: {cell}px"></div>
						{:else}
							{@const v = counts[iso] ?? 0}
							{@const tier = hasTarget ? classifyTarget(v, target ?? 0) : classify(v, dist)}
							{@const bg = hasTarget
								? tier === 'empty'
									? 'transparent'
									: fracBg(v / (target ?? 1), colorKey)
								: cellFill(tier, midWeight(v, dist), colorKey)}
							{@const bd = cellBorder(tier, colorKey)}
							{@const vlabel = `${v}${unit ? ` ${unit}` : ''}`}
							{@const dlabel = fmtShort(iso)}
							{#if onPick}
								<button
									type="button"
									class="relative cursor-pointer p-0 transition-transform hover:scale-110 focus:scale-110 focus:outline-none"
									style="width: {cell}px; height: {cell}px; border-radius: {radius}px; background: {bg}; border: {bd}"
									aria-label="{dlabel}: {vlabel}"
									onpointerenter={(e) => tip.enter(e, wrap, vlabel, dlabel)}
									onpointermove={(e) => tip.move(e, wrap, vlabel, dlabel)}
									onpointerdown={(e) => tip.tap(e, wrap, vlabel, dlabel)}
									onclick={() => onPick(iso)}
								>
									{#if tier === 'high' && dot > 0}
										<span
											class="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full"
											style="width: {dot}px; height: {dot}px; background: var(--background)"
										></span>
									{/if}
								</button>
							{:else}
								<div
									class="relative"
									role="img"
									aria-label="{dlabel}: {vlabel}"
									style="width: {cell}px; height: {cell}px; border-radius: {radius}px; background: {bg}; border: {bd}"
									onpointerenter={(e) => tip.enter(e, wrap, vlabel, dlabel)}
									onpointermove={(e) => tip.move(e, wrap, vlabel, dlabel)}
									onpointerdown={(e) => tip.tap(e, wrap, vlabel, dlabel)}
								>
									{#if tier === 'high' && dot > 0}
										<span
											class="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full"
											style="width: {dot}px; height: {dot}px; background: var(--background)"
										></span>
									{/if}
								</div>
							{/if}
						{/if}
					{/each}
				{/each}
			</div>
		</div>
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
