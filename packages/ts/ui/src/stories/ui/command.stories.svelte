<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import * as Command from '$lib/components/ui/command/index.js';

	// Declared on sub-parts rather than the root; spread in because argTypes is
	// typed against the root component's props.
	const subpartArgTypes = {
		heading: {
			control: false,
			description: 'Declared on Command.Group: optional section heading rendered above its items'
		},
		title: {
			control: false,
			description: 'Declared on Command.Dialog: accessible dialog title (visually hidden)'
		},
		description: {
			control: false,
			description: 'Declared on Command.Dialog: accessible dialog description (visually hidden)'
		},
		open: { control: false, description: 'Declared on Command.Dialog: bindable open state' },
		portalProps: {
			control: false,
			description: 'Declared on Command.Dialog: props forwarded to the dialog portal'
		}
	} as const;

	const { Story } = defineMeta({
		title: 'Primitives/Command',
		component: Command.Root,
		tags: ['autodocs'],
		argTypes: {
			value: {
				control: false,
				description:
					'Bindable highlighted item value on the root. Command.Input declares its own bindable value that is the search text, not the highlighted item (the Empty state story binds it); Command.Dialog declares a bindable value it forwards to its inner root (highlighted item). Command.Group also declares a local value (falls back to its heading).'
			},
			api: {
				control: false,
				description:
					'Bindable handle to the underlying bits-ui Command root instance. See the Root api readout story.'
			},
			class: { control: 'text' },
			ref: {
				control: false,
				description: 'Bindable element reference; every sub-part exposes the same'
			},
			...subpartArgTypes
		}
	});
</script>

<script lang="ts">
	import { Button } from '$lib/components/ui/button/index.js';
	import { BedDouble, BookOpen, Coffee, Footprints, Leaf, Sun } from '@lucide/svelte';
	import { cn } from '$lib/utils.js';
	import type { CommandRootApi } from '$lib/components/ui/command/command.svelte';

	let highlighted = $state('');
	let lastPlanned = $state('');
	let emptySearch = $state('juggling lessons');
	let paletteOpen = $state(false);

	let commandApi = $state<CommandRootApi | null>(null);
	let apiQuery = $state('');
	let apiValidCount = $state<number | null>(null);
	// getValidItems() is a plain method with no reactive signal of its own, so
	// re-read it after each render the search text touches; the effect runs
	// post-flush, once the root has re-filtered its items.
	$effect(() => {
		void apiQuery;
		apiValidCount = commandApi?.getValidItems().length ?? null;
	});
</script>

<Story name="Palette">
	{#snippet template(args)}
		<div class="flex max-w-md flex-col gap-3">
			<Command.Root
				{...args}
				bind:value={highlighted}
				class={cn('rounded-xl border shadow-md', args.class)}
			>
				<Command.Input placeholder="Search your day..." />
				<Command.List>
					<Command.Empty>Nothing in your day matches that yet.</Command.Empty>
					<Command.Group heading="Plan something">
						<Command.Item onSelect={() => (lastPlanned = 'Morning walk')}>
							<Footprints />
							<span>Morning walk</span>
							<Command.Shortcut>⌘M</Command.Shortcut>
						</Command.Item>
						<Command.Item onSelect={() => (lastPlanned = 'Deep focus block')}>
							<Sun />
							<span>Deep focus block</span>
							<Command.Shortcut>⌘F</Command.Shortcut>
						</Command.Item>
						<Command.Item onSelect={() => (lastPlanned = 'Slow tea break')}>
							<Coffee />
							<span>Slow tea break</span>
						</Command.Item>
					</Command.Group>
					<Command.Separator />
					<Command.Group heading="Rest and recovery">
						<Command.Item onSelect={() => (lastPlanned = 'Twenty minute nap')}>
							<Leaf />
							<span>Twenty minute nap</span>
						</Command.Item>
						<Command.Item disabled>
							<BedDouble />
							<span>Early night (already planned)</span>
						</Command.Item>
					</Command.Group>
					<Command.Separator />
					<Command.Group heading="Go to">
						<Command.LinkItem href="#life" value="Open the Life tab">
							<BookOpen />
							<span>Open the Life tab</span>
						</Command.LinkItem>
					</Command.Group>
				</Command.List>
			</Command.Root>
			<p class="text-muted-foreground text-sm" aria-live="polite">
				{lastPlanned
					? `Planned: ${lastPlanned}.`
					: highlighted
						? `Highlighted: ${highlighted}`
						: 'Arrow through the list, or type to filter.'}
			</p>
		</div>
	{/snippet}
</Story>

<Story name="Empty state">
	{#snippet template()}
		<Command.Root class="max-w-md rounded-xl border shadow-md">
			<Command.Input bind:value={emptySearch} placeholder="Search your day..." />
			<Command.List>
				<Command.Empty>Nothing in your day matches that yet.</Command.Empty>
				<Command.Group heading="Plan something">
					<Command.Item>
						<Footprints />
						<span>Morning walk</span>
					</Command.Item>
					<Command.Item>
						<Coffee />
						<span>Slow tea break</span>
					</Command.Item>
				</Command.Group>
			</Command.List>
		</Command.Root>
	{/snippet}
</Story>

<Story name="Root api readout">
	{#snippet template()}
		<div class="flex max-w-md flex-col gap-3">
			<Command.Root bind:api={commandApi} class="rounded-xl border shadow-md">
				<Command.Input bind:value={apiQuery} placeholder="Search your day..." />
				<Command.List>
					<Command.Empty>Nothing in your day matches that yet.</Command.Empty>
					<Command.Group heading="Plan something">
						<Command.Item>
							<Footprints />
							<span>Morning walk</span>
						</Command.Item>
						<Command.Item>
							<Sun />
							<span>Deep focus block</span>
						</Command.Item>
						<Command.Item>
							<Coffee />
							<span>Slow tea break</span>
						</Command.Item>
					</Command.Group>
					<Command.Group heading="Rest and recovery">
						<Command.Item>
							<Leaf />
							<span>Twenty minute nap</span>
						</Command.Item>
						<Command.Item disabled>
							<BedDouble />
							<span>Early night (already planned)</span>
						</Command.Item>
					</Command.Group>
				</Command.List>
			</Command.Root>
			<p class="text-muted-foreground text-sm" aria-live="polite">
				{apiValidCount === null
					? 'Waiting for the palette to mount.'
					: `api.getValidItems(): ${apiValidCount} selectable ${apiValidCount === 1 ? 'item' : 'items'} right now. Type to filter and watch it follow.`}
			</p>
		</div>
	{/snippet}
</Story>

<Story name="Loading">
	{#snippet template()}
		<Command.Root class="max-w-md rounded-xl border shadow-md">
			<Command.Input placeholder="Search your day..." />
			<Command.List>
				<Command.Loading>
					<p class="text-muted-foreground px-2 py-6 text-center text-sm">
						Gathering today's suggestions...
					</p>
				</Command.Loading>
			</Command.List>
		</Command.Root>
	{/snippet}
</Story>

<Story name="In a dialog">
	{#snippet template()}
		<div class="flex items-center gap-3">
			<Button variant="outline" onclick={() => (paletteOpen = true)}>Open quick actions</Button>
			<p class="text-muted-foreground text-sm">A palette for anything in your day.</p>
		</div>
		<Command.Dialog
			bind:open={paletteOpen}
			title="Quick actions"
			description="Search across your plan and rhythms"
		>
			<Command.Input placeholder="Type to search your day..." />
			<Command.List>
				<Command.Empty>Nothing in your day matches that yet.</Command.Empty>
				<Command.Group heading="Plan something">
					<Command.Item onSelect={() => (paletteOpen = false)}>
						<Footprints />
						<span>Morning walk</span>
						<Command.Shortcut>⌘M</Command.Shortcut>
					</Command.Item>
					<Command.Item onSelect={() => (paletteOpen = false)}>
						<Sun />
						<span>Deep focus block</span>
						<Command.Shortcut>⌘F</Command.Shortcut>
					</Command.Item>
				</Command.Group>
				<Command.Separator />
				<Command.Group heading="Rest and recovery">
					<Command.Item onSelect={() => (paletteOpen = false)}>
						<Leaf />
						<span>Twenty minute nap</span>
					</Command.Item>
				</Command.Group>
			</Command.List>
		</Command.Dialog>
	{/snippet}
</Story>
