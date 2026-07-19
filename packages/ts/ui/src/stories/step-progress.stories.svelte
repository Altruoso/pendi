<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import StepProgress from '$lib/components/step-progress.svelte';

	// The onboarding wizard's three acts, in their real order.
	const wizardSteps = [
		'Who you are',
		'The shape of your days',
		'What your days hold',
		'Comforts and joys',
		'Finish'
	];

	const longSetup = [
		'Welcome',
		'Your name',
		'Wake and sleep',
		'Commitments',
		'Amenities',
		'Rhythms',
		'Interests',
		'Energy check',
		'A sample day',
		'Finish'
	];

	const { Story } = defineMeta({
		title: 'Components/StepProgress',
		component: StepProgress,
		tags: ['autodocs'],
		argTypes: {
			steps: {
				control: 'object',
				description: 'Ordered step labels; the length defines the track'
			},
			current: { control: { type: 'number', min: 1, step: 1 } },
			minFill: { control: { type: 'range', min: 0, max: 1, step: 0.02 } },
			encouraging: { control: 'boolean' },
			note: { control: 'text' },
			class: { control: 'text' }
		},
		args: {
			steps: wizardSteps,
			current: 3,
			minFill: 0.12,
			encouraging: false,
			class: 'max-w-sm'
		}
	});
</script>

<Story name="Default" />

<Story name="First step" args={{ current: 1 }} />

<Story name="Encouraging start" args={{ current: 1, encouraging: true }} />

<Story name="Final step" args={{ current: 5 }} />

<Story name="With note" args={{ current: 2, note: 'Local, on this device' }} />

<Story
	name="Fill floor"
	args={{
		steps: longSetup,
		current: 1,
		minFill: 0.12
	}}
/>

<Story
	name="No fill floor"
	args={{
		steps: longSetup,
		current: 1,
		minFill: 0
	}}
/>
