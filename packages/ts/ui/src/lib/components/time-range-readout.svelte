<script lang="ts" module>
	import { formatClock, formatDuration } from '@pendi/types';

	/**
	 * "9:00–9:45 AM" (12h, a shared AM/PM said once) or "09:00–09:45" (24h) —
	 * the compact span for a CTA ("Add event · 9:00–9:45 AM"). Ends past
	 * midnight wrap to the next day's clock.
	 */
	export function formatClockRange(startMin: number, durationMin: number, hour12: boolean): string {
		const start = formatClock(startMin % 1440, hour12);
		const end = formatClock((startMin + durationMin) % 1440, hour12);
		if (hour12) {
			const [sBody, sPeriod] = start.split(' ');
			const ePeriod = end.split(' ')[1];
			if (sPeriod === ePeriod) return `${sBody}–${end}`;
		}
		return `${start}–${end}`;
	}
</script>

<script lang="ts">
	import { cn } from '$lib/utils.js';

	/**
	 * The do-the-math strip for any start+duration form: renders the arithmetic
	 * the user would otherwise do in their head — "9:00 → 9:45 AM · 45m" — live
	 * from minutes-since-midnight + duration. Purely presentational; `hour12` is
	 * an explicit prop (no ambient preference), like every @pendi/ui time piece.
	 */
	let {
		startMin,
		durationMin,
		hour12 = false,
		class: className
	}: {
		startMin: number;
		durationMin: number;
		hour12?: boolean;
		class?: string;
	} = $props();

	const start = $derived(formatClock(startMin % 1440, hour12));
	const end = $derived(formatClock((startMin + durationMin) % 1440, hour12));
	const nextDay = $derived(startMin + durationMin >= 1440);
</script>

<p
	class={cn(
		'flex items-center justify-center gap-1.5 rounded-xl border bg-muted/40 px-3 py-2 text-sm tabular-nums',
		className
	)}
>
	<span class="font-medium">{start}</span>
	<span aria-hidden="true" class="text-muted-foreground">→</span>
	<span class="font-medium"
		>{end}{#if nextDay}<span class="text-muted-foreground"> +1</span>{/if}</span
	>
	<span class="text-muted-foreground">· {formatDuration(durationMin)}</span>
</p>
