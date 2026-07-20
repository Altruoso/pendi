<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { ScrollArea } from '$lib/components/ui/scroll-area/index.js';

	const { Story } = defineMeta({
		title: 'Primitives/ScrollArea',
		component: ScrollArea,
		tags: ['autodocs'],
		argTypes: {
			orientation: {
				control: 'inline-radio',
				options: ['vertical', 'horizontal', 'both'],
				description: 'Which scrollbars are offered'
			},
			scrollbarXClasses: {
				control: 'text',
				description: 'Extra classes for the horizontal scrollbar'
			},
			scrollbarYClasses: {
				control: 'text',
				description: 'Extra classes for the vertical scrollbar'
			},
			class: {
				control: 'text',
				description: 'Extra classes on the root; the stories add the bounded box here'
			},
			ref: { control: false, description: 'Bindable reference to the root element' },
			viewportRef: {
				control: false,
				description: 'Bindable reference to the scrolling viewport element'
			},
			children: { control: false, description: 'The scrollable content' }
		},
		args: { orientation: 'vertical' }
	});
</script>

<script lang="ts">
	import { DateFormatter, getLocalTimeZone, today } from '@internationalized/date';

	const tz = getLocalTimeZone();
	const startDay = today(tz);
	const longFmt = new DateFormatter('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
	const shortFmt = new DateFormatter('en-US', { weekday: 'short', day: 'numeric' });

	const dayNotes = [
		'A walk before the first block',
		'Deep work while the light is good',
		'Lunch away from the desk',
		'A slow hour for reading',
		'Water the plants, stretch the legs',
		'Call someone you miss',
		'An early night, a long sleep'
	];

	const fortnight = Array.from({ length: 14 }, (_, i) => {
		const day = startDay.add({ days: i });
		return {
			key: day.toString(),
			label: longFmt.format(day.toDate(tz)),
			note: dayNotes[i % dayNotes.length]
		};
	});

	const monthAhead = Array.from({ length: 28 }, (_, i) => {
		const day = startDay.add({ days: i });
		return {
			key: day.toString(),
			label: shortFmt.format(day.toDate(tz)),
			note: dayNotes[i % dayNotes.length]
		};
	});

	const shelf = [
		{ title: 'Evening reads', note: 'Three chapters this week' },
		{ title: 'Couch to 5k', note: 'Week four of nine' },
		{ title: 'Sourdough', note: 'Feed the starter tonight' },
		{ title: 'Watercolors', note: 'A small study of the sky' },
		{ title: 'Spanish', note: 'Ten quiet minutes' },
		{ title: 'The garden', note: 'Repot the basil' }
	];
</script>

<Story name="Two weeks ahead">
	{#snippet template(args)}
		<div class="mx-auto max-w-sm py-6">
			<ScrollArea
				orientation={args.orientation}
				scrollbarXClasses={args.scrollbarXClasses}
				scrollbarYClasses={args.scrollbarYClasses}
				class={`border-border bg-card h-72 w-full rounded-lg border ${args.class ?? ''}`}
			>
				<div class="divide-border flex flex-col divide-y p-3">
					{#each fortnight as day (day.key)}
						<div class="px-1 py-2.5">
							<p class="text-foreground text-sm font-medium">{day.label}</p>
							<p class="text-muted-foreground text-sm">{day.note}</p>
						</div>
					{/each}
				</div>
			</ScrollArea>
		</div>
	{/snippet}
</Story>

<Story name="A shelf of pursuits" args={{ orientation: 'horizontal' }}>
	{#snippet template(args)}
		<div class="mx-auto max-w-md py-6">
			<ScrollArea
				orientation={args.orientation}
				scrollbarXClasses={args.scrollbarXClasses}
				scrollbarYClasses={args.scrollbarYClasses}
				class={`border-border bg-card w-full rounded-lg border ${args.class ?? ''}`}
			>
				<div class="flex w-max gap-3 p-3">
					{#each shelf as pursuit (pursuit.title)}
						<div class="bg-muted w-44 shrink-0 rounded-md p-3">
							<p class="text-foreground text-sm font-medium">{pursuit.title}</p>
							<p class="text-muted-foreground text-sm">{pursuit.note}</p>
						</div>
					{/each}
				</div>
			</ScrollArea>
		</div>
	{/snippet}
</Story>

<Story name="A month in both directions" args={{ orientation: 'both' }}>
	{#snippet template(args)}
		<div class="mx-auto max-w-md py-6">
			<ScrollArea
				orientation={args.orientation}
				scrollbarXClasses={args.scrollbarXClasses}
				scrollbarYClasses={args.scrollbarYClasses}
				class={`border-border bg-card h-64 w-full rounded-lg border ${args.class ?? ''}`}
			>
				<div class="grid w-[56rem] grid-cols-7 gap-2 p-3">
					{#each monthAhead as day (day.key)}
						<div class="bg-muted rounded-md p-2">
							<p class="text-foreground text-xs font-medium">{day.label}</p>
							<p class="text-muted-foreground text-xs">{day.note}</p>
						</div>
					{/each}
				</div>
			</ScrollArea>
		</div>
	{/snippet}
</Story>
