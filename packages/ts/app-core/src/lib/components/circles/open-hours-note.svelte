<script lang="ts">
	// One calm line under a "share my free time" switch. Sharing hands over the free
	// time in your day plan, but your open hours NARROW it first — 6–9 PM on weekdays
	// shares a wide-open Tuesday afternoon as nothing at all, which reads as a broken
	// graph rather than as a setting doing its job.
	import type { AvailabilityWindow, Weekday } from '@pendi/types';
	import { resolve } from '$app/paths';
	import { api } from '$lib/api.js';
	import { formatClock } from '$lib/time-format.js';

	let { class: className = '' }: { class?: string } = $props();

	let windows = $state<AvailabilityWindow[] | null>(null);
	$effect(() => {
		let active = true;
		api
			.getAvailabilityWindows()
			.then((w) => {
				if (active) windows = w;
			})
			.catch(() => {
				/* the note is an explanation, never a blocker */
			});
		return () => {
			active = false;
		};
	});

	// Only weekly windows with no circle attached RESTRICT the baseline; a one-time
	// or circle-committed one adds time instead. The authority is
	// AvailabilityService.windowedFreeIntervals.
	const restricting = $derived(
		(windows ?? []).filter((w) => (w.kind ?? 'weekly') === 'weekly' && !w.circleId)
	);

	const DAY_LABEL: Record<Weekday, string> = {
		MO: 'Mon',
		TU: 'Tue',
		WE: 'Wed',
		TH: 'Thu',
		FR: 'Fri',
		SA: 'Sat',
		SU: 'Sun'
	};
	const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR'];
	const WEEKEND = ['SA', 'SU'];
	const sameSet = (a: string[], b: string[]) =>
		a.length === b.length && b.every((d) => a.includes(d));
	function daysLabel(days: Weekday[]): string {
		if (days.length === 7) return 'Every day';
		if (sameSet(days, WEEKDAYS)) return 'Weekdays';
		if (sameSet(days, WEEKEND)) return 'Weekends';
		return days.map((d) => DAY_LABEL[d]).join(', ');
	}
	const windowLabel = (w: AvailabilityWindow) =>
		`${daysLabel(w.days)} ${formatClock(w.start)}–${formatClock(w.end)}`;
</script>

{#if windows}
	<p class="text-xs text-muted-foreground {className}">
		{#if restricting.length}
			Only your open hours are shared: {restricting
				.slice(0, 2)
				.map(windowLabel)
				.join(', ')}{restricting.length > 2 ? `, +${restricting.length - 2} more` : ''}.
		{:else}
			Every free hour in your day is shared.
		{/if}
		<a
			class="underline underline-offset-2 hover:text-foreground"
			href={resolve('/social/availability')}>Change</a
		>
	</p>
{/if}
