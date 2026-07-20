<script module lang="ts">
	import { defineMeta, type Args } from '@storybook/addon-svelte-csf';
	import * as Select from '$lib/components/ui/select/index.js';
	import type { Component } from 'svelte';

	// Select is a multi-part group, so the meta component is widened to the
	// union of props declared locally across the wrappers: Root owns
	// type/value/open, Trigger owns size, Content owns
	// sideOffset/preventScroll/portalProps, Item owns value/label/children.
	type StoryArgs = {
		type?: 'single' | 'multiple';
		value?: string | string[];
		open?: boolean;
		size?: 'default' | 'sm';
		sideOffset?: number;
		preventScroll?: boolean;
		portalProps?: Record<string, unknown>;
		label?: string;
		class?: string;
		ref?: HTMLElement | null;
		children?: unknown;
	};

	const { Story } = defineMeta({
		title: 'Primitives/Select',
		component: Select.Root as unknown as Component<StoryArgs>,
		tags: ['autodocs'],
		argTypes: {
			type: {
				control: false,
				description:
					"Root selection mode, 'single' or 'multiple'; fixed per story because the bound value shape differs (string vs string array)"
			},
			value: {
				control: false,
				description:
					'Bindable selection on Root: a string for single, a string array for multiple. On Item, the value that option contributes.'
			},
			open: {
				control: false,
				description:
					'Bindable open state on Root; the A supper mood story binds it and reads it back below the trigger'
			},
			size: {
				control: 'inline-radio',
				options: ['default', 'sm'],
				description: 'Trigger height'
			},
			sideOffset: {
				control: 'number',
				description: 'Distance in px between the trigger and the Content panel'
			},
			preventScroll: {
				control: 'boolean',
				description: 'Content locks page scroll while the panel is open'
			},
			portalProps: {
				control: false,
				description: 'Forwarded to the Portal that hosts Content'
			},
			label: {
				control: false,
				description: 'On Item, the display text used when the item has no custom children'
			},
			class: {
				control: 'text',
				description: 'Extra classes, wired to Content here; every part accepts class'
			},
			ref: {
				control: false,
				description: 'Bindable element reference, available on every part'
			},
			children: {
				control: false,
				description:
					'On Item, an optional snippet receiving selected and highlighted for custom option content; see the Set the scene story'
			}
		},
		args: { size: 'default', sideOffset: 4, preventScroll: true }
	});
</script>

<script lang="ts">
	import { Time } from '@internationalized/date';
	import { cn } from '$lib/utils.js';

	type Option = { value: string; label: string; disabled?: boolean };

	const supperGroups: { heading: string; options: Option[] }[] = [
		{
			heading: 'Cozy at home',
			options: [
				{ value: 'soup', label: 'A big pot of soup' },
				{ value: 'bake', label: 'A tray bake, no fuss' },
				{ value: 'leftovers', label: 'Leftovers, made lovely' }
			]
		},
		{
			heading: 'Out in the air',
			options: [
				{ value: 'picnic', label: 'A porch picnic' },
				{ value: 'grill', label: 'Grill in the garden (rained out)', disabled: true }
			]
		}
	];
	let supper = $state('');
	let supperOpen = $state(false);
	const supperLabel = $derived(
		supperGroups.flatMap((group) => group.options).find((option) => option.value === supper)
			?.label ?? 'Choose a supper mood'
	);

	function fmtTime(t: Time) {
		const hour = t.hour % 12 === 0 ? 12 : t.hour % 12;
		return `${hour}:${String(t.minute).padStart(2, '0')} ${t.hour < 12 ? 'am' : 'pm'}`;
	}

	const afternoonSlots = Array.from({ length: 20 }, (_, i) => {
		const slot = new Time(12, 0).add({ minutes: 30 * i });
		return { value: slot.toString(), label: fmtTime(slot) };
	});
	let focusSlot = $state('');
	const focusSlotLabel = $derived(
		afternoonSlots.find((slot) => slot.value === focusSlot)?.label ?? 'Pick a half hour'
	);

	const rituals: Option[] = [
		{ value: 'phone-away', label: 'Phone in another room' },
		{ value: 'tea', label: 'A fresh pot of tea' },
		{ value: 'playlist', label: 'The deep work playlist' },
		{ value: 'window', label: 'A cracked window' },
		{ value: 'timer', label: 'A gentle fifty minute timer' }
	];
	let chosenRituals = $state<string[]>(['tea']);
	const ritualsLabel = $derived(
		chosenRituals.length === 0
			? 'Set the scene'
			: chosenRituals.length === 1
				? (rituals.find((ritual) => ritual.value === chosenRituals[0])?.label ?? 'One ritual ready')
				: `${chosenRituals.length} rituals ready`
	);
</script>

{#snippet template(args: Args<typeof Story>)}
	<div class="flex flex-col items-center gap-2 py-6">
		<span class="text-foreground text-sm font-medium">Tonight's supper</span>
		<Select.Root type="single" bind:value={supper}>
			<Select.Trigger size={args.size} class="w-64">{supperLabel}</Select.Trigger>
			<Select.Content
				sideOffset={args.sideOffset}
				preventScroll={args.preventScroll}
				class={args.class}
			>
				<Select.Label>How should tonight taste?</Select.Label>
				{#each supperGroups as group, groupIndex (group.heading)}
					{#if groupIndex > 0}
						<Select.Separator />
					{/if}
					<Select.Group>
						<Select.GroupHeading>{group.heading}</Select.GroupHeading>
						{#each group.options as option (option.value)}
							<Select.Item value={option.value} label={option.label} disabled={option.disabled} />
						{/each}
					</Select.Group>
				{/each}
			</Select.Content>
		</Select.Root>
	</div>
{/snippet}

<Story name="A supper mood">
	{#snippet template(args)}
		<div class="flex flex-col items-center gap-2 py-6">
			<span class="text-foreground text-sm font-medium">Tonight's supper</span>
			<Select.Root type="single" bind:value={supper} bind:open={supperOpen}>
				<Select.Trigger size={args.size} class="w-64">{supperLabel}</Select.Trigger>
				<Select.Content
					sideOffset={args.sideOffset}
					preventScroll={args.preventScroll}
					class={args.class}
				>
					<Select.Label>How should tonight taste?</Select.Label>
					{#each supperGroups as group, groupIndex (group.heading)}
						{#if groupIndex > 0}
							<Select.Separator />
						{/if}
						<Select.Group>
							<Select.GroupHeading>{group.heading}</Select.GroupHeading>
							{#each group.options as option (option.value)}
								<Select.Item value={option.value} label={option.label} disabled={option.disabled} />
							{/each}
						</Select.Group>
					{/each}
				</Select.Content>
			</Select.Root>
			<p class="text-muted-foreground text-sm">
				{supperOpen ? 'The supper list is open.' : 'The supper list is tucked away.'}
			</p>
		</div>
	{/snippet}
</Story>

<Story name="Compact trigger" args={{ size: 'sm' }} {template} />

<Story name="Half hours of the afternoon">
	{#snippet template(args)}
		<div class="flex flex-col items-center gap-2 py-6">
			<span class="text-foreground text-sm font-medium">When should deep work land?</span>
			<Select.Root type="single" bind:value={focusSlot}>
				<Select.Trigger size={args.size} class="w-64">{focusSlotLabel}</Select.Trigger>
				<Select.Content
					sideOffset={args.sideOffset}
					preventScroll={args.preventScroll}
					class={cn('max-h-60', args.class)}
				>
					<Select.Group>
						<Select.GroupHeading>Afternoon half hours</Select.GroupHeading>
						{#each afternoonSlots as slot (slot.value)}
							<Select.Item value={slot.value} label={slot.label} />
						{/each}
					</Select.Group>
				</Select.Content>
			</Select.Root>
			<p class="text-muted-foreground text-sm">A long list scrolls inside the panel.</p>
		</div>
	{/snippet}
</Story>

<Story name="Set the scene">
	{#snippet template(args)}
		<div class="flex flex-col items-center gap-2 py-6">
			<span class="text-foreground text-sm font-medium">Focus rituals</span>
			<Select.Root type="multiple" bind:value={chosenRituals}>
				<Select.Trigger size={args.size} class="w-64">{ritualsLabel}</Select.Trigger>
				<Select.Content
					sideOffset={args.sideOffset}
					preventScroll={args.preventScroll}
					class={args.class}
				>
					<Select.Group>
						<Select.GroupHeading>Pick as many as help</Select.GroupHeading>
						{#each rituals as ritual (ritual.value)}
							<Select.Item value={ritual.value} label={ritual.label}>
								{#snippet children({ selected })}
									<span class={selected ? 'font-medium' : undefined}>{ritual.label}</span>
								{/snippet}
							</Select.Item>
						{/each}
					</Select.Group>
				</Select.Content>
			</Select.Root>
			<p class="text-muted-foreground text-sm">
				{chosenRituals.length === 0
					? 'Nothing picked yet.'
					: `Ready with ${chosenRituals.length} of ${rituals.length}.`}
			</p>
		</div>
	{/snippet}
</Story>
