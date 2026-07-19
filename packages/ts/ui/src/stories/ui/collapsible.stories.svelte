<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import * as Collapsible from '$lib/components/ui/collapsible/index.js';

	const { Story } = defineMeta({
		title: 'Primitives/Collapsible',
		component: Collapsible.Root,
		tags: ['autodocs'],
		argTypes: {
			open: { control: 'boolean', description: 'Bindable open state' },
			disabled: { control: 'boolean', description: 'Passed through to the bits-ui root' },
			ref: {
				control: false,
				description: 'Bindable element reference; Trigger and Content expose the same'
			}
		},
		args: { open: false, disabled: false }
	});
</script>

<script lang="ts">
	import { Button } from '$lib/components/ui/button/index.js';
	import { ChevronDown, Waves } from '@lucide/svelte';
	import { cn } from '$lib/utils.js';

	let restOpen = $state(false);
	let rhythmsOpen = $state(false);

	const rhythms = [
		{ id: 'rh-pages', label: 'Morning pages', cadence: 'Every day' },
		{ id: 'rh-run', label: 'Run club', cadence: 'Tue and Thu' },
		{ id: 'rh-reset', label: 'Sunday reset', cadence: 'Weekly' }
	];
</script>

<Story name="Playground">
	{#snippet template(args)}
		<Collapsible.Root {...args} class="w-80">
			<!-- The chevron follows data-state so it stays truthful whether the
			     collapsible is toggled by click or by the open control. -->
			<Collapsible.Trigger
				class="group border-border hover:bg-muted flex w-full items-center justify-between rounded-lg border px-3 py-2 text-sm font-medium transition-colors"
			>
				Afternoon rest options
				<ChevronDown
					class="text-muted-foreground size-4 transition-transform group-data-[state=open]:rotate-180"
				/>
			</Collapsible.Trigger>
			<Collapsible.Content class="text-muted-foreground px-3 pt-2 text-sm">
				A short nap, a slow tea, or ten minutes on the balcony. Whatever restores you.
			</Collapsible.Content>
		</Collapsible.Root>
	{/snippet}
</Story>

<Story name="Interactive">
	{#snippet template()}
		<Collapsible.Root bind:open={restOpen} class="w-80">
			<Collapsible.Trigger
				class="border-border hover:bg-muted flex w-full items-center justify-between rounded-lg border px-3 py-2 text-sm font-medium transition-colors"
			>
				<span class="flex items-center gap-2">
					<Waves class="text-muted-foreground size-4" />
					Ways to rest today
				</span>
				<ChevronDown
					class={cn('text-muted-foreground size-4 transition-transform', restOpen && 'rotate-180')}
				/>
			</Collapsible.Trigger>
			<Collapsible.Content>
				<ul class="text-muted-foreground flex flex-col gap-1.5 px-3 pt-2 text-sm">
					<li>Twenty minute nap after lunch</li>
					<li>Slow tea on the balcony</li>
					<li>A chapter of something easy</li>
				</ul>
			</Collapsible.Content>
		</Collapsible.Root>
	{/snippet}
</Story>

<Story name="Open by default" args={{ open: true }}>
	{#snippet template(args)}
		<Collapsible.Root {...args} class="w-80">
			<Collapsible.Trigger
				class="group border-border hover:bg-muted flex w-full items-center justify-between rounded-lg border px-3 py-2 text-sm font-medium transition-colors"
			>
				Tomorrow at a glance
				<ChevronDown
					class="text-muted-foreground size-4 transition-transform group-data-[state=open]:rotate-180"
				/>
			</Collapsible.Trigger>
			<Collapsible.Content class="text-muted-foreground px-3 pt-2 text-sm">
				A lighter day: one meeting, a long focus block, and the evening left open.
			</Collapsible.Content>
		</Collapsible.Root>
	{/snippet}
</Story>

<Story name="Section pattern">
	{#snippet template()}
		<div class="w-96">
			<div class="flex items-center justify-between">
				<Collapsible.Root bind:open={rhythmsOpen} class="min-w-0 flex-1">
					<Collapsible.Trigger
						class="hover:bg-muted flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors"
					>
						<span class="font-serif text-base">Rhythms</span>
						<span class="text-muted-foreground text-sm">{rhythms.length}</span>
						<ChevronDown
							class={cn(
								'text-muted-foreground ml-auto size-4 transition-transform',
								rhythmsOpen && 'rotate-180'
							)}
						/>
					</Collapsible.Trigger>
					<Collapsible.Content>
						<ul class="flex flex-col gap-1 px-2 pt-1">
							{#each rhythms as rhythm (rhythm.id)}
								<li class="flex items-baseline justify-between py-1 text-sm">
									<span>{rhythm.label}</span>
									<span class="text-muted-foreground text-xs">{rhythm.cadence}</span>
								</li>
							{/each}
						</ul>
					</Collapsible.Content>
				</Collapsible.Root>
				<Button size="sm" variant="outline" class="ml-2 shrink-0">+ Add</Button>
			</div>
		</div>
	{/snippet}
</Story>

<Story name="Disabled">
	{#snippet template()}
		<Collapsible.Root disabled class="w-80">
			<Collapsible.Trigger
				class="border-border flex w-full items-center justify-between rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-50"
			>
				Archived seasons
				<ChevronDown class="text-muted-foreground size-4" />
			</Collapsible.Trigger>
			<Collapsible.Content class="text-muted-foreground px-3 pt-2 text-sm">
				Nothing here yet.
			</Collapsible.Content>
		</Collapsible.Root>
	{/snippet}
</Story>
