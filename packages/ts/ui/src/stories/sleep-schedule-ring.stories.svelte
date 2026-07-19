<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import type { ComponentProps } from 'svelte';
	import SleepScheduleRing from '$lib/components/sleep-schedule-ring.svelte';

	const { Story } = defineMeta({
		title: 'Components/SleepScheduleRing',
		component: SleepScheduleRing,
		tags: ['autodocs'],
		argTypes: {
			sleep: {
				control: 'text',
				description:
					'Usual bedtime, canonical "HH:mm" (24h). After a drag the dragged times win until the story remounts.'
			},
			wake: {
				control: 'text',
				description:
					'Usual wake time, canonical "HH:mm" (24h). After a drag the dragged times win until the story remounts.'
			},
			onChange: {
				control: false,
				description:
					'Receives the new { sleep, wake } pair while a handle is dragged or arrow-keyed; the caller owns the values (controlled pattern)'
			},
			targetMin: {
				control: { type: 'number', min: 0, max: 720, step: 15 },
				description: 'Nightly target in minutes; omit for a plain ring with no band or caption'
			},
			interactive: { control: 'boolean' },
			minuteStep: { control: { type: 'number', min: 5, max: 60, step: 5 } },
			size: { control: { type: 'range', min: 160, max: 400, step: 10 } },
			sleepLabel: { control: 'text' },
			wakeLabel: { control: 'text' },
			hour12: { control: 'boolean' },
			'aria-label': { control: 'text' },
			class: { control: 'text' }
		},
		args: {
			sleep: '23:00',
			wake: '07:00'
		}
	});
</script>

<script lang="ts">
	// The ring is fully controlled (onChange, no $bindable), so rendered bare it
	// would show grabbable handles that never move. This rune holds the last
	// dragged pair; the shared template feeds it back in, keeping every
	// interactive story live while the controls stay functional. Dragged times
	// win over the panel args until the story remounts.
	let ringDrag = $state<{ sleep: string; wake: string } | null>(null);
</script>

{#snippet template(args: ComponentProps<typeof SleepScheduleRing>)}
	<SleepScheduleRing
		{...args}
		sleep={ringDrag?.sleep ?? args.sleep}
		wake={ringDrag?.wake ?? args.wake}
		onChange={(r) => (ringDrag = r)}
	/>
{/snippet}

<!-- An 8h night against an 8h target: the "right around" caption. -->
<Story name="Default" args={{ targetMin: 480 }} {template} />

<!-- The explicit readback demo: the same shared owner, plus a caption echoing
     the values in play and the last onChange payload. -->
<Story name="Live editing" args={{ targetMin: 480 }}>
	{#snippet template(args: ComponentProps<typeof SleepScheduleRing>)}
		<div class="flex flex-col items-center gap-2">
			<SleepScheduleRing
				{...args}
				sleep={ringDrag?.sleep ?? args.sleep}
				wake={ringDrag?.wake ?? args.wake}
				onChange={(r) => (ringDrag = r)}
			/>
			<p class="text-xs text-muted-foreground">
				Drag a handle, or focus one and nudge with the arrow keys.
			</p>
			<p class="text-xs text-muted-foreground tabular-nums">
				Sleep {ringDrag?.sleep ?? args.sleep}, wake {ringDrag?.wake ?? args.wake}.
				{ringDrag
					? `Last onChange: { sleep: '${ringDrag.sleep}', wake: '${ringDrag.wake}' }`
					: 'No onChange yet; the values above come from the controls.'}
			</p>
		</div>
	{/snippet}
</Story>

<Story
	name="Read only"
	args={{ interactive: false, targetMin: 480, 'aria-label': 'Your usual night, read-only' }}
	{template}
/>

<Story
	name="Twelve hour clock"
	args={{ hour12: true, sleep: '22:30', wake: '06:45', targetMin: 480 }}
	{template}
/>

<Story name="No target" {template} />

<!-- Caption branches: the ring never scolds, whatever the night held. -->
<Story
	name="A bit past target"
	args={{ sleep: '22:30', wake: '07:00', targetMin: 480 }}
	{template}
/>

<Story
	name="Well past target"
	args={{ sleep: '21:30', wake: '08:30', targetMin: 480 }}
	{template}
/>

<Story
	name="Just shy of target"
	args={{ sleep: '00:30', wake: '07:45', targetMin: 480 }}
	{template}
/>

<Story name="Short night" args={{ sleep: '01:30', wake: '06:30', targetMin: 480 }} {template} />

<!-- A window that never crosses midnight still draws as one arc. -->
<Story
	name="Afternoon nap"
	args={{ sleep: '13:30', wake: '14:30', sleepLabel: 'Nap', wakeLabel: 'Up' }}
	{template}
/>

<!-- Sleep equals wake: zero-length span, no crescent, no caption. -->
<Story name="Empty night" args={{ sleep: '23:00', wake: '23:00', targetMin: 480 }} {template} />

<Story
	name="Compact five-minute dial"
	args={{
		size: 180,
		minuteStep: 5,
		sleepLabel: 'Lights out',
		wakeLabel: 'Alarm',
		sleep: '23:20',
		wake: '06:50',
		targetMin: 450
	}}
	{template}
/>
