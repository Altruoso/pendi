<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import * as Sheet from '$lib/components/ui/sheet/index.js';
	import type { Component } from 'svelte';

	// Sheet is a multi-part group, so the meta component is widened to the
	// union of props declared locally across the wrappers: Root owns open,
	// Content owns side/showCloseButton/portalProps, and every part accepts
	// class/ref/children.
	type StoryArgs = {
		open?: boolean;
		side?: 'top' | 'right' | 'bottom' | 'left';
		showCloseButton?: boolean;
		class?: string;
		portalProps?: Record<string, unknown>;
		ref?: HTMLElement | null;
		children?: unknown;
	};

	const { Story } = defineMeta({
		title: 'Primitives/Sheet',
		component: Sheet.Root as unknown as Component<StoryArgs>,
		tags: ['autodocs'],
		argTypes: {
			open: {
				control: false,
				description: 'Bindable open state on Root; the stories bind it to local runes'
			},
			side: {
				control: 'select',
				options: ['top', 'right', 'bottom', 'left'],
				description: 'Edge of the screen the Content slides in from'
			},
			showCloseButton: {
				control: 'boolean',
				description: 'Corner close button on Content'
			},
			class: {
				control: 'text',
				description: 'Extra classes, wired to Content here; every part accepts class'
			},
			portalProps: {
				control: false,
				description: 'Forwarded to the Portal that hosts the Overlay and Content'
			},
			ref: {
				control: false,
				description: 'Bindable element reference, available on every part'
			},
			children: {
				control: false,
				description: 'Content body snippet, required on Content'
			}
		},
		args: { side: 'right', showCloseButton: true }
	});
</script>

<script lang="ts">
	import { Button } from '$lib/components/ui/button/index.js';
	import { DateFormatter, getLocalTimeZone, today } from '@internationalized/date';

	let eveningOpen = $state(false);
	let glanceOpen = $state(false);
	let captureOpen = $state(false);
	let wakeOpen = $state(false);
	let quietOpen = $state(false);

	const tz = getLocalTimeZone();
	const tomorrowLabel = new DateFormatter('en-US', {
		weekday: 'long',
		month: 'long',
		day: 'numeric'
	}).format(today(tz).add({ days: 1 }).toDate(tz));

	const glance = [
		{ part: 'Morning', note: 'A walk, then the deep work stretch' },
		{ part: 'Afternoon', note: 'Lighter work and a long lunch' },
		{ part: 'Evening', note: 'Supper with friends, then wind-down' }
	];

	const wakeWindows = ['Half past six', 'Seven', 'Half past seven'];
	let wakeChoice = $state('Seven');
</script>

<Story name="Evening settings">
	{#snippet template(args)}
		<div class="flex justify-center py-12">
			<Sheet.Root bind:open={eveningOpen}>
				<Sheet.Trigger>
					{#snippet child({ props })}
						<Button variant="outline" {...props}>Open evening settings</Button>
					{/snippet}
				</Sheet.Trigger>
				<Sheet.Content side={args.side} showCloseButton={args.showCloseButton} class={args.class}>
					<Sheet.Header>
						<Sheet.Title>Evening settings</Sheet.Title>
						<Sheet.Description>Small switches for a calmer wind-down.</Sheet.Description>
					</Sheet.Header>
					<div class="flex flex-col gap-3 px-4">
						<div class="bg-muted flex items-center justify-between rounded-md px-3 py-2 text-sm">
							<span class="text-foreground">Wind-down reminder</span>
							<span class="text-muted-foreground">Half past nine</span>
						</div>
						<div class="bg-muted flex items-center justify-between rounded-md px-3 py-2 text-sm">
							<span class="text-foreground">Tomorrow's first block</span>
							<span class="text-muted-foreground">A slow coffee</span>
						</div>
						<div class="bg-muted flex items-center justify-between rounded-md px-3 py-2 text-sm">
							<span class="text-foreground">Weekend lie-in</span>
							<span class="text-muted-foreground">Until nine</span>
						</div>
					</div>
					<Sheet.Footer>
						<Sheet.Close>
							{#snippet child({ props })}
								<Button {...props}>Save and close</Button>
							{/snippet}
						</Sheet.Close>
					</Sheet.Footer>
				</Sheet.Content>
			</Sheet.Root>
		</div>
	{/snippet}
</Story>

<Story name="The day at a glance" args={{ side: 'left' }}>
	{#snippet template(args)}
		<div class="flex justify-center py-12">
			<Sheet.Root bind:open={glanceOpen}>
				<Sheet.Trigger>
					{#snippet child({ props })}
						<Button variant="outline" {...props}>Peek at the day</Button>
					{/snippet}
				</Sheet.Trigger>
				<Sheet.Content side={args.side} showCloseButton={args.showCloseButton} class={args.class}>
					<Sheet.Header>
						<Sheet.Title>The day at a glance</Sheet.Title>
						<Sheet.Description>Where the hours are headed.</Sheet.Description>
					</Sheet.Header>
					<div class="flex flex-col gap-1 px-4">
						{#each glance as row (row.part)}
							<div class="hover:bg-muted rounded-md px-3 py-2">
								<p class="text-foreground text-sm font-medium">{row.part}</p>
								<p class="text-muted-foreground text-sm">{row.note}</p>
							</div>
						{/each}
					</div>
					<Sheet.Footer>
						<Sheet.Close>
							{#snippet child({ props })}
								<Button variant="outline" {...props}>Back to the plan</Button>
							{/snippet}
						</Sheet.Close>
					</Sheet.Footer>
				</Sheet.Content>
			</Sheet.Root>
		</div>
	{/snippet}
</Story>

<Story name="Quick capture" args={{ side: 'top' }}>
	{#snippet template(args)}
		<div class="flex justify-center py-12">
			<Sheet.Root bind:open={captureOpen}>
				<Sheet.Trigger>
					{#snippet child({ props })}
						<Button variant="outline" {...props}>Catch a thought</Button>
					{/snippet}
				</Sheet.Trigger>
				<Sheet.Content side={args.side} showCloseButton={args.showCloseButton} class={args.class}>
					<Sheet.Header>
						<Sheet.Title>Catch a thought</Sheet.Title>
						<Sheet.Description>Park it now, place it later.</Sheet.Description>
					</Sheet.Header>
					<div class="px-4">
						<p class="bg-muted text-muted-foreground rounded-md px-3 py-2 text-sm">
							Candles for Friday supper, before the shops close.
						</p>
					</div>
					<Sheet.Footer>
						<Sheet.Close>
							{#snippet child({ props })}
								<Button {...props}>Tucked away</Button>
							{/snippet}
						</Sheet.Close>
					</Sheet.Footer>
				</Sheet.Content>
			</Sheet.Root>
		</div>
	{/snippet}
</Story>

<Story name="Tomorrow's wake window" args={{ side: 'bottom' }}>
	{#snippet template(args)}
		<div class="flex justify-center py-12">
			<Sheet.Root bind:open={wakeOpen}>
				<Sheet.Trigger>
					{#snippet child({ props })}
						<Button variant="outline" {...props}>Choose the wake window</Button>
					{/snippet}
				</Sheet.Trigger>
				<Sheet.Content side={args.side} showCloseButton={args.showCloseButton} class={args.class}>
					<Sheet.Header>
						<Sheet.Title>Tomorrow's wake window</Sheet.Title>
						<Sheet.Description>Sleeping toward {tomorrowLabel}.</Sheet.Description>
					</Sheet.Header>
					<div class="flex flex-wrap gap-2 px-4">
						{#each wakeWindows as wakeWindow (wakeWindow)}
							<Button
								size="sm"
								variant={wakeChoice === wakeWindow ? 'default' : 'outline'}
								onclick={() => (wakeChoice = wakeWindow)}
							>
								{wakeWindow}
							</Button>
						{/each}
					</div>
					<Sheet.Footer>
						<Sheet.Close>
							{#snippet child({ props })}
								<Button {...props}>Set the window</Button>
							{/snippet}
						</Sheet.Close>
					</Sheet.Footer>
				</Sheet.Content>
			</Sheet.Root>
		</div>
	{/snippet}
</Story>

<Story name="Without the corner close" args={{ showCloseButton: false }}>
	{#snippet template(args)}
		<div class="flex justify-center py-12">
			<Sheet.Root bind:open={quietOpen}>
				<Sheet.Trigger>
					{#snippet child({ props })}
						<Button variant="outline" {...props}>Open the quiet sheet</Button>
					{/snippet}
				</Sheet.Trigger>
				<Sheet.Content side={args.side} showCloseButton={args.showCloseButton} class={args.class}>
					<Sheet.Header>
						<Sheet.Title>A quiet sheet</Sheet.Title>
						<Sheet.Description>No corner button; leave through the footer.</Sheet.Description>
					</Sheet.Header>
					<div class="px-4">
						<p class="text-muted-foreground text-sm">
							Everything here can wait until morning. Sleep well.
						</p>
					</div>
					<Sheet.Footer>
						<Sheet.Close>
							{#snippet child({ props })}
								<Button {...props}>All done</Button>
							{/snippet}
						</Sheet.Close>
					</Sheet.Footer>
				</Sheet.Content>
			</Sheet.Root>
		</div>
	{/snippet}
</Story>
