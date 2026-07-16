<script lang="ts">
	// A GitHub-style cell heatmap that FITS its measured box — cells are sized to
	// the smaller of (width/cols, height/rows) so 7 weekday rows always fit, never
	// overflow. Two layouts: `weeks` (weeks as columns, the year/quarter view) and
	// `month` (a calendar month grid). Pure presentational: counts + scale in,
	// tinted cells out; an optional `onPick` makes each day tappable (retro-edit).
	import { weekColumns, monthGrid, type ISODate, MONTH_LABELS, parseISO } from './cells.js';
	import { fracBg } from './palette.js';

	let {
		counts,
		scale,
		colorKey,
		end,
		mode = 'weeks',
		weeks = 20,
		year,
		month,
		unit = '',
		weekStart = 0,
		labels = false,
		onPick
	}: {
		counts: Record<ISODate, number>;
		scale: number;
		colorKey?: string;
		end: ISODate;
		mode?: 'weeks' | 'month';
		weeks?: number;
		year?: number;
		month?: number;
		unit?: string;
		weekStart?: number;
		labels?: boolean;
		onPick?: (date: ISODate) => void;
	} = $props();

	let cw = $state(0);
	let ch = $state(0);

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

	const fmt = (iso: ISODate) => {
		const d = parseISO(iso);
		return `${MONTH_LABELS[d.getMonth()]} ${d.getDate()}`;
	};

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

<div
	bind:clientWidth={cw}
	bind:clientHeight={ch}
	class="flex h-full w-full items-center justify-center overflow-hidden"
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
						{@const frac = scale > 0 ? v / scale : 0}
						{#if onPick}
							<button
								type="button"
								class="cursor-pointer border-0 p-0 transition-transform hover:scale-110 focus:scale-110 focus:outline-none"
								style="width: {cell}px; height: {cell}px; border-radius: {radius}px; background: {fracBg(
									frac,
									colorKey
								)}"
								title="{fmt(iso)}: {v}{unit ? ` ${unit}` : ''}"
								aria-label="{fmt(iso)}: {v} {unit}"
								onclick={() => onPick(iso)}
							></button>
						{:else}
							<div
								style="width: {cell}px; height: {cell}px; border-radius: {radius}px; background: {fracBg(
									frac,
									colorKey
								)}"
								title="{fmt(iso)}: {v}{unit ? ` ${unit}` : ''}"
							></div>
						{/if}
					{/if}
				{/each}
			{/each}
		</div>
	</div>
</div>
