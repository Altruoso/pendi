<script lang="ts">
	// A compact, READ-ONLY window onto an ambient signal — the reverse of the
	// Tracker widget. Given a day→count map it draws a tiny sparkline plus one warm
	// stat (a gentle streak or the window total), so a pursuit card / rhythm row /
	// chat header can show "how this has been going" with zero setup. No logging,
	// no chrome; the same `series`/`momentum` math the full widget uses.
	import { series, momentum, todayISO, addDays, type ISODate } from './cells.js';
	import MiniLine from './mini-line.svelte';

	let {
		counts,
		colorKey,
		unit,
		windowDays = 30,
		end = todayISO(),
		variant = 'sparkline',
		loading = false
	}: {
		counts: Record<ISODate, number>;
		colorKey?: string;
		unit?: string;
		/** How many days back the sparkline spans. */
		windowDays?: number;
		/** The last (right-most) day; defaults to today. */
		end?: ISODate;
		/** `streak` leads with the current run (rhythms); `sparkline` with the total. */
		variant?: 'sparkline' | 'streak';
		loading?: boolean;
	} = $props();

	const points = $derived(series(counts, end, windowDays, 'day'));
	const stats = $derived(momentum(counts, end, windowDays));
	const hasData = $derived(points.some((p) => p.value > 0));

	// The lead stat + its quiet caption, framed encouragingly (never as pressure).
	const lead = $derived.by(() => {
		if (variant === 'streak') {
			const s = stats.currentStreak;
			if (s > 0) return { value: `${s}`, caption: s === 1 ? 'day in a row' : 'days in a row' };
			if (stats.daysSinceLast != null)
				return {
					value: '',
					caption:
						stats.daysSinceLast === 1 ? 'done yesterday' : `${stats.daysSinceLast} days since`
				};
			return { value: '', caption: 'not yet' };
		}
		const total = stats.windowTotal;
		return {
			value: total > 0 ? `${Math.round(total)}` : '',
			caption: `${unit ?? 'total'} · ${windowDays}d`
		};
	});
</script>

<div class="flex items-center gap-2.5" aria-busy={loading}>
	<div class="h-8 min-w-0 flex-1 {loading ? 'animate-pulse opacity-40' : ''}">
		{#if hasData}
			<MiniLine series={points} {colorKey} />
		{:else}
			<div class="h-full w-full rounded-md bg-muted/40"></div>
		{/if}
	</div>
	<div class="shrink-0 text-right leading-tight">
		{#if lead.value}
			<span class="text-sm font-semibold tabular-nums">{lead.value}</span>
		{/if}
		<span class="block text-[0.65rem] text-muted-foreground">{lead.caption}</span>
	</div>
</div>
