<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { Progress } from '$lib/components/ui/progress/index.js';
	import type { ComponentProps } from 'svelte';

	const { Story } = defineMeta({
		title: 'Primitives/Progress',
		component: Progress,
		tags: ['autodocs'],
		argTypes: {
			value: {
				control: 'number',
				description:
					'Current value; null marks the bar indeterminate for assistive tech only. This wrapper has no indeterminate animation, so the track paints the same as zero.'
			},
			max: { control: 'number', description: 'Upper bound of the range, defaults to 100' },
			class: { control: 'text', description: 'Extra classes on the track' },
			ref: { control: false, description: 'Bindable element reference' }
		},
		args: { value: 62, max: 100 }
	});
</script>

<script lang="ts">
	import { Button } from '$lib/components/ui/button/index.js';

	const morningBlocks = [
		'A slow coffee',
		'Inbox sweep',
		'The deep work stretch',
		'A walk around the block',
		'Lunch away from the desk',
		'The afternoon wrap-up'
	];
	let placed = $state(2);
</script>

{#snippet template(args: ComponentProps<typeof Progress>)}
	<div class="mx-auto flex w-full max-w-sm flex-col gap-2 py-6">
		<div class="flex items-baseline justify-between text-sm">
			<span class="text-foreground font-medium">Today's plan</span>
			<span class="text-muted-foreground tabular-nums">
				{args.value == null
					? 'settling in'
					: `${Math.round((100 * args.value) / (args.max ?? 100))}%`}
			</span>
		</div>
		<Progress value={args.value} max={args.max} class={args.class} />
	</div>
{/snippet}

<Story name="Day underway" {template} />

<Story name="Just started" args={{ value: 0 }} {template} />

<Story name="Complete" args={{ value: 100 }} {template} />

<Story
	name="Indeterminate"
	args={{ value: null }}
	{template}
	parameters={{
		docs: {
			description: {
				story:
					'value null marks the bar indeterminate in ARIA only: this wrapper draws no indeterminate animation, so the track looks identical to value 0. The readback above the bar is what tells the states apart visually.'
			}
		}
	}}
/>

<Story name="Water by the glass" args={{ value: 5, max: 8 }}>
	{#snippet template(args)}
		<div class="mx-auto flex w-full max-w-sm flex-col gap-2 py-6">
			<div class="flex items-baseline justify-between text-sm">
				<span class="text-foreground font-medium">Water today</span>
				<span class="text-muted-foreground tabular-nums">{args.value} of {args.max} glasses</span>
			</div>
			<Progress value={args.value} max={args.max} class={args.class} />
		</div>
	{/snippet}
</Story>

<Story name="A morning that fills in" parameters={{ controls: { disable: true } }}>
	{#snippet template()}
		<div class="mx-auto flex w-full max-w-sm flex-col gap-3 py-6">
			<div class="flex items-baseline justify-between text-sm">
				<span class="text-foreground font-medium">Blocks placed</span>
				<span class="text-muted-foreground tabular-nums">{placed} of {morningBlocks.length}</span>
			</div>
			<Progress value={placed} max={morningBlocks.length} />
			<p class="text-muted-foreground text-sm">
				{placed > 0 ? `Just placed: ${morningBlocks[placed - 1]}` : 'Nothing placed yet. No rush.'}
			</p>
			<div class="flex gap-2">
				<Button
					size="sm"
					disabled={placed >= morningBlocks.length}
					onclick={() => (placed = Math.min(placed + 1, morningBlocks.length))}
				>
					Place the next block
				</Button>
				<Button size="sm" variant="ghost" onclick={() => (placed = 0)}>Start over</Button>
			</div>
		</div>
	{/snippet}
</Story>
