<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import TimeRangeField from '$lib/components/time-range-field.svelte';

	const { Story } = defineMeta({
		title: 'Components/TimeRangeField',
		component: TimeRangeField,
		tags: ['autodocs'],
		argTypes: {
			start: {
				control: false,
				description: 'Bindable canonical "HH:mm" 24h start time'
			},
			end: {
				control: false,
				description: 'Bindable canonical "HH:mm" 24h end time'
			},
			onStartChange: { control: false, description: 'Called with the new start on commit' },
			onEndChange: { control: false, description: 'Called with the new end on commit' },
			step: { control: 'number' },
			showDuration: { control: 'boolean' },
			overnight: { control: 'boolean' },
			minMinutes: { control: 'number' },
			maxMinutes: { control: 'number' },
			hints: { control: 'boolean' },
			hour12: { control: 'boolean' },
			disabled: { control: 'boolean' },
			startId: { control: 'text' },
			endId: { control: 'text' },
			startLabel: { control: 'text' },
			endLabel: { control: 'text' },
			class: { control: 'text' }
		},
		args: {
			start: '09:00',
			end: '10:30'
		}
	});
</script>

<script lang="ts">
	type LastRangeChange = { which: 'onStartChange' | 'onEndChange'; value: string };

	// Backing runes for the bound demo.
	let deepWorkStart = $state('09:30');
	let deepWorkEnd = $state('11:00');
	let lastRangeChange = $state<LastRangeChange | null>(null);
</script>

<!-- A morning focus block: the chip between the fields does the math live. -->
<Story name="Default" />

<!-- End before start reads as "ends the next day", flagged gently below. -->
<Story
	name="Overnight window"
	args={{
		start: '22:30',
		end: '06:30',
		startLabel: 'Bedtime',
		endLabel: 'Wake time'
	}}
/>

<!-- A sleep window where overnight is the normal case, not news: hints off,
     the duration chip stays. -->
<Story
	name="Hints off"
	args={{
		start: '23:00',
		end: '07:00',
		hints: false,
		startLabel: 'Lights out',
		endLabel: 'Rise'
	}}
/>

<!-- With overnight disallowed, end before start yields no duration at all
     instead of a wrapped one. -->
<Story
	name="Overnight disallowed"
	args={{
		start: '14:00',
		end: '09:00',
		overnight: false,
		startLabel: 'Open',
		endLabel: 'Close'
	}}
/>

<!-- A 15 minute lunch trips the too-short flag: a nudge, never a block. -->
<Story
	name="Too short"
	args={{
		start: '12:30',
		end: '12:45',
		minMinutes: 30,
		startLabel: 'Lunch start',
		endLabel: 'Lunch end'
	}}
/>

<!-- 09:00 to 23:30 was probably a fat-fingered 13:30: the length gets a
     second look. -->
<Story
	name="Too long"
	args={{
		start: '09:00',
		end: '23:30',
		maxMinutes: 240,
		startLabel: 'Study start',
		endLabel: 'Study end'
	}}
/>

<Story name="Twelve-hour display" args={{ start: '08:15', end: '17:45', hour12: true }} />

<Story name="No duration chip" args={{ start: '07:00', end: '08:00', showDuration: false }} />

<Story name="Coarse steps" args={{ start: '10:00', end: '11:30', step: 15 }} />

<Story name="Disabled" args={{ start: '09:00', end: '17:00', disabled: true }} />

<!-- Two-way binding on both ends plus the change callbacks; the captions read
     the bound range and the last callback payload back live. -->
<Story
	name="Bound range"
	args={{
		startId: 'deep-work-start',
		endId: 'deep-work-end',
		startLabel: 'Deep work start',
		endLabel: 'Deep work end'
	}}
>
	{#snippet template(args)}
		<div class="max-w-md space-y-2">
			<TimeRangeField
				{...args}
				bind:start={deepWorkStart}
				bind:end={deepWorkEnd}
				onStartChange={(v) => (lastRangeChange = { which: 'onStartChange', value: v })}
				onEndChange={(v) => (lastRangeChange = { which: 'onEndChange', value: v })}
			/>
			<p class="text-sm text-muted-foreground">
				Deep work runs
				<span class="font-medium text-foreground tabular-nums">{deepWorkStart}</span>
				to
				<span class="font-medium text-foreground tabular-nums">{deepWorkEnd}</span>
			</p>
			<p class="text-xs text-muted-foreground tabular-nums">
				{#if lastRangeChange}
					Last callback: {lastRangeChange.which} with {lastRangeChange.value}
				{:else}
					No change callback fired yet
				{/if}
			</p>
		</div>
	{/snippet}
</Story>
