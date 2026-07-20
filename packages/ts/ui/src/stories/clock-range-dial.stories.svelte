<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import type { ComponentProps } from 'svelte';
	import ClockRangeDial from '$lib/components/clock-range-dial.svelte';

	type DialArgs = ComponentProps<typeof ClockRangeDial>;

	const { Story } = defineMeta({
		title: 'Components/ClockRangeDial',
		component: ClockRangeDial,
		tags: ['autodocs'],
		argTypes: {
			start: {
				control: 'text',
				description:
					'Canonical "HH:mm" 24h start time; after a drag the dragged range wins until the story remounts'
			},
			end: {
				control: 'text',
				description:
					'Canonical "HH:mm" 24h end time; after a drag the dragged range wins until the story remounts'
			},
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
	// The dial is fully controlled (no $bindable), so a story that never wires
	// onChange would render frozen handles. The shared template feeds every drag
	// back in: args drive the range until the first drag, then the dragged range
	// wins until the story remounts.
	let dialDrag = $state<{ start: string; end: string } | null>(null);

	// Backing runes for the explicit readback demo.
	let wake = $state('06:30');
	let sleep = $state('22:30');
	let lastDialChange = $state<{ start: string; end: string } | null>(null);
</script>

{#snippet dialTemplate(args: DialArgs)}
	<ClockRangeDial
		{...args}
		start={dialDrag?.start ?? args.start}
		end={dialDrag?.end ?? args.end}
		onChange={(r) => (dialDrag = r)}
	/>
{/snippet}

<!-- A day framed by wake and sleep: the shaded arc is the awake window. -->
<Story name="Default" template={dialTemplate} />

<!-- The same dial framing the night instead: the arc crosses midnight and the
     span math wraps with it. -->
<Story
	name="Overnight span"
	args={{ start: '23:00', end: '07:00', startLabel: 'Bedtime', endLabel: 'Rise' }}
	template={dialTemplate}
/>

<Story
	name="Twelve-hour clock"
	args={{ hour12: true, start: '06:45', end: '22:15' }}
	template={dialTemplate}
/>

<Story
	name="Coarse steps"
	args={{ minuteStep: 30, start: '08:00', end: '22:30', startLabel: 'Up', endLabel: 'Down' }}
	template={dialTemplate}
/>

<Story
	name="Custom labels"
	args={{ start: '09:30', end: '12:00', startLabel: 'Focus', endLabel: 'Lunch' }}
	template={dialTemplate}
/>

<Story name="Compact" args={{ size: 180, start: '07:30', end: '23:30' }} template={dialTemplate} />

<!-- No centre readout and no caption: just the ring, for tight layouts that
     narrate the times elsewhere. -->
<Story name="Quiet ring" args={{ showSpan: false, showTimes: false }} template={dialTemplate} />

<Story
	name="Disabled"
	args={{ disabled: true, start: '07:00', end: '22:00' }}
	template={dialTemplate}
/>

<!-- Drag the handles or focus one and use the arrow keys; onChange feeds the
     bound values back in, and the captions read the current range and the last
     onChange payload back live. -->
<Story name="Bound and draggable" args={{ 'aria-label': 'Wake and sleep times' }}>
	{#snippet template(args)}
		<div class="flex flex-col items-center gap-3">
			<ClockRangeDial
				{...args}
				start={wake}
				end={sleep}
				onChange={(v) => {
					wake = v.start;
					sleep = v.end;
					lastDialChange = v;
				}}
			/>
			<p class="text-sm text-muted-foreground">
				Your day runs <span class="font-medium text-foreground tabular-nums">{wake}</span>
				to
				<span class="font-medium text-foreground tabular-nums">{sleep}</span>
			</p>
			<p class="text-xs text-muted-foreground tabular-nums">
				{#if lastDialChange}
					Last onChange: start {lastDialChange.start}, end {lastDialChange.end}
				{:else}
					No onChange fired yet
				{/if}
			</p>
		</div>
	{/snippet}
</Story>
