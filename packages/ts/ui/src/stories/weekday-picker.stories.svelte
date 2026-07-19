<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import WeekdayPicker from '$lib/components/weekday-picker.svelte';

	const { Story } = defineMeta({
		title: 'Components/WeekdayPicker',
		component: WeekdayPicker,
		tags: ['autodocs'],
		argTypes: {
			value: {
				control: false,
				description:
					"Selected day codes 'MO'..'SU', always handed back sorted in week order (bindable)"
			},
			onValueChange: {
				control: false,
				description: 'Called with the sorted day codes after every toggle'
			},
			multiple: { control: 'boolean' },
			weekStart: {
				control: 'inline-radio',
				options: [0, 1],
				description: '0 = Sunday-first display, 1 = Monday-first (default)'
			},
			size: { control: 'inline-radio', options: ['sm', 'default'] },
			quickSets: { control: 'boolean' },
			disabled: { control: 'object', description: "Day codes that can't be toggled" },
			class: { control: 'text' },
			'aria-label': { control: 'text' }
		},
		args: {
			class: 'max-w-md',
			'aria-label': 'Days of the week'
		}
	});
</script>

<script lang="ts">
	let movementDays = $state<string[]>(['MO', 'WE', 'FR']);
	let movementLast = $state('nothing yet');
	let focusDays = $state<string[]>(['MO', 'TU', 'WE', 'TH', 'FR']);
	let laundryDay = $state<string[]>(['SA']);
</script>

<Story name="Default">
	{#snippet template(args)}
		<div class="space-y-2">
			<WeekdayPicker
				{...args}
				bind:value={movementDays}
				onValueChange={(v) => (movementLast = `[${v.join(', ')}]`)}
				aria-label="Movement days"
			/>
			<p class="text-muted-foreground text-xs">Last onValueChange: {movementLast}</p>
		</div>
	{/snippet}
</Story>

<Story name="Quick sets" args={{ quickSets: true }}>
	{#snippet template(args)}
		<WeekdayPicker {...args} bind:value={focusDays} aria-label="Deep focus days" />
	{/snippet}
</Story>

<Story name="Single select" args={{ multiple: false }}>
	{#snippet template(args)}
		<WeekdayPicker {...args} bind:value={laundryDay} aria-label="Laundry day" />
	{/snippet}
</Story>

<Story name="Sunday first" args={{ weekStart: 0, value: ['SA', 'SU'] }} />

<Story name="Small" args={{ size: 'sm', value: ['TU', 'TH'] }} />

<Story
	name="Locked weekend"
	args={{
		quickSets: true,
		disabled: ['SA', 'SU'],
		value: ['MO', 'TU', 'WE', 'TH', 'FR'],
		'aria-label': 'Working days'
	}}
/>

<Story name="Empty" args={{ value: [] }} />
