<script lang="ts">
	import DayPlanCalendar, { type DayPlanCalendarEntry } from '@pendi/ui/day-plan-calendar';
	import * as Card from '@pendi/ui/card';
	import { Button } from '@pendi/ui/button';
	import { getLocalTimeZone, now as zonedNow, today } from '@internationalized/date';
	import { api, API_URL } from '$lib/api';

	// Connectivity check against the build-time API origin.
	let apiOk = $state<boolean | null>(null);
	$effect(() => {
		api.ping().then((ok) => (apiOk = ok));
	});

	const tz = getLocalTimeZone();
	const base = today(tz);
	const isoToday = (offset: number) => base.add({ days: offset }).toString();

	// Sample plan — replace with data from @pendi/client. Holistic mix of kinds.
	const entries: DayPlanCalendarEntry[] = [
		{ date: isoToday(0), time: '07:30', title: 'Morning walk', kind: 'movement', energy: 'medium' },
		{ date: isoToday(0), time: '09:00', title: 'Deep work', kind: 'work', energy: 'high' },
		{
			date: isoToday(0),
			time: '13:00',
			title: 'Lunch with Sam',
			kind: 'connection',
			energy: 'medium'
		},
		{ date: isoToday(1), time: '08:00', title: 'Slow morning', kind: 'rest', energy: 'low' },
		{ date: isoToday(2), time: '18:30', title: 'Cook dinner', kind: 'meal', energy: 'medium' },
		{ date: isoToday(3), time: '20:00', title: 'Read', kind: 'personal', energy: 'low' }
	];

	const hour = zonedNow(tz).hour;
	const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
</script>

<main class="mx-auto max-w-3xl px-5 py-10">
	<header class="mb-8 space-y-1">
		<p class="text-sm text-muted-foreground">{greeting}.</p>
		<h1 class="font-display text-3xl font-semibold tracking-tight">
			Let's shape a day worth living.
		</h1>
	</header>

	<Card.Root>
		<Card.Header>
			<Card.Title>Your month</Card.Title>
			<Card.Description>A calm view of how your days are taking shape.</Card.Description>
		</Card.Header>
		<Card.Content>
			<DayPlanCalendar {entries} onSelectDay={(d) => console.log('select', d)} />
		</Card.Content>
	</Card.Root>

	<div class="mt-6 flex justify-center">
		<Button>Plan today</Button>
	</div>

	<p class="mt-8 flex items-center justify-center gap-2 text-xs text-muted-foreground">
		<span
			class="inline-block size-2 rounded-full {apiOk === null
				? 'bg-muted-foreground/40'
				: apiOk
					? 'bg-kind-movement'
					: 'bg-destructive'}"
		></span>
		API {apiOk === null ? 'checking' : apiOk ? 'connected' : 'unreachable'} · {API_URL}
	</p>
</main>
