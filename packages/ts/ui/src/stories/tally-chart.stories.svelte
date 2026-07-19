<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import TallyChart from '$lib/components/tally-chart.svelte';
	import { getLocalTimeZone, today } from '@internationalized/date';

	const tz = getLocalTimeZone();
	const todayIso = today(tz).toString();
	const daysAgo = (n: number) => today(tz).subtract({ days: n }).toString();

	// Cups of water logged over the last week: a believable up-and-down that
	// mostly hovers near the goal of 8, dipping on a busy day.
	const waterLog = [
		{ date: daysAgo(7), value: 5 },
		{ date: daysAgo(6), value: 7 },
		{ date: daysAgo(5), value: 8 },
		{ date: daysAgo(4), value: 6 },
		{ date: daysAgo(3), value: 9 },
		{ date: daysAgo(2), value: 4 },
		{ date: daysAgo(1), value: 7 },
		{ date: daysAgo(0), value: 6 }
	];

	// Times stood up from the desk, logged only on the days it happened.
	const sparseLog = [
		{ date: daysAgo(6), value: 3 },
		{ date: daysAgo(2), value: 5 },
		{ date: daysAgo(0), value: 2 }
	];

	// A fortnight of watering the tree widget's plant, once or twice most days.
	const fortnightLog = Array.from({ length: 15 }, (_, i) => ({
		date: daysAgo(14 - i),
		value: [1, 2, 0, 1, 1, 2, 1, 0, 1, 2, 2, 1, 0, 1, 1][i]
	}));

	const { Story } = defineMeta({
		title: 'Components/TallyChart',
		component: TallyChart,
		tags: ['autodocs'],
		argTypes: {
			data: {
				control: 'object',
				description: 'Logged counts { date, value }, any order; only days on or before today plot'
			},
			today: { control: 'text', description: 'ISO date anchoring the centre of the x-axis' },
			goal: { control: 'number' },
			windowDays: { control: { type: 'range', min: 3, max: 21, step: 1 } },
			color: {
				control: 'text',
				description: 'Any CSS color; token vars like var(--kind-work) keep it theme-aware'
			},
			compact: { control: 'boolean' },
			class: { control: 'text' }
		},
		args: {
			data: waterLog,
			today: todayIso,
			goal: 8,
			windowDays: 7,
			compact: false
		}
	});
</script>

<Story name="Default">
	{#snippet template(args)}
		<!-- The chart fills its parent, so the caller owns the box. -->
		<div class="h-40 w-full max-w-md">
			<TallyChart {...args} />
		</div>
	{/snippet}
</Story>

<Story name="Compact tile strip" args={{ compact: true, color: 'var(--kind-movement)' }}>
	{#snippet template(args)}
		<!-- Tile mode: a thin strip like the tree widget's footer, no axis text. -->
		<div class="bg-card border-border h-12 w-56 rounded-lg border p-1">
			<TallyChart {...args} />
		</div>
	{/snippet}
</Story>

<Story name="Two week window" args={{ data: fortnightLog, goal: 2, windowDays: 14 }}>
	{#snippet template(args)}
		<div class="h-40 w-full max-w-lg">
			<TallyChart {...args} />
		</div>
	{/snippet}
</Story>

<Story name="Sparse logs" args={{ data: sparseLog, goal: 4 }}>
	{#snippet template(args)}
		<!-- Missing days fill as zero, so the trend stays honest without nagging. -->
		<div class="h-40 w-full max-w-md">
			<TallyChart {...args} />
		</div>
	{/snippet}
</Story>

<Story name="No logs yet" args={{ data: [] }}>
	{#snippet template(args)}
		<!-- A brand new tally: the goal line and a flat start, nothing scolds. -->
		<div class="h-40 w-full max-w-md">
			<TallyChart {...args} />
		</div>
	{/snippet}
</Story>
