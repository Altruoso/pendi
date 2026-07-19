<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import Stepper from '$lib/components/stepper.svelte';

	const { Story } = defineMeta({
		title: 'Components/Stepper',
		component: Stepper,
		tags: ['autodocs'],
		argTypes: {
			value: {
				control: false,
				description: 'Current count, or undefined when the field is blank (bindable)'
			},
			onValueChange: {
				control: false,
				description: 'Called with the number, or undefined when cleared'
			},
			min: { control: 'number' },
			max: { control: 'number' },
			step: { control: 'number' },
			allowEmpty: {
				control: 'boolean',
				description: 'Keeps an optional field genuinely blank instead of coercing to 0'
			},
			suffix: { control: 'text' },
			disabled: { control: 'boolean' },
			id: { control: 'text' },
			name: { control: 'text' },
			'aria-label': { control: 'text' },
			class: { control: 'text' }
		},
		args: {
			'aria-label': 'Count'
		}
	});
</script>

<script lang="ts">
	let restEvery = $state<number | undefined>(3);
	let restLast = $state('nothing yet');
	let episodesTonight = $state<number | undefined>(undefined);
</script>

<Story name="Default" args={{ min: 1, max: 30, suffix: 'days' }}>
	{#snippet template(args)}
		<div class="space-y-2">
			<Stepper
				{...args}
				bind:value={restEvery}
				onValueChange={(v) => (restLast = String(v))}
				aria-label="Rest day cadence"
			/>
			<p class="text-muted-foreground text-xs">Last onValueChange: {restLast}</p>
		</div>
	{/snippet}
</Story>

<Story name="Starts blank" args={{ min: 0, max: 24, suffix: 'eps' }}>
	{#snippet template(args)}
		<Stepper {...args} bind:value={episodesTonight} aria-label="Episodes tonight" />
	{/snippet}
</Story>

<Story
	name="Never blank"
	args={{ value: 0, min: 0, max: 10, allowEmpty: false, 'aria-label': 'Breaks per day' }}
/>

<Story
	name="At the top"
	args={{ value: 5, min: 0, max: 5, suffix: 'walks', 'aria-label': 'Walks this week' }}
/>

<Story
	name="Bigger steps"
	args={{ value: 25, min: 0, max: 60, step: 5, suffix: 'min', 'aria-label': 'Stretch minutes' }}
/>

<Story name="Unbounded" args={{ value: 7, 'aria-label': 'Pages read' }} />

<Story name="Disabled" args={{ value: 2, suffix: 'days', disabled: true }} />
