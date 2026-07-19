<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { getLocalTimeZone, today } from '@internationalized/date';
	import DateField from '$lib/components/date-field.svelte';

	// Demo dates derived with @internationalized/date (never raw Date math):
	// stable relative to "today" so the stories stay truthful on any day.
	const now = today(getLocalTimeZone());
	const iso = (offsetDays: number) => now.add({ days: offsetDays }).toString();

	const { Story } = defineMeta({
		title: 'Components/DateField',
		component: DateField,
		tags: ['autodocs'],
		argTypes: {
			value: {
				control: false,
				description: 'Bindable ISO "YYYY-MM-DD" date; undefined = unset'
			},
			onValueChange: {
				control: false,
				description: 'Called with the ISO date, or undefined when cleared'
			},
			min: { control: 'text', description: 'Earliest selectable ISO date (inclusive)' },
			max: { control: 'text', description: 'Latest selectable ISO date (inclusive)' },
			quickSets: {
				control: 'object',
				description: 'One-tap relative fills: { label, offsetDays } from today'
			},
			clearable: { control: 'boolean' },
			disabled: { control: 'boolean' },
			id: { control: 'text' },
			name: { control: 'text', description: 'Renders a hidden input for plain form posts' },
			placeholder: { control: 'text' },
			'aria-label': { control: 'text' },
			class: { control: 'text' }
		},
		args: {
			'aria-label': 'Date'
		}
	});
</script>

<script lang="ts">
	// Backing runes for the bound demo. lastDateChange wraps the payload so
	// "never fired" and "cleared to undefined" stay distinguishable.
	let examDate = $state<string | undefined>(iso(21));
	let lastDateChange = $state<{ value: string | undefined } | null>(null);
</script>

<!-- Empty until picked; the placeholder invites, never presumes. -->
<Story name="Default" args={{ placeholder: 'Pick a date' }} />

<Story name="Prefilled" args={{ value: iso(7), 'aria-label': 'Trip start' }} />

<!-- Quick sets fill the field in one tap for questions a calendar spin fits
     poorly ("when did you last see the dentist?"). -->
<Story
	name="Quick sets"
	args={{
		'aria-label': 'Last checkup',
		placeholder: 'When was it?',
		quickSets: [
			{ label: 'Yesterday', offsetDays: -1 },
			{ label: 'A week ago', offsetDays: -7 },
			{ label: 'A month ago', offsetDays: -30 }
		]
	}}
/>

<!-- min/max bound the calendar and typed entry; out-of-range typed dates are
     rejected, never silently clamped. -->
<Story
	name="Bounded range"
	args={{
		value: iso(3),
		min: iso(0),
		max: iso(14),
		'aria-label': 'Reschedule within two weeks'
	}}
/>

<!-- A required date keeps no clear affordance. -->
<Story name="Not clearable" args={{ value: iso(1), clearable: false, 'aria-label': 'Due date' }} />

<Story name="In a form" args={{ value: iso(0), name: 'startDate', id: 'start-date' }} />

<Story name="Disabled" args={{ value: iso(5), disabled: true }} />

<!-- Two-way binding plus onValueChange; clearing sets the bound value back to
     undefined, and both captions follow (the second shows the raw payload,
     including the cleared undefined). -->
<Story name="Bound value" args={{ min: iso(0), 'aria-label': 'Exam date' }}>
	{#snippet template(args)}
		<div class="max-w-xs space-y-2">
			<DateField
				{...args}
				bind:value={examDate}
				onValueChange={(v) => (lastDateChange = { value: v })}
			/>
			<p class="text-sm text-muted-foreground">
				{#if examDate}
					Exam on <span class="font-medium text-foreground tabular-nums">{examDate}</span>
				{:else}
					No exam scheduled
				{/if}
			</p>
			<p class="text-xs text-muted-foreground">
				{#if lastDateChange == null}
					No onValueChange fired yet
				{:else if lastDateChange.value != null}
					Last onValueChange: <span class="tabular-nums">{lastDateChange.value}</span>
				{:else}
					Last onValueChange: undefined (cleared)
				{/if}
			</p>
		</div>
	{/snippet}
</Story>
