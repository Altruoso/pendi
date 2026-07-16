<script lang="ts">
	// A GitHub-style cell heatmap that FITS its measured box — cells are sized to
	// the smaller of (width/cols, height/rows) so 7 weekday rows always fit, never
	// overflow. Weeks are columns (the year/quarter view). Pure presentational:
	// counts in, styled cells out, shaded by the shared `cellVisual` (so a day looks
	// identical here and in the retro-edit calendar). Two shading modes live in that
	// helper: with a `target` (the daily goal) days are judged against it; without,
	// they're judged relative to their own distribution. `onPick` makes each day a
	// tappable/keyboard-navigable button (roving tabindex + arrow keys).
	import {
		weekColumns,
		stats,
		fmtShort,
		type ISODate,
		MONTH_LABELS,
		parseISO
	} from './cells.js';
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
		labels = false,
		onPick
	}: {
		counts: Record<ISODate, number>;
		colorKey?: string;
		end: ISODate;
		weeks?: number;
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

	const cols = $derived<(ISODate | null)[][]>(weekColumns(end, weeks, weekStart));

	const colCount = $derived(cols.length);
	const labelH = $derived(labels ? 12 : 0);
	const gap = 2;

	// Square cells sized to FIT the box height (7 weekday rows are the constraint),
	// capped so a tall box doesn't balloon them.
	const cell = $derived.by(() => {
		if (cw <= 0 || ch <= 0) return 10;
		const byH = (ch - labelH - gap * 6) / 7;
		return Math.max(3, Math.min(16, Math.floor(byH)));
	});
	// Render only the most RECENT columns that fit the width, so the grid never
	// spills outside its box (columns are chronological, newest last).
	const fitCols = $derived(cw <= 0 ? colCount : Math.max(1, Math.floor((cw + gap) / (cell + gap))));
	const visibleCols = $derived(cols.length > fitCols ? cols.slice(cols.length - fitCols) : cols);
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

	// Flatten the visible grid into ONE chronological list (column-major = oldest→
	// newest), so the keyboard can rove across days with a single tab stop.
	const flatCells = $derived(visibleCols.flat().filter((d): d is ISODate => d != null));
	const cellIdx = $derived(new Map(flatCells.map((iso, i) => [iso, i])));
	let focusIdx = $state(-1);
	// Default focus to the most recent day; clamp when the visible range shrinks.
	const activeIdx = $derived(
		flatCells.length === 0
			? 0
			: focusIdx < 0
				? flatCells.length - 1
				: Math.min(focusIdx, flatCells.length - 1)
	);

	function onGridKey(e: KeyboardEvent) {
		if (!onPick || flatCells.length === 0) return;
		let next = activeIdx;
		switch (e.key) {
			case 'ArrowUp':
				next = activeIdx - 1;
				break;
			case 'ArrowDown':
				next = activeIdx + 1;
				break;
			case 'ArrowLeft':
				next = activeIdx - 7;
				break;
			case 'ArrowRight':
				next = activeIdx + 7;
				break;
			case 'Home':
				next = 0;
				break;
			case 'End':
				next = flatCells.length - 1;
				break;
			default:
				return;
		}
		e.preventDefault();
		next = Math.max(0, Math.min(flatCells.length - 1, next));
		focusIdx = next;
		wrap?.querySelector<HTMLElement>(`[data-cellidx="${next}"]`)?.focus();
	}

	// Month labels across the top: the column index where each month first appears.
	const monthMarks = $derived.by(() => {
		if (!labels) return [] as { col: number; label: string }[];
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
			{#if labels}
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
				style="gap: {gap}px; grid-auto-flow: column; grid-template-rows: repeat(7, {cell}px); grid-auto-columns: {cell}px;"
				onkeydown={onGridKey}
				role={onPick ? 'grid' : undefined}
				aria-label={onPick ? 'Daily counts — arrow keys to move, Enter to edit a day' : undefined}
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
							{#if onPick}
								<button
									type="button"
									class="relative cursor-pointer p-0 transition-transform hover:scale-110 focus:scale-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
									style="width: {cell}px; height: {cell}px; border-radius: {radius}px; background: {cv.bg}; border: {cv.border}"
									aria-label="{dlabel}: {vlabel}"
									data-cellidx={cellIdx.get(iso)}
									tabindex={cellIdx.get(iso) === activeIdx ? 0 : -1}
									onpointerenter={(e) => tip.enter(e, wrap, vlabel, dlabel)}
									onpointermove={(e) => tip.move(e, wrap, vlabel, dlabel)}
									onpointerdown={(e) => tip.tap(e, wrap, vlabel, dlabel)}
									onclick={() => onPick(iso)}
								>
									{#if cv.tier === 'high' && dot > 0}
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
									style="width: {cell}px; height: {cell}px; border-radius: {radius}px; background: {cv.bg}; border: {cv.border}"
									onpointerenter={(e) => tip.enter(e, wrap, vlabel, dlabel)}
									onpointermove={(e) => tip.move(e, wrap, vlabel, dlabel)}
									onpointerdown={(e) => tip.tap(e, wrap, vlabel, dlabel)}
								>
									{#if cv.tier === 'high' && dot > 0}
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
