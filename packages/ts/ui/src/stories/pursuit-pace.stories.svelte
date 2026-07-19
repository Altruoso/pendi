<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import PursuitPace from '$lib/components/pursuit-pace.svelte';
	import { getLocalTimeZone, today } from '@internationalized/date';

	const tz = getLocalTimeZone();
	const daysAgo = (n: number) => today(tz).subtract({ days: n }).toString();
	const daysAhead = (n: number) => today(tz).add({ days: n }).toString();

	// Reading "The Overstory" (502 pages): cumulative pages over the last twelve
	// days, with a couple of slow days and one long Sunday on the couch.
	const readingLog = [
		{ at: daysAgo(12), value: 18 },
		{ at: daysAgo(11), value: 42 },
		{ at: daysAgo(9), value: 61 },
		{ at: daysAgo(8), value: 96 },
		{ at: daysAgo(6), value: 128 },
		{ at: daysAgo(5), value: 175 },
		{ at: daysAgo(3), value: 210 },
		{ at: daysAgo(2), value: 236 },
		{ at: daysAgo(0), value: 268 }
	];

	// A show being watched an episode or two at a time (24 episodes total),
	// logged with full timestamps rather than bare dates.
	const episodeLog = [
		{ at: `${daysAgo(9)}T20:30:00Z`, value: 2 },
		{ at: `${daysAgo(7)}T21:00:00Z`, value: 5 },
		{ at: `${daysAgo(5)}T19:45:00Z`, value: 7 },
		{ at: `${daysAgo(3)}T22:15:00Z`, value: 10 },
		{ at: `${daysAgo(1)}T20:00:00Z`, value: 13 }
	];

	const { Story } = defineMeta({
		title: 'Components/PursuitPace',
		component: PursuitPace,
		tags: ['autodocs'],
		argTypes: {
			points: {
				control: 'object',
				description: 'Cumulative progress samples { at, value }, oldest first'
			},
			total: { control: 'number', description: 'The finish line, in the pursuit’s units' },
			targetDate: { control: 'text', description: 'ISO date the user is aiming for' },
			projectedDate: { control: 'text', description: 'ISO date the observed pace projects to' },
			class: { control: 'text' }
		},
		args: {
			points: readingLog,
			total: 502,
			targetDate: daysAhead(10),
			projectedDate: daysAhead(8),
			class: 'max-w-md'
		}
	});
</script>

<Story name="Default" />

<Story
	name="Pace runs long"
	args={{
		targetDate: daysAhead(4),
		projectedDate: daysAhead(11)
	}}
/>

<Story
	name="No target date"
	args={{
		targetDate: undefined,
		projectedDate: daysAhead(8)
	}}
/>

<Story
	name="No projection yet"
	args={{
		projectedDate: undefined
	}}
/>

<Story
	name="Timestamped samples"
	args={{
		points: episodeLog,
		total: 24,
		targetDate: daysAhead(7),
		projectedDate: daysAhead(9)
	}}
/>

<Story
	name="Just started"
	args={{
		points: [{ at: daysAgo(0), value: 12 }],
		total: 502,
		targetDate: daysAhead(21),
		projectedDate: undefined
	}}
/>

<Story name="No samples" args={{ points: [], projectedDate: undefined, targetDate: undefined }}>
	{#snippet template(args)}
		<!-- Nothing logged yet renders nothing; the frame shows the empty box. -->
		<div class="border-border bg-card max-w-md rounded-xl border p-4">
			<p class="text-muted-foreground mb-1 text-xs">Log some progress to see your pace.</p>
			<PursuitPace {...args} />
		</div>
	{/snippet}
</Story>
