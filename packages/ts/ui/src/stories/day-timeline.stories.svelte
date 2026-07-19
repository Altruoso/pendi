<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import DayTimeline from '$lib/components/day-timeline.svelte';
	import type { EnergyPoint, PlanBlock, WeatherEvent } from '@pendi/types';
	import { getLocalTimeZone, today } from '@internationalized/date';

	const tz = getLocalTimeZone();
	const dateIso = today(tz).toString();
	const at = (time: string) => `${dateIso}T${time}:00`;

	let seq = 0;
	const mkBlock = (
		over: Partial<PlanBlock> & Pick<PlanBlock, 'title' | 'start' | 'end'>
	): PlanBlock => {
		seq += 1;
		return {
			id: `blk-${seq}`,
			uid: `uid-${seq}`,
			recurring: false,
			kind: 'personal',
			energy: 'medium',
			recommendation: '',
			activityType: 'other',
			energyRequirement: 0.3,
			expectedEnergyDelta: 0,
			value: 0.5,
			...over
		};
	};

	// A warm, holistic day: work sits beside rest, meals, movement, and people.
	const fullDay: PlanBlock[] = [
		mkBlock({
			title: 'Morning routine',
			start: at('07:00'),
			end: at('07:45'),
			kind: 'personal',
			energy: 'low',
			recommendation: 'Ease in gently: shower, stretch, a slow coffee by the window.'
		}),
		mkBlock({
			title: 'Breakfast',
			start: at('07:45'),
			end: at('08:30'),
			kind: 'meal',
			energy: 'low',
			activityType: 'meal',
			recommendation: 'Something unhurried. The day can wait fifteen minutes.'
		}),
		mkBlock({
			title: 'Deep work: thesis chapter',
			start: at('09:00'),
			end: at('11:30'),
			kind: 'work',
			energy: 'high',
			activityType: 'focus',
			energyRequirement: 0.7,
			value: 0.9,
			appeal: 'love',
			recommendation: 'Your sharpest hours. Draft the results section while the house is quiet.',
			phases: {
				warmUpMin: 15,
				wrapUpMin: 10,
				wrapUp: 'Note where you stopped and the next paragraph to write.'
			}
		}),
		mkBlock({
			title: 'Walk in the park',
			start: at('11:30'),
			end: at('12:00'),
			kind: 'movement',
			energy: 'medium',
			activityType: 'movement',
			expectedEnergyDelta: 0.15,
			recommendation: 'A loop outside resets the afternoon.'
		}),
		mkBlock({
			title: 'Lunch',
			start: at('12:30'),
			end: at('13:15'),
			kind: 'meal',
			energy: 'low',
			activityType: 'meal',
			recommendation: 'Away from the desk counts double.'
		}),
		mkBlock({
			title: 'Admin and follow-ups',
			start: at('13:30'),
			end: at('15:00'),
			kind: 'work',
			energy: 'medium',
			activityType: 'focus',
			appeal: 'dread',
			activation: { firstStep: 'Open the inbox and answer just the top one.' },
			recommendation: 'The shallow pile, while energy is lower anyway.'
		}),
		mkBlock({
			title: 'Afternoon rest',
			start: at('15:00'),
			end: at('15:30'),
			kind: 'rest',
			energy: 'low',
			activityType: 'rest',
			expectedEnergyDelta: 0.2,
			recommendation: 'Twenty quiet minutes. No screen needed.'
		}),
		mkBlock({
			title: 'Climbing gym',
			start: at('17:00'),
			end: at('18:15'),
			kind: 'movement',
			energy: 'high',
			activityType: 'movement',
			category: 'exercise',
			interest: 'climbing',
			energyRequirement: 0.6,
			recommendation: 'Project the blue route you eyed last week.'
		}),
		mkBlock({
			title: 'Dinner with Maya',
			start: at('19:00'),
			end: at('20:15'),
			kind: 'connection',
			energy: 'medium',
			activityType: 'leisure',
			value: 0.8,
			recommendation: 'The new ramen place. Phones stay in pockets.'
		}),
		mkBlock({
			title: 'Guitar practice',
			start: at('20:45'),
			end: at('21:30'),
			kind: 'personal',
			energy: 'low',
			activityType: 'leisure',
			category: 'practice',
			interest: 'guitar',
			recommendation: 'Ten slow minutes on the barre chords, then just play.'
		})
	];

	// A believable circadian arc: morning climb, post-lunch dip, evening wind-down.
	const energyCurve: EnergyPoint[] = [
		{ minutes: 420, value: 0.35 },
		{ minutes: 480, value: 0.55 },
		{ minutes: 555, value: 0.8 },
		{ minutes: 645, value: 0.85 },
		{ minutes: 735, value: 0.6 },
		{ minutes: 800, value: 0.45 },
		{ minutes: 900, value: 0.55 },
		{ minutes: 1020, value: 0.7 },
		{ minutes: 1140, value: 0.6 },
		{ minutes: 1260, value: 0.4 },
		{ minutes: 1350, value: 0.2 }
	];

	const weatherEvents: WeatherEvent[] = [
		{ startLocal: '08:00', endLocal: '10:00', kind: 'drizzle', label: 'Light drizzle' },
		{ startLocal: '14:00', endLocal: '16:30', kind: 'gusty', label: 'Gusty winds' },
		{ startLocal: '19:30', endLocal: '21:00', kind: 'thunderstorm', label: 'Thunderstorm' }
	];

	// Two engagements sharing the late morning, so the lanes pack side by side.
	const overlappingDay: PlanBlock[] = [
		fullDay[2],
		mkBlock({
			title: 'Team standup',
			start: at('10:00'),
			end: at('10:30'),
			kind: 'connection',
			energy: 'medium',
			recommendation: 'Quick sync, camera optional.'
		}),
		fullDay[4],
		fullDay[7]
	];

	// Looking back at a day: some blocks landed, one slipped, one still waits.
	const reviewedDay: PlanBlock[] = [
		mkBlock({
			title: 'Morning pages',
			start: at('07:30'),
			end: at('08:00'),
			kind: 'personal',
			energy: 'low',
			outcome: 'success',
			recommendation: 'Three pages, no editing.'
		}),
		mkBlock({
			title: 'Gym session',
			start: at('08:30'),
			end: at('09:30'),
			kind: 'movement',
			energy: 'high',
			activityType: 'movement',
			category: 'exercise',
			outcome: 'fail',
			recommendation: 'Legs day, or a brisk walk if the gym feels far.'
		}),
		mkBlock({
			title: 'Publish the release notes',
			start: at('10:00'),
			end: at('11:00'),
			kind: 'work',
			energy: 'medium',
			activityType: 'focus',
			blockedBy: 'Waiting on the final review from Sam',
			recommendation: 'Ready to ship the moment the review lands.'
		}),
		mkBlock({
			title: 'Lunch',
			start: at('12:00'),
			end: at('12:45'),
			kind: 'meal',
			energy: 'low',
			activityType: 'meal',
			outcome: 'success',
			recommendation: 'Leftovers, warmed properly.'
		})
	];

	const { Story } = defineMeta({
		title: 'Components/DayTimeline',
		component: DayTimeline,
		tags: ['autodocs'],
		argTypes: {
			blocks: { control: 'object', description: 'PlanBlock[] for the day' },
			energyCurve: { control: 'object', description: 'Predicted energy points for the rail' },
			date: { control: 'text', description: 'ISO date (YYYY-MM-DD) this plan is for' },
			wake: { control: 'text' },
			sleep: { control: 'text' },
			sunrise: { control: 'text' },
			sunset: { control: 'text' },
			now: { control: 'boolean', description: 'Draw the current-time line when date is today' },
			weatherEvents: { control: 'object' },
			melatonin: { control: 'object', description: 'Melatonin window, may wrap midnight' },
			groggy: { control: 'object', description: 'Grogginess windows while sleep inertia clears' },
			recBedtime: { control: 'text' },
			recWake: { control: 'text' },
			recWakeHint: { control: 'text' },
			hour12: { control: 'boolean' },
			focusedUid: { control: 'text' },
			onEdit: {
				control: false,
				description: 'Callback: open a block editor (tap or drag-less click)'
			},
			onMove: { control: false, description: 'Callback: block dragged to a new start minute' },
			onResize: { control: false, description: 'Callback: block resized to a new duration' },
			onAdd: { control: false, description: 'Callback: empty slot or add-rail clicked' },
			onRemove: { control: false, description: 'Callback: the per-block remove button' }
		},
		args: {
			blocks: fullDay,
			energyCurve,
			date: dateIso,
			wake: '07:00',
			sleep: '23:00',
			sunrise: '05:58',
			sunset: '20:41',
			now: false,
			hour12: false
		}
	});
</script>

<script lang="ts">
	let lastAction = $state('Nothing yet. Try dragging, resizing, or clicking a block.');
</script>

<Story name="Default" />

<Story name="Overlapping blocks" args={{ blocks: overlappingDay, energyCurve: [] }} />

<Story name="Weather bands" args={{ weatherEvents }} />

<Story
	name="Sleep guidance"
	args={{
		melatonin: { start: '21:45', end: '23:30' },
		groggy: [{ start: '07:00', end: '07:40' }],
		recBedtime: '22:30',
		recWakeHint: '06:30'
	}}
/>

<Story name="Now line" args={{ now: true }} />

<Story name="Twelve hour clock" args={{ hour12: true }} />

<Story name="Reviewed day" args={{ blocks: reviewedDay, energyCurve: [] }} />

<Story name="Focused block" args={{ focusedUid: fullDay[7].uid }} />

<Story name="Interactive planning">
	{#snippet template(args)}
		<div class="space-y-3">
			<p class="text-muted-foreground bg-muted rounded-lg px-3 py-2 text-xs">
				Last action: {lastAction}
			</p>
			<DayTimeline
				{...args}
				onEdit={(b) => (lastAction = `Edit "${b.title}"`)}
				onMove={(b, startMin) => (lastAction = `Move "${b.title}" to minute ${startMin}`)}
				onResize={(b, startMin, durationMin) =>
					(lastAction = `Resize "${b.title}" to ${durationMin} minutes from minute ${startMin}`)}
				onAdd={(startMin) => (lastAction = `Add a block at minute ${startMin}`)}
				onRemove={(b) => (lastAction = `Remove "${b.title}" from this day`)}
			/>
		</div>
	{/snippet}
</Story>

<Story name="Open day">
	{#snippet template(args)}
		<!-- No blocks yet: the empty state invites, it never scolds. -->
		<DayTimeline
			{...args}
			blocks={[]}
			energyCurve={[]}
			onAdd={(startMin) => (lastAction = `Add a block at minute ${startMin}`)}
		/>
	{/snippet}
</Story>
