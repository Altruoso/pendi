<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import InfoHint from '$lib/components/info-hint.svelte';

	const SIDES = ['top', 'right', 'bottom', 'left'] as const;
	const ALIGNS = ['start', 'center', 'end'] as const;

	const { Story } = defineMeta({
		title: 'Components/InfoHint',
		component: InfoHint,
		tags: ['autodocs'],
		parameters: {
			docs: {
				description: {
					component:
						'A small cross-device "what is this?" affordance: an info icon revealing a short explanation. Deliberately a Popover, not a Tooltip, so it opens on tap for phones and tablets; hover is layered on top for pointers, and the trigger is a real button for keyboard users. The content is portaled, so it escapes any modal or overflow clip.'
				}
			}
		},
		argTypes: {
			text: { control: 'text', description: 'The explanation, when custom markup is not needed.' },
			label: { control: 'text', description: 'Accessible name for the icon button.' },
			side: { control: 'select', options: [...SIDES] },
			align: { control: 'select', options: [...ALIGNS] },
			class: { control: 'text' },
			children: {
				control: false,
				description: 'Snippet: rich popover body; falls back to `text` when omitted.'
			}
		},
		args: {
			text: 'Energy is how awake you tend to feel at this hour, not how busy you are.',
			label: 'About energy',
			side: 'top',
			align: 'center'
		}
	});
</script>

<script lang="ts">
	import { Label } from '$lib/components/ui/label/index.js';
	import { Switch } from '$lib/components/ui/switch/index.js';
</script>

<Story name="Default">
	{#snippet template(args)}
		<div class="flex min-h-40 items-center justify-center">
			<InfoHint {...args} />
		</div>
	{/snippet}
</Story>

<Story
	name="Beside a form label"
	args={{
		text: 'Pendi nudges gently and only once. Nothing stacks up if you skip a day.',
		label: 'About gentle reminders'
	}}
	parameters={{
		docs: {
			description: {
				story:
					'The common placement: riding a form label, explaining the setting in one short line.'
			}
		}
	}}
>
	{#snippet template(args)}
		<div class="flex min-h-40 items-center justify-center">
			<div
				class="border-border bg-card flex w-72 items-center justify-between rounded-xl border p-4"
			>
				<div class="flex items-center gap-1.5">
					<Label for="gentle-reminders">Gentle reminders</Label>
					<InfoHint {...args} />
				</div>
				<Switch id="gentle-reminders" checked />
			</div>
		</div>
	{/snippet}
</Story>

<Story
	name="Placement"
	parameters={{
		// Fixed side-by-side showcase; the template takes no args, so hide the
		// otherwise dead controls panel.
		controls: { disable: true },
		docs: {
			description: { story: 'All four `side` values; the popover flips when space runs out.' }
		}
	}}
>
	{#snippet template()}
		<div class="flex min-h-52 items-center justify-center gap-10">
			{#each SIDES as side (side)}
				<div class="flex flex-col items-center gap-1.5">
					<InfoHint {side} text={`Opens to the ${side}.`} label={`Opens to the ${side}`} />
					<span class="text-muted-foreground text-xs">{side}</span>
				</div>
			{/each}
		</div>
	{/snippet}
</Story>

<Story
	name="Alignment"
	parameters={{
		controls: { disable: true },
		docs: {
			description: { story: 'All three `align` values along the bottom side.' }
		}
	}}
>
	{#snippet template()}
		<div class="flex min-h-52 items-start justify-center gap-10 pt-6">
			{#each ALIGNS as align (align)}
				<div class="flex flex-col items-center gap-1.5">
					<InfoHint
						side="bottom"
						{align}
						text={`Aligned to ${align} of the trigger.`}
						label={`Aligned ${align}`}
					/>
					<span class="text-muted-foreground text-xs">{align}</span>
				</div>
			{/each}
		</div>
	{/snippet}
</Story>

<Story
	name="Rich content"
	args={{ label: 'About the ideal timeline', side: 'bottom' }}
	parameters={{
		docs: {
			description: {
				story: 'The `children` snippet replaces `text` when the explanation needs structure.'
			}
		}
	}}
>
	{#snippet template(args)}
		<div class="flex min-h-52 items-center justify-center">
			<InfoHint {...args}>
				<p class="text-foreground mb-1 font-medium">Your ideal timeline</p>
				<p>
					The day you would live if nothing interrupted. Pendi mirrors it, then bends around what
					actually happens; no day is graded against it.
				</p>
			</InfoHint>
		</div>
	{/snippet}
</Story>
