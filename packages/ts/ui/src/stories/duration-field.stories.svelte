<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import DurationField from '$lib/components/duration-field.svelte';

	const { Story } = defineMeta({
		title: 'Components/DurationField',
		component: DurationField,
		tags: ['autodocs'],
		argTypes: {
			value: {
				control: false,
				description: 'Bindable duration in plain minutes (undefined = blank when allowEmpty)'
			},
			onValueChange: {
				control: false,
				description: 'Called with the new minutes (or undefined) on every commit'
			},
			min: { control: 'number' },
			max: { control: 'number' },
			step: { control: 'number' },
			allowEmpty: { control: 'boolean' },
			disabled: { control: 'boolean' },
			id: { control: 'text' },
			name: { control: 'text' },
			'aria-label': { control: 'text' },
			class: { control: 'text' }
		},
		args: {
			'aria-label': 'Duration'
		}
	});
</script>

<script lang="ts">
	// Backing runes for the bound demo. lastDurationChange wraps the payload so
	// "never fired" and "fired with undefined" stay distinguishable.
	let napMinutes = $state<number | undefined>(25);
	let lastDurationChange = $state<{ value: number | undefined } | null>(null);
</script>

<!-- Under an hour the raw minutes stay legible on their own: no hint. -->
<Story name="Default" args={{ value: 45, 'aria-label': 'Focus block length' }} />

<!-- Past 60 the hours read back beside the field: 90 quietly means 1h 30m. -->
<Story name="Hours readback" args={{ value: 90, 'aria-label': 'Deep work length' }} />

<Story
	name="Coarse steps"
	args={{ value: 120, step: 15, max: 360, 'aria-label': 'Study session length' }}
/>

<!-- allowEmpty keeps an optional duration genuinely blank, never coerced to 0. -->
<Story name="Empty allowed" args={{ allowEmpty: true, 'aria-label': 'Optional wind-down' }} />

<Story
	name="Bounded"
	args={{ value: 20, min: 10, max: 60, step: 5, 'aria-label': 'Break length' }}
/>

<Story name="In a form" args={{ value: 30, name: 'walkMinutes', id: 'walk-minutes' }} />

<Story name="Disabled" args={{ value: 60, disabled: true }} />

<!-- Two-way binding plus onValueChange: the captions follow the bound minutes
     and the last onValueChange payload (a cleared value reads as "empty"). -->
<Story name="Bound value" args={{ allowEmpty: true, 'aria-label': 'Nap length' }}>
	{#snippet template(args)}
		<div class="max-w-sm space-y-2">
			<DurationField
				{...args}
				bind:value={napMinutes}
				onValueChange={(v) => (lastDurationChange = { value: v })}
			/>
			<p class="text-sm text-muted-foreground">
				{#if napMinutes != null}
					A {napMinutes} minute nap after lunch
				{:else}
					No nap planned today
				{/if}
			</p>
			<p class="text-xs text-muted-foreground">
				{#if lastDurationChange == null}
					No onValueChange fired yet
				{:else if lastDurationChange.value != null}
					Last onValueChange: {lastDurationChange.value} min
				{:else}
					Last onValueChange: empty
				{/if}
			</p>
		</div>
	{/snippet}
</Story>
