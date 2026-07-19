<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import CadenceDots from '$lib/components/cadence-dots.svelte';
	import { DateFormatter, getLocalTimeZone, startOfWeek, today } from '@internationalized/date';

	// Week labels from real calendar math, oldest first.
	const tz = getLocalTimeZone();
	const fmt = new DateFormatter('en-US', { month: 'short', day: 'numeric' });
	const weekLabel = (weeksAgo: number) =>
		fmt.format(startOfWeek(today(tz), 'en-US').subtract({ weeks: weeksAgo }).toDate(tz));

	const WORKOUT_WEEKS = [
		{ label: weekLabel(3), count: 2 },
		{ label: weekLabel(2), count: 3 },
		{ label: weekLabel(1), count: 1 },
		{ label: weekLabel(0), count: 3 }
	];

	const { Story } = defineMeta({
		title: 'Components/CadenceDots',
		component: CadenceDots,
		tags: ['autodocs'],
		argTypes: {
			weeks: {
				control: 'object',
				description: 'One { label, count } row per week, oldest first (about 4 at most)'
			},
			target: { control: 'number', description: 'Sessions aimed for per week' },
			color: {
				control: 'text',
				description: 'Any CSS color; defaults to var(--kind-movement)'
			},
			class: { control: 'text' }
		},
		args: {
			weeks: WORKOUT_WEEKS,
			target: 3,
			class: 'max-w-sm'
		}
	});
</script>

<Story name="Default" />

<Story
	name="Over target"
	args={{
		weeks: [
			{ label: weekLabel(1), count: 3 },
			{ label: weekLabel(0), count: 5 }
		]
	}}
/>

<Story
	name="Big week overflow"
	args={{
		weeks: [
			{ label: weekLabel(1), count: 4 },
			{ label: weekLabel(0), count: 14 }
		],
		target: 4
	}}
/>

<Story
	name="Restful color"
	args={{
		weeks: [
			{ label: weekLabel(2), count: 1 },
			{ label: weekLabel(1), count: 2 },
			{ label: weekLabel(0), count: 2 }
		],
		target: 2,
		color: 'var(--kind-rest)'
	}}
/>

<Story name="Just started" args={{ weeks: [{ label: weekLabel(0), count: 0 }] }} />
