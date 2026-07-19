<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import SleepScheduleRing from '$lib/components/sleep-schedule-ring.svelte';

	const { Story } = defineMeta({
		title: 'Components/SleepScheduleRing',
		component: SleepScheduleRing,
		tags: ['autodocs'],
		argTypes: {
			sleep: { control: 'text', description: 'Usual bedtime, canonical "HH:mm" (24h)' },
			wake: { control: 'text', description: 'Usual wake time, canonical "HH:mm" (24h)' },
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
	// Backing runes for the controlled Live editing story. The ring never
	// mutates its own values; onChange hands the new pair back to the owner.
	let liveSleep = $state('23:15');
	let liveWake = $state('06:45');
</script>

<!-- An 8h night against an 8h target: the "right around" caption. -->
<Story name="Default" args={{ targetMin: 480 }} />

<Story name="Live editing" args={{ targetMin: 480 }}>
	{#snippet template(args)}
		<div class="flex flex-col items-center gap-2">
			<SleepScheduleRing
				{...args}
				sleep={liveSleep}
				wake={liveWake}
				onChange={(v) => {
					liveSleep = v.sleep;
					liveWake = v.wake;
				}}
			/>
			<p class="text-xs text-muted-foreground">
				Drag a handle, or focus one and nudge with the arrow keys.
			</p>
		</div>
	{/snippet}
</Story>

<Story
	name="Read only"
	args={{ interactive: false, targetMin: 480, 'aria-label': 'Your usual night, read-only' }}
/>

<Story
	name="Twelve hour clock"
	args={{ hour12: true, sleep: '22:30', wake: '06:45', targetMin: 480 }}
/>

<Story name="No target" />

<!-- Caption branches: the ring never scolds, whatever the night held. -->
<Story name="A bit past target" args={{ sleep: '22:30', wake: '07:00', targetMin: 480 }} />

<Story name="Well past target" args={{ sleep: '21:30', wake: '08:30', targetMin: 480 }} />

<Story name="Just shy of target" args={{ sleep: '00:30', wake: '07:45', targetMin: 480 }} />

<Story name="Short night" args={{ sleep: '01:30', wake: '06:30', targetMin: 480 }} />

<!-- A window that never crosses midnight still draws as one arc. -->
<Story
	name="Afternoon nap"
	args={{ sleep: '13:30', wake: '14:30', sleepLabel: 'Nap', wakeLabel: 'Up' }}
/>

<!-- Sleep equals wake: zero-length span, no crescent, no caption. -->
<Story name="Empty night" args={{ sleep: '23:00', wake: '23:00', targetMin: 480 }} />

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
/>
