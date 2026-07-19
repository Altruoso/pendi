<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import TrialTimeline from '$lib/components/trial-timeline.svelte';

	// Every step arrives fully formatted by the caller; the rail stays free of
	// billing, date, and store logic.
	const trialSteps = [
		{
			title: 'Today: everything unlocks',
			description: 'The full planner, insights, and Pendi itself, free for 7 days.'
		},
		{
			title: 'Day 5: a friendly heads-up',
			description: 'We remind you before anything changes, with one tap to cancel.'
		},
		{
			title: 'Day 7: your plan begins',
			description: 'You are charged $4.99 a month unless you cancelled. Cancel any time.'
		}
	];

	const { Story } = defineMeta({
		title: 'Components/TrialTimeline',
		component: TrialTimeline,
		tags: ['autodocs'],
		argTypes: {
			heading: { control: 'text' },
			steps: {
				control: 'object',
				description:
					'Milestones top to bottom, fully formatted by the caller. Each step may carry an icon Component, which the control panel cannot edit; see the With icons story.'
			}
		},
		args: {
			heading: 'How your free trial works',
			steps: trialSteps
		}
	});
</script>

<script lang="ts">
	import { BellRing, CreditCard, Sparkles } from '@lucide/svelte';

	const iconSteps = [
		{ ...trialSteps[0], icon: Sparkles },
		{ ...trialSteps[1], icon: BellRing },
		{ ...trialSteps[2], icon: CreditCard }
	];
</script>

<Story name="Default" />

<Story name="No heading" args={{ heading: undefined }} />

<Story name="With icons">
	{#snippet template(args)}
		<!-- Icons ride along per step; steps without one fall back to a quiet dot. -->
		<div class="max-w-sm">
			<TrialTimeline {...args} steps={iconSteps} />
		</div>
	{/snippet}
</Story>

<Story
	name="Single step"
	args={{
		heading: 'What happens next',
		steps: [
			{
				title: 'Your plan is active',
				description: 'Everything is unlocked. Manage or cancel from Settings whenever you like.'
			}
		]
	}}
/>

<Story
	name="Longer journey"
	args={{
		heading: 'Getting set up with Pendi',
		steps: [
			{
				title: 'Tell Pendi about your days',
				description: 'A short onboarding shapes the first plan around your real life.'
			},
			{
				title: 'Live a few days together',
				description: 'Pendi learns your energy and rhythms from what actually happens.'
			},
			{
				title: 'The plan starts fitting',
				description: 'Blocks land where your energy already is, not where a template says.'
			},
			{
				title: 'Invite your people',
				description: 'Share circles with friends so connection time plans itself too.'
			},
			{
				title: 'Make it yours',
				description: 'Themes, accents, and widgets tune the surface to how you like it.'
			}
		]
	}}
/>
