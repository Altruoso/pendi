<script lang="ts">
	// The fuller, expanded trend for one tracker: the last `windowDays` as daily
	// bars (the @pendi/ui Sparkline primitive) with the tracker's target as a soft
	// dashed goal line, plus one warm stat line. The bigger sibling of
	// TrackerMini — same counts blob in, same palette, just more room. Read-only;
	// loading and empty states stay calm placeholders, never an error.
	import Sparkline from '@pendi/ui/sparkline';
	import { series, momentum, todayISO, fmtShort, type ISODate } from './cells.js';
	import { baseColor } from './palette.js';

	let {
		counts,
		colorKey,
		unit,
		target,
		windowDays = 30,
		end = todayISO(),
		loading = false
	}: {
		counts: Record<ISODate, number>;
		colorKey?: string;
		unit?: string;
		/** Optional daily goal — a gentle dashed guide, never a fail line. */
		target?: number;
		windowDays?: number;
		/** The last (right-most) day; defaults to today. */
		end?: ISODate;
		loading?: boolean;
	} = $props();

	const pts = $derived(series(counts, end, windowDays, 'day'));
	const stats = $derived(momentum(counts, end, windowDays));
	const hasData = $derived(pts.some((p) => p.value > 0));
	const color = $derived(baseColor(colorKey));

	const statLine = $derived.by(() => {
		const total = Math.round(stats.windowTotal * 10) / 10;
		const lead = `${total} ${unit ?? 'total'} in ${windowDays} days`;
		return stats.currentStreak > 1 ? `${lead} · ${stats.currentStreak} days in a row` : lead;
	});
</script>

<div class="space-y-1.5" aria-busy={loading}>
	{#if loading}
		<div class="h-24 animate-pulse rounded-lg bg-muted"></div>
	{:else if hasData}
		<Sparkline
			data={pts.map((p) => p.value)}
			variant="bars"
			height={96}
			{color}
			goal={target}
			markLast
			ariaLabel="Daily counts over the last {windowDays} days"
		/>
		<div class="flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
			<span class="shrink-0">
				{fmtShort(pts[0].key)} – {end === todayISO() ? 'today' : fmtShort(pts[pts.length - 1].key)}
			</span>
			<span class="truncate text-right">{statLine}</span>
		</div>
	{:else}
		<div
			class="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground"
		>
			Nothing here for the last {windowDays} days yet. This fills in as the days do.
		</div>
	{/if}
</div>
