<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import Slider from '$lib/components/slider.svelte';

	const { Story } = defineMeta({
		title: 'Components/Slider',
		component: Slider,
		tags: ['autodocs'],
		argTypes: {
			value: { control: false, description: 'Current value as a plain number (bindable)' },
			onValueChange: { control: false, description: 'Called with the number on every change' },
			min: { control: 'number' },
			max: { control: 'number' },
			step: { control: 'number' },
			showValue: { control: 'boolean' },
			formatValue: {
				control: false,
				description:
					'Formats the value bubble, e.g. "7.5h" or "25 min". Demonstrated in the bubble stories.'
			},
			ticks: { control: 'object', description: 'Values to mark on the track' },
			disabled: { control: 'boolean' },
			id: { control: 'text' },
			name: { control: 'text', description: 'Renders a hidden input for plain form posts' },
			'aria-label': { control: 'text' },
			class: { control: 'text' }
		},
		args: {
			min: 0,
			max: 10,
			step: 1,
			'aria-label': 'Amount',
			class: 'max-w-md'
		}
	});
</script>

<script lang="ts">
	let energy = $state(6);
	let sleepHours = $state(7.5);
	let focusMinutes = $state(45);
</script>

<Story name="Default">
	{#snippet template(args)}
		<Slider {...args} bind:value={energy} aria-label="Morning energy" />
	{/snippet}
</Story>

<Story name="Value bubble">
	{#snippet template(args)}
		<Slider
			{...args}
			bind:value={sleepHours}
			min={4}
			max={12}
			step={0.5}
			showValue
			formatValue={(v) => `${v}h`}
			aria-label="Hours of sleep"
		/>
	{/snippet}
</Story>

<Story name="With ticks">
	{#snippet template(args)}
		<Slider
			{...args}
			bind:value={focusMinutes}
			min={15}
			max={90}
			step={5}
			ticks={[30, 45, 60, 75]}
			showValue
			formatValue={(v) => `${v} min`}
			aria-label="Focus block length"
		/>
	{/snippet}
</Story>

<Story
	name="In a form"
	args={{
		value: 20,
		min: 0,
		max: 60,
		step: 5,
		showValue: true,
		name: 'winddownMinutes',
		id: 'winddown',
		'aria-label': 'Wind-down minutes'
	}}
/>

<Story name="Disabled" args={{ value: 4, disabled: true }} />
