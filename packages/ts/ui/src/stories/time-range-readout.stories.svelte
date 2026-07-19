<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import TimeRangeReadout from '$lib/components/time-range-readout.svelte';

	// Purely presentational: minutes-since-midnight + duration in, the strip
	// renders the arithmetic the user would otherwise do in their head.
	const { Story } = defineMeta({
		title: 'Components/TimeRangeReadout',
		component: TimeRangeReadout,
		tags: ['autodocs'],
		argTypes: {
			startMin: { control: 'number', description: 'Start as minutes since midnight' },
			durationMin: { control: 'number', description: 'Length in minutes' },
			hour12: { control: 'boolean' },
			class: { control: 'text' }
		},
		args: {
			startMin: 9 * 60,
			durationMin: 45
		}
	});
</script>

<script lang="ts">
	import DurationField from '$lib/components/duration-field.svelte';

	// Backing rune for the live-form demo: the readout follows a duration field.
	let stretchMinutes = $state<number | undefined>(20);
</script>

<!-- 09:00 to 09:45: start, arrow, end, length. -->
<Story name="Default" />

<Story name="Twelve-hour" args={{ startMin: 9 * 60, durationMin: 45, hour12: true }} />

<!-- Crossing noon in 12-hour mode says each meridiem once. -->
<Story name="Across noon" args={{ startMin: 11 * 60 + 30, durationMin: 90, hour12: true }} />

<!-- An evening block running past midnight wraps to the next day's clock and
     wears a +1. -->
<Story name="Past midnight" args={{ startMin: 23 * 60, durationMin: 120 }} />

<Story
	name="Past midnight, twelve-hour"
	args={{ startMin: 22 * 60 + 30, durationMin: 180, hour12: true }}
/>

<Story name="Long block" args={{ startMin: 8 * 60, durationMin: 6 * 60 + 30 }} />

<!-- The strip under a real control: adjust the minutes and the arithmetic
     follows, the way a start+duration form would use it. durationMin is owned
     by the bound DurationField above (its control is inert here); startMin
     still flows from the story controls. -->
<Story name="Live under a form" args={{ startMin: 7 * 60 + 15 }}>
	{#snippet template(args)}
		<div class="max-w-sm space-y-2">
			<DurationField
				bind:value={stretchMinutes}
				min={5}
				max={60}
				step={5}
				aria-label="Morning stretch length"
			/>
			<TimeRangeReadout {...args} durationMin={stretchMinutes ?? 0} />
		</div>
	{/snippet}
</Story>
