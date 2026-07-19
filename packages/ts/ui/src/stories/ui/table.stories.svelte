<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import type { ArgTypes } from 'storybook/internal/types';
	import * as Table from '$lib/components/ui/table/index.js';

	// Every table part (Root/Header/Body/Footer/Row/Head/Cell/Caption) declares the
	// same three local props: ref, class, children. Documented once on the root.
	const argTypes: ArgTypes = {
		ref: {
			control: false,
			description: 'Bindable reference to the underlying element (each part exposes its own)'
		},
		class: {
			control: 'text',
			description: 'Extra classes merged onto the table (each part accepts its own class)'
		},
		children: {
			control: false,
			description: 'Anatomy snippet: compose Table.Header, Table.Body, Table.Footer, Table.Caption'
		}
	};

	const { Story } = defineMeta({
		title: 'Primitives/Table',
		component: Table.Root,
		tags: ['autodocs'],
		argTypes
	});
</script>

<script lang="ts">
	import { CalendarDate, DateFormatter, getLocalTimeZone } from '@internationalized/date';

	const weekStart = new CalendarDate(2026, 7, 13);
	const dayFormatter = new DateFormatter('en-US', {
		weekday: 'short',
		month: 'short',
		day: 'numeric'
	});

	const week = [
		{ focus: 'Pitch deck deep work', movement: 'Sunrise walk', evening: 'Reading', blocks: 6 },
		{ focus: 'Client sketches', movement: 'Yoga', evening: 'Journal', blocks: 5 },
		{ focus: 'Writing sprint', movement: 'Cycle to the lake', evening: 'Early night', blocks: 4 },
		{ focus: 'Studio session', movement: 'Stretching', evening: 'Call with Mara', blocks: 6 },
		{ focus: 'Inbox and wrap-up', movement: 'Long walk', evening: 'Movie night', blocks: 3 },
		{ focus: 'Free morning', movement: 'Hike', evening: 'Dinner with friends', blocks: 2 },
		{ focus: 'Weekly review', movement: 'Rest', evening: 'Prep for the week', blocks: 2 }
	].map((day, i) => ({
		...day,
		// The third day carries data-state="selected" to show the selected row style.
		selected: i === 2,
		label: dayFormatter.format(weekStart.add({ days: i }).toDate(getLocalTimeZone()))
	}));

	const totalBlocks = week.reduce((sum, day) => sum + day.blocks, 0);

	const rhythms = [
		{ name: 'Morning pages', cadence: 'Daily', anchor: 'After coffee' },
		{ name: 'Midday walk', cadence: 'Weekdays', anchor: 'Before lunch' },
		{ name: 'Call a friend', cadence: 'Weekly', anchor: 'Sunday afternoon' }
	];
</script>

<Story name="Week overview">
	{#snippet template(args)}
		<div class="max-w-3xl">
			<Table.Root {...args}>
				<Table.Caption>A calm look at the week ahead. Wednesday is selected.</Table.Caption>
				<Table.Header>
					<Table.Row>
						<Table.Head>Day</Table.Head>
						<Table.Head>Morning focus</Table.Head>
						<Table.Head>Movement</Table.Head>
						<Table.Head>Evening</Table.Head>
						<Table.Head class="text-right">Blocks</Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#each week as day (day.label)}
						<Table.Row data-state={day.selected ? 'selected' : undefined}>
							<Table.Cell class="font-medium">{day.label}</Table.Cell>
							<Table.Cell>{day.focus}</Table.Cell>
							<Table.Cell>{day.movement}</Table.Cell>
							<Table.Cell>{day.evening}</Table.Cell>
							<Table.Cell class="text-right">{day.blocks}</Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
				<Table.Footer>
					<Table.Row>
						<Table.Cell colspan={4}>Focused blocks this week</Table.Cell>
						<Table.Cell class="text-right">{totalBlocks}</Table.Cell>
					</Table.Row>
				</Table.Footer>
			</Table.Root>
		</div>
	{/snippet}
</Story>

<Story name="Simple">
	{#snippet template(args)}
		<div class="max-w-md">
			<Table.Root {...args}>
				<Table.Header>
					<Table.Row>
						<Table.Head>Rhythm</Table.Head>
						<Table.Head>Cadence</Table.Head>
						<Table.Head>Anchor</Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#each rhythms as rhythm (rhythm.name)}
						<Table.Row>
							<Table.Cell class="font-medium">{rhythm.name}</Table.Cell>
							<Table.Cell>{rhythm.cadence}</Table.Cell>
							<Table.Cell class="text-muted-foreground">{rhythm.anchor}</Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		</div>
	{/snippet}
</Story>
