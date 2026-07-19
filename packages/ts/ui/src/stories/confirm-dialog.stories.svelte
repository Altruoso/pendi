<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import ConfirmDialog from '$lib/components/confirm-dialog.svelte';

	const { Story } = defineMeta({
		title: 'Components/ConfirmDialog',
		component: ConfirmDialog,
		tags: ['autodocs'],
		parameters: {
			docs: {
				description: {
					component:
						'A passive confirm popup for actions that cannot be undone; the one sanctioned bare-Dialog use, never an input surface. Loss-framed by convention: the title names what is at stake, the dismiss reads as keeping it, and `destructive` styles the commit button.'
				}
			}
		},
		argTypes: {
			open: {
				control: false,
				description: 'Bindable open state; every story drives it from a trigger button.'
			},
			title: { control: 'text' },
			description: { control: 'text' },
			confirmLabel: { control: 'text' },
			cancelLabel: { control: 'text' },
			destructive: { control: 'boolean' },
			onConfirm: {
				control: false,
				description: 'Called after the confirm button closes the dialog.'
			}
		},
		args: {
			title: 'Start today over?',
			description: 'Pendi will rebuild the plan from your rhythms. Finished blocks stay finished.',
			confirmLabel: 'Rebuild the day',
			cancelLabel: 'Cancel',
			destructive: false
		}
	});
</script>

<script lang="ts">
	import { Button } from '$lib/components/ui/button/index.js';

	let openDefault = $state(false);
	let openDestructive = $state(false);
	let openOutcome = $state(false);
	let outcome = $state('nothing confirmed yet');
</script>

<Story
	name="Default"
	parameters={{
		docs: {
			description: {
				story: 'A non-destructive confirmation: the commit button keeps the default accent.'
			}
		}
	}}
>
	{#snippet template(args)}
		<Button variant="outline" onclick={() => (openDefault = true)}>Start over</Button>
		<ConfirmDialog {...args} bind:open={openDefault} onConfirm={() => {}} />
	{/snippet}
</Story>

<Story
	name="Destructive"
	args={{
		title: 'Drop the Tuesday studio class?',
		description: 'Pendi will stop planning around it. Past sessions stay in Reflect.',
		confirmLabel: 'Drop it',
		cancelLabel: 'Keep it',
		destructive: true
	}}
	parameters={{
		docs: {
			description: {
				story:
					'`destructive` styles the commit button for removals. The dismiss is framed as keeping the thing, so the safe path reads as the warm one.'
			}
		}
	}}
>
	{#snippet template(args)}
		<Button variant="outline" onclick={() => (openDestructive = true)}>Remove commitment</Button>
		<ConfirmDialog {...args} bind:open={openDestructive} onConfirm={() => {}} />
	{/snippet}
</Story>

<Story
	name="Confirm outcome"
	args={{
		title: 'Let this reminder go?',
		description: 'It will not come back. You can always add a new one.',
		confirmLabel: 'Let it go',
		cancelLabel: 'Keep it',
		destructive: true
	}}
	parameters={{
		docs: {
			description: {
				story:
					'`onConfirm` fires only on the commit button, after the dialog closes; cancelling never calls it. The caption tracks the result.'
			}
		}
	}}
>
	{#snippet template(args)}
		<div class="flex flex-col items-start gap-2">
			<Button variant="outline" onclick={() => (openOutcome = true)}>Dismiss reminder</Button>
			<p class="text-muted-foreground text-xs">Outcome: {outcome}</p>
		</div>
		<ConfirmDialog
			{...args}
			bind:open={openOutcome}
			onConfirm={() => (outcome = 'reminder let go')}
		/>
	{/snippet}
</Story>
