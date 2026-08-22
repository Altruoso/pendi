<script lang="ts">
	// A cell heatmap that FILLS its measured box. `gridFit` (cells.ts) decides the
	// whole layout from the box alone — orientation, the cell's two sides, and how
	// many bands the window folds into — so a day cell here is a RECTANGLE and may
	// be banded. Pure presentational otherwise: counts in, styled cells out, shaded
	// by the shared `cellVisual`, so a day looks identical here and in the
	// retro-edit calendar.
	//
	// READ-ONLY, deliberately. A day cell is 7–20 px on every box a phone board
	// hands out — an order under `TAP_MIN_PX`, and rule 7 drops a control that
	// cannot hold that rather than shrinking it. Editing a past day lives on the
	// widget's Edit button, which opens the month calendar, where a day is a real
	// target.
	import {
		weekColumns,
		fmtShort,
		gridFit,
		gridSpanPx,
		GRID_BAND_GAP_PX,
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
	// …and the bands read in the same direction: the oldest run first, the one
	// containing today last, so a short final band is a calendar's ragged last row.
	const bands = $derived.by(() => {
		if (!fit) return [] as (ISODate | null)[][][];
		const out: (ISODate | null)[][][] = [];
		for (let i = 0; i < visibleCols.length; i += fit.perBand)
			out.push(visibleCols.slice(i, i + fit.perBand));
		return out;
	});
	// The cell's two sides in BOX coordinates. `weekday` is always the side across
	// the seven weekdays, so which of w/h it is depends on the orientation.
	const cellW = $derived(fit ? (fit.vertical ? fit.weekday : fit.week) : 0);
	const cellH = $derived(fit ? (fit.vertical ? fit.week : fit.weekday) : 0);
	const shortSide = $derived(Math.min(cellW, cellH));
	const radius = $derived(Math.max(1, Math.round(shortSide * 0.22)));
	// Computed once per series; `dist` only bites in the no-target mode.
	const shade = $derived<ShadeContext>({
		hasTarget: typeof target === 'number' && target > 0,
		target: target ?? 0,
		dist: stats(Object.values(counts)),
		colorKey
	});
	// The SHORT side decides, or an oblong cell draws a dot wider than itself.
	const dot = $derived(shortSide >= 7 ? Math.max(3, Math.round(shortSide * 0.42)) : 0);

	// Positioned by week index WITHIN the band, so the same numbers serve both
	// orientations and every band.
	const monthMarks = $derived.by(() => {
		if (!labels || !fit) return [] as { col: number; label: string }[][];
		let last = -1;
		return bands.map((band) => {
			const out: { col: number; label: string }[] = [];
			band.forEach((col, i) => {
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
	});

	const step = $derived((fit?.week ?? 0) + GRID_GAP_PX);
	/** A band's extent along the week axis — the label track's own length. */
	const bandMajor = (n: number) => gridSpanPx(n, fit?.week ?? 0);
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
			<!-- Bands stack along the MINOR axis (the one carrying the weekdays), so
			     they run the same way round as the weekday rows do. -->
			<div class="flex {fit.vertical ? 'flex-row' : 'flex-col'}" style="gap: {GRID_BAND_GAP_PX}px">
				{#each bands as band, bi (bi)}
					<div class="flex {fit.vertical ? 'flex-row' : 'flex-col'}" style="gap: {GRID_GAP_PX}px">
						{#if labels}
							<!-- Sized in the cross axis only, so the band's own box is unchanged
							     by it. Down the side the marks are right-aligned against the grid;
							     across the top they start at their week's column. -->
							<div
								class="relative shrink-0"
								style={fit.vertical
									? `width: ${GRID_LABEL_W_PX}px; height: ${bandMajor(band.length)}px`
									: `height: ${GRID_LABEL_H_PX}px; width: ${bandMajor(band.length)}px`}
							>
								{#each monthMarks[bi] ?? [] as m (m.col)}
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
								? `grid-template-columns: repeat(7, ${cellW}px); grid-auto-rows: ${cellH}px;`
								: `grid-template-rows: repeat(7, ${cellH}px); grid-auto-columns: ${cellW}px;`}"
							role="presentation"
						>
							{#each band as group, gi (gi)}
								{#each group as iso, ci (ci)}
									{#if iso == null}
										<div style="width: {cellW}px; height: {cellH}px"></div>
									{:else}
										{@const v = counts[iso] ?? 0}
										{@const cv = cellVisual(v, shade)}
										{@const vlabel = `${v}${unit ? ` ${unit}` : ''}`}
										{@const dlabel = fmtShort(iso)}
										<div
											class="relative"
											role="img"
											aria-label="{dlabel}: {vlabel}"
											style="width: {cellW}px; height: {cellH}px; border-radius: {radius}px; background: {cv.bg}; border: {cv.border}"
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
				{/each}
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
