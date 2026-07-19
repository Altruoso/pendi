<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import ClockRangeDial from '$lib/components/clock-range-dial.svelte';

	const { Story } = defineMeta({
		title: 'Components/ClockRangeDial',
		component: ClockRangeDial,
		tags: ['autodocs'],
		argTypes: {
			start: { control: 'text', description: 'Canonical "HH:mm" 24h start time' },
			end: { control: 'text', description: 'Canonical "HH:mm" 24h end time' },
			onChange: {
				control: false,
				description: 'Called with { start, end } on every drag or keyboard nudge'
			},
			minuteStep: { control: 'number' },
			size: { control: { type: 'range', min: 160, max: 360, step: 20 } },
			startLabel: { control: 'text' },
			endLabel: { control: 'text' },
			showSpan: { control: 'boolean' },
			showTimes: { control: 'boolean' },
			hour12: { control: 'boolean' },
			disabled: { control: 'boolean' },
			'aria-label': { control: 'text' },
			class: { control: 'text' }
		},
		args: {
			start: '07:00',
			end: '23:00'
		}
	});
</script>

<script lang="ts">
	// Backing runes for the bound demo: the dial itself is controlled, so the
	// caller owns the values and feeds them back through onChange.
	let wake = $state('06:30');
	let sleep = $state('22:30');
</script>

<!-- A day framed by wake and sleep: the shaded arc is the awake window. -->
<Story name="Default" />

<!-- The same dial framing the night instead: the arc crosses midnight and the
     span math wraps with it. -->
<Story
	name="Overnight span"
	args={{ start: '23:00', end: '07:00', startLabel: 'Bedtime', endLabel: 'Rise' }}
/>

<Story name="Twelve-hour clock" args={{ hour12: true, start: '06:45', end: '22:15' }} />

<Story
	name="Coarse steps"
	args={{ minuteStep: 30, start: '08:00', end: '22:30', startLabel: 'Up', endLabel: 'Down' }}
/>

<Story
	name="Custom labels"
	args={{ start: '09:30', end: '12:00', startLabel: 'Focus', endLabel: 'Lunch' }}
/>

<Story name="Compact" args={{ size: 180, start: '07:30', end: '23:30' }} />

<!-- No centre readout and no caption: just the ring, for tight layouts that
     narrate the times elsewhere. -->
<Story name="Quiet ring" args={{ showSpan: false, showTimes: false }} />

<Story name="Disabled" args={{ disabled: true, start: '07:00', end: '22:00' }} />

<!-- Drag the handles or focus one and use the arrow keys; onChange feeds the
     bound values back in, and the readout below follows along. -->
<Story name="Bound and draggable">
	{#snippet template(args)}
		<div class="flex flex-col items-center gap-3">
			<ClockRangeDial
				{...args}
				start={wake}
				end={sleep}
				aria-label="Wake and sleep times"
				onChange={(v) => {
					wake = v.start;
					sleep = v.end;
				}}
			/>
			<p class="text-sm text-muted-foreground">
				Your day runs <span class="font-medium text-foreground tabular-nums">{wake}</span>
				to
				<span class="font-medium text-foreground tabular-nums">{sleep}</span>
			</p>
		</div>
	{/snippet}
</Story>
