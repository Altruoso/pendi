<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import * as Card from '$lib/components/ui/card/index.js';

	const { Story } = defineMeta({
		title: 'Primitives/Card',
		component: Card.Root,
		tags: ['autodocs'],
		argTypes: {
			size: {
				control: 'inline-radio',
				options: ['default', 'sm'],
				description: 'Density of the whole card; sub-parts read it via group data attributes'
			},
			class: { control: 'text' },
			ref: { control: false, description: 'Bindable reference to the root element' },
			children: {
				control: false,
				description:
					'Card body snippet, composed from Header/Title/Description/Action/Content/Footer'
			}
		},
		args: { size: 'default' }
	});
</script>

<script lang="ts">
	import { Button } from '$lib/components/ui/button/index.js';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Ellipsis } from '@lucide/svelte';
	import { cn } from '$lib/utils.js';

	const planRows = [
		{ time: '08:30', label: 'Morning pages with coffee' },
		{ time: '09:30', label: 'Deep focus: thesis chapter' },
		{ time: '12:30', label: 'Lunch away from the desk' },
		{ time: '17:30', label: 'Golden hour walk' }
	];
</script>

<Story name="Full anatomy">
	{#snippet template(args)}
		<Card.Root {...args} class={cn('max-w-sm', args.class)}>
			<Card.Header>
				<Card.Title>Tuesday, drafted</Card.Title>
				<Card.Description>
					A gentle start, deep focus before lunch, and a walk at golden hour.
				</Card.Description>
				<Card.Action>
					<Button variant="ghost" size="icon-sm" aria-label="Plan options">
						<Ellipsis />
					</Button>
				</Card.Action>
			</Card.Header>
			<Card.Content>
				<ul class="flex flex-col gap-2">
					{#each planRows as row (row.time)}
						<li class="flex items-baseline gap-3">
							<span class="text-muted-foreground w-10 shrink-0 text-xs tabular-nums">
								{row.time}
							</span>
							<span>{row.label}</span>
						</li>
					{/each}
				</ul>
			</Card.Content>
			<Card.Footer class="gap-2">
				<Button size="sm">Looks good</Button>
				<Button size="sm" variant="ghost">Reshuffle gently</Button>
			</Card.Footer>
		</Card.Root>
	{/snippet}
</Story>

<Story name="Small size" args={{ size: 'sm' }}>
	{#snippet template(args)}
		<Card.Root {...args} class={cn('max-w-xs', args.class)}>
			<Card.Header>
				<Card.Title>Evening wind-down</Card.Title>
				<Card.Description>Three small steps toward a good night.</Card.Description>
				<Card.Action>
					<Badge variant="secondary">Rest</Badge>
				</Card.Action>
			</Card.Header>
			<Card.Content>Chamomile tea, screens away by ten, and one line in the journal.</Card.Content>
		</Card.Root>
	{/snippet}
</Story>

<Story name="Without footer">
	{#snippet template(args)}
		<Card.Root {...args} class={cn('max-w-sm', args.class)}>
			<Card.Header>
				<Card.Title>Your rhythms this week</Card.Title>
				<Card.Description>Morning pages held steady, run club made it twice.</Card.Description>
			</Card.Header>
			<Card.Content>
				No pressure either way. Thursday looks like a good window for the third run.
			</Card.Content>
		</Card.Root>
	{/snippet}
</Story>

<Story name="Content only">
	{#snippet template(args)}
		<Card.Root {...args} class={cn('max-w-sm', args.class)}>
			<Card.Content>
				Quiet afternoon ahead. Pendi kept two hours free after your last meeting.
			</Card.Content>
		</Card.Root>
	{/snippet}
</Story>
