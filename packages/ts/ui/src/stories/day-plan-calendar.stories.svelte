<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import DayPlanCalendar, {
		type DayPlanCalendarEntry
	} from '$lib/components/day-plan-calendar.svelte';
	import { getLocalTimeZone, today } from '@internationalized/date';

	const tz = getLocalTimeZone();
	const thisMonth = today(tz);
	const onDay = (day: number) => thisMonth.set({ day }).toString();

	// A month with a life in it: work, rest, movement, meals, people, and
	// personal time all reading as equally legitimate.
	const monthOfPlans: DayPlanCalendarEntry[] = [
		{ date: onDay(2), time: '09:00', title: 'Deep work: thesis', kind: 'work', energy: 'high' },
		{ date: onDay(2), time: '12:30', title: 'Lunch with Priya', kind: 'break', energy: 'low' },
		{ date: onDay(4), time: '07:30', title: 'Morning run', kind: 'movement', energy: 'high' },
		{ date: onDay(5), title: 'Slow day, no plans', kind: 'rest', energy: 'low' },
		{ date: onDay(8), time: '10:00', title: 'Design review', kind: 'work', energy: 'medium' },
		{ date: onDay(8), time: '18:30', title: 'Climbing gym', kind: 'movement', energy: 'high' },
		{
			date: onDay(11),
			time: '19:00',
			title: 'Dinner with Maya',
			kind: 'connection',
			energy: 'medium'
		},
		{ date: onDay(13), time: '20:30', title: 'Guitar practice', kind: 'personal', energy: 'low' },
		{ date: onDay(16), time: '09:30', title: 'Quarterly planning', kind: 'work', energy: 'high' },
		{ date: onDay(17), time: '15:00', title: 'Afternoon nap', kind: 'rest', energy: 'low' },
		{ date: onDay(20), time: '08:00', title: 'Farmers market', kind: 'break', energy: 'medium' },
		{ date: onDay(20), time: '11:00', title: 'Call grandma', kind: 'connection', energy: 'low' },
		{ date: onDay(24), time: '17:30', title: 'Yoga class', kind: 'movement', energy: 'medium' },
		// No energy given: the entry's left border falls back to transparent.
		{ date: onDay(27), title: 'Journal and plan the week', kind: 'personal' }
	];

	// One packed Saturday, to show how a dense day stacks inside its cell.
	const packedDay: DayPlanCalendarEntry[] = [
		{ date: onDay(14), time: '08:00', title: 'Long run', kind: 'movement', energy: 'high' },
		{
			date: onDay(14),
			time: '10:00',
			title: 'Brunch with the crew',
			kind: 'break',
			energy: 'medium'
		},
		{ date: onDay(14), time: '12:30', title: 'Errands sweep', kind: 'personal', energy: 'medium' },
		{ date: onDay(14), time: '15:00', title: 'Rest and reading', kind: 'rest', energy: 'low' },
		{ date: onDay(14), time: '17:00', title: 'Prep for Monday', kind: 'work', energy: 'medium' },
		{ date: onDay(14), time: '19:30', title: 'Movie night', kind: 'connection', energy: 'low' }
	];

	const { Story } = defineMeta({
		title: 'Components/DayPlanCalendar',
		component: DayPlanCalendar,
		tags: ['autodocs'],
		argTypes: {
			entries: { control: 'object', description: 'Plan entries, grouped onto their ISO dates' },
			month: {
				control: false,
				description: 'Bindable DateValue: any date within the displayed month'
			},
			onSelectDay: { control: false, description: 'Callback with the clicked day as an ISO date' }
		},
		args: {
			entries: monthOfPlans
		}
	});
</script>

<script lang="ts">
	import { Button } from '$lib/components/ui/button/index.js';

	let boundMonth = $state(today(tz));
	let selectedDay = $state<string | null>(null);
</script>

<Story name="Default" />

<Story name="Empty month" args={{ entries: [] }} />

<Story name="A packed day" args={{ entries: [...monthOfPlans, ...packedDay] }} />

<Story name="Bound month">
	{#snippet template(args)}
		<!-- `month` is bindable: outside controls and the header arrows stay in step. -->
		<div class="space-y-3">
			<div class="flex items-center gap-3">
				<Button
					variant="outline"
					size="sm"
					onclick={() => (boundMonth = boundMonth.subtract({ months: 1 }))}
				>
					Previous month
				</Button>
				<Button
					variant="outline"
					size="sm"
					onclick={() => (boundMonth = boundMonth.add({ months: 1 }))}
				>
					Next month
				</Button>
				<span class="text-muted-foreground text-xs tabular-nums">
					Showing: {boundMonth.toString().slice(0, 7)}
				</span>
			</div>
			<DayPlanCalendar {...args} bind:month={boundMonth} />
		</div>
	{/snippet}
</Story>

<Story name="Selecting a day">
	{#snippet template(args)}
		<div class="space-y-3">
			<p class="text-muted-foreground bg-muted rounded-lg px-3 py-2 text-xs">
				{selectedDay ? `You picked ${selectedDay}` : 'Click any day to select it.'}
			</p>
			<DayPlanCalendar {...args} onSelectDay={(date) => (selectedDay = date)} />
		</div>
	{/snippet}
</Story>
