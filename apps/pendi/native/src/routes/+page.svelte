<script lang="ts">
	// Native runs the SAME @pendi/engine locally — fully offline, no API.
	// (Profile would come from a local Tauri store; sample shown here.)
	import type { OnboardingProfile } from '@pendi/types';
	import { getLocalTimeZone, today } from '@internationalized/date';
	import { generateDayPlan } from '@pendi/engine';
	import DayTimeline from '@pendi/ui/day-timeline';

	const profile: OnboardingProfile = {
		name: 'You',
		age: 30,
		sex: 'prefer_not_to_say',
		wake: '07:00',
		sleep: '23:00',
		amenities: ['gym', 'kitchen', 'park'],
		interests: [
			{ label: 'guitar', cadencePerWeek: 3 },
			{ label: 'reading', cadencePerWeek: 7 }
		],
		location: { label: 'Local' }
	};

	const date = today(getLocalTimeZone()).toString();
	const plan = generateDayPlan(profile, date);
</script>

<main class="mx-auto max-w-2xl px-5 py-10 pb-28">
	<header class="mb-7 space-y-1">
		<p class="text-sm text-muted-foreground">On-device · offline</p>
		<h1 class="font-display text-3xl font-semibold tracking-tight">{plan.intro}</h1>
	</header>
	<DayTimeline blocks={plan.blocks} energyCurve={plan.energyCurve} {date} now />
</main>
