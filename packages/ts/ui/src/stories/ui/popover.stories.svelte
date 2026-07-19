<script module lang="ts">
	import { defineMeta, type Args } from '@storybook/addon-svelte-csf';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import type { Component } from 'svelte';

	// Popover is a multi-part group, so the meta component is widened to the
	// union of props declared locally across the wrappers: Root owns open,
	// Content owns align/sideOffset/portalProps, and every part accepts
	// class/ref/children.
	type StoryArgs = {
		open?: boolean;
		align?: 'start' | 'center' | 'end';
		sideOffset?: number;
		class?: string;
		portalProps?: Record<string, unknown>;
		ref?: HTMLElement | null;
		children?: unknown;
	};

	const { Story } = defineMeta({
		title: 'Primitives/Popover',
		component: Popover.Root as unknown as Component<StoryArgs>,
		tags: ['autodocs'],
		argTypes: {
			open: {
				control: false,
				description: 'Bindable open state on Root; see the Bound open state story'
			},
			align: {
				control: 'inline-radio',
				options: ['start', 'center', 'end'],
				description: 'How Content lines up with the trigger'
			},
			sideOffset: {
				control: 'number',
				description: 'Distance in px between the trigger and Content'
			},
			class: {
				control: 'text',
				description: 'Extra classes, wired to Content here; every part accepts class'
			},
			portalProps: {
				control: false,
				description: 'Forwarded to the Portal that hosts Content'
			},
			ref: {
				control: false,
				description: 'Bindable element reference, available on every part'
			},
			children: {
				control: false,
				description: 'Snippet content of each part: the trigger label, the Content body, and so on'
			}
		},
		args: { align: 'center', sideOffset: 4 }
	});
</script>

<script lang="ts">
	import { Button } from '$lib/components/ui/button/index.js';
	import { Time } from '@internationalized/date';

	let lunchOpen = $state(false);
	let windowStart = $state(new Time(12, 30));
	let windowEnd = $state(new Time(13, 15));

	function fmtTime(t: Time) {
		const hour = t.hour % 12 === 0 ? 12 : t.hour % 12;
		return `${hour}:${String(t.minute).padStart(2, '0')} ${t.hour < 12 ? 'am' : 'pm'}`;
	}

	function nudge(minutes: number) {
		windowStart = windowStart.add({ minutes });
		windowEnd = windowEnd.add({ minutes });
	}
</script>

{#snippet template(args: Args<typeof Story>)}
	<div class="flex justify-center py-12">
		<Popover.Root>
			<Popover.Trigger>
				{#snippet child({ props })}
					<Button variant="outline" {...props}>Adjust the lunch window</Button>
				{/snippet}
			</Popover.Trigger>
			<Popover.Content align={args.align} sideOffset={args.sideOffset} class={args.class}>
				<Popover.Header>
					<Popover.Title>Lunch window</Popover.Title>
					<Popover.Description>A calm stretch to eat away from the desk.</Popover.Description>
				</Popover.Header>
				<div class="bg-muted flex items-center justify-between gap-2 rounded-md px-2 py-1.5">
					<Button size="sm" variant="ghost" onclick={() => nudge(-15)}>Earlier</Button>
					<span class="text-sm font-medium tabular-nums">
						{fmtTime(windowStart)} to {fmtTime(windowEnd)}
					</span>
					<Button size="sm" variant="ghost" onclick={() => nudge(15)}>Later</Button>
				</div>
				<div class="flex justify-end gap-2">
					<Popover.Close>
						{#snippet child({ props })}
							<Button size="sm" variant="ghost" {...props}>Not now</Button>
						{/snippet}
					</Popover.Close>
					<Popover.Close>
						{#snippet child({ props })}
							<Button size="sm" {...props}>Looks good</Button>
						{/snippet}
					</Popover.Close>
				</div>
			</Popover.Content>
		</Popover.Root>
	</div>
{/snippet}

<Story name="Meal window" {template} />

<Story name="Aligned to the start" args={{ align: 'start' }} {template} />

<Story name="Aligned to the end" args={{ align: 'end' }} {template} />

<Story name="Roomier offset" args={{ sideOffset: 12 }} {template} />

<Story name="Bound open state">
	{#snippet template(args)}
		<div class="flex flex-col items-center gap-3 py-12">
			<Popover.Root bind:open={lunchOpen}>
				<Popover.Trigger>
					{#snippet child({ props })}
						<Button variant="outline" {...props}>Lunch window</Button>
					{/snippet}
				</Popover.Trigger>
				<Popover.Content align={args.align} sideOffset={args.sideOffset} class={args.class}>
					<Popover.Header>
						<Popover.Title>Bound to the page</Popover.Title>
						<Popover.Description>
							The open state is bound, so the caption below always knows.
						</Popover.Description>
					</Popover.Header>
				</Popover.Content>
			</Popover.Root>
			<p class="text-muted-foreground text-sm">
				{lunchOpen ? 'The lunch window is open for edits.' : 'The lunch window is tucked away.'}
			</p>
			<Button size="sm" variant="ghost" onclick={() => (lunchOpen = true)}>Open from outside</Button
			>
		</div>
	{/snippet}
</Story>
