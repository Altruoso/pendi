<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import type { ArgTypes } from 'storybook/internal/types';
	import type { ComponentProps } from 'svelte';
	import * as ToggleGroup from '$lib/components/ui/toggle-group/index.js';

	/** What these stories actually drive, taken FROM the components rather than
	 *  restated: `class` off Root, `variant` and `size` off Item. Storybook cannot
	 *  infer it — `defineMeta` knows only `component: ToggleGroup.Root` — so the
	 *  snippet has to say. It used to say `Record<string, unknown>`, which types
	 *  every `args.x` as `unknown` and fails on the way into a real prop. */
	type ToggleGroupStoryArgs = Pick<ComponentProps<typeof ToggleGroup.Root>, 'class'> &
		Pick<ComponentProps<typeof ToggleGroup.Item>, 'variant' | 'size'>;

	// Locally declared across the group: Root { ref, value, class, children },
	// Item { ref, class, variant, size, children }.
	const argTypes: ArgTypes = {
		value: {
			control: false,
			description:
				'Bindable selection: a string for type="single", a string[] for type="multiple" (bound to runes in these stories)'
		},
		type: {
			control: false,
			description: 'Selection mode from bits-ui: "single" and "multiple" are both shown below'
		},
		variant: {
			control: 'inline-radio',
			options: ['default', 'outline'],
			description: 'ToggleGroup.Item visual variant, wired to the items in the first story'
		},
		size: {
			control: 'inline-radio',
			options: ['sm', 'default', 'lg'],
			description: 'ToggleGroup.Item size, wired to the items in the first story'
		},
		ref: {
			control: false,
			description: 'Bindable reference to the underlying element (Root and Item each expose one)'
		},
		class: {
			control: 'text',
			description: 'Extra classes merged onto the root (Item accepts its own class)'
		},
		children: { control: false, description: 'ToggleGroup.Item children snippet' }
	};

	const { Story } = defineMeta({
		title: 'Primitives/ToggleGroup',
		component: ToggleGroup.Root,
		tags: ['autodocs'],
		argTypes
	});
</script>

<script lang="ts">
	// Bound selections so the canvas stays live.
	let energyNow = $state('steady');
	let walkDays = $state<string[]>(['mon', 'wed', 'fri']);
	let planDensity = $state('balanced');

	const weekdays = [
		{ value: 'mon', label: 'Mon' },
		{ value: 'tue', label: 'Tue' },
		{ value: 'wed', label: 'Wed' },
		{ value: 'thu', label: 'Thu' },
		{ value: 'fri', label: 'Fri' },
		{ value: 'sat', label: 'Sat' },
		{ value: 'sun', label: 'Sun' }
	];
</script>

<Story name="Single: energy check-in">
	{#snippet template(args: ToggleGroupStoryArgs)}
		<div class="flex flex-col gap-2">
			<ToggleGroup.Root type="single" bind:value={energyNow} class={args.class}>
				<ToggleGroup.Item value="gentle" variant={args.variant} size={args.size}>
					Gentle
				</ToggleGroup.Item>
				<ToggleGroup.Item value="steady" variant={args.variant} size={args.size}>
					Steady
				</ToggleGroup.Item>
				<ToggleGroup.Item value="charged" variant={args.variant} size={args.size}>
					Charged
				</ToggleGroup.Item>
			</ToggleGroup.Root>
			<p class="text-muted-foreground text-sm">
				{energyNow ? `Today feels ${energyNow}.` : 'Pick how today feels.'}
			</p>
		</div>
	{/snippet}
</Story>

<Story name="Multiple: walk days">
	{#snippet template()}
		<div class="flex flex-col gap-2">
			<ToggleGroup.Root type="multiple" bind:value={walkDays}>
				{#each weekdays as day (day.value)}
					<ToggleGroup.Item value={day.value} size="sm">{day.label}</ToggleGroup.Item>
				{/each}
			</ToggleGroup.Root>
			<p class="text-muted-foreground text-sm">
				A walk on {walkDays.length}
				{walkDays.length === 1 ? 'day' : 'days'} this week.
			</p>
		</div>
	{/snippet}
</Story>

<Story name="Outline variant" parameters={{ controls: { disable: true } }}>
	{#snippet template()}
		<ToggleGroup.Root type="single" bind:value={planDensity}>
			<ToggleGroup.Item value="light" variant="outline">Light</ToggleGroup.Item>
			<ToggleGroup.Item value="balanced" variant="outline">Balanced</ToggleGroup.Item>
			<ToggleGroup.Item value="full" variant="outline">Full</ToggleGroup.Item>
		</ToggleGroup.Root>
	{/snippet}
</Story>

<Story name="Sizes" parameters={{ controls: { disable: true } }}>
	{#snippet template()}
		<div class="flex flex-col items-start gap-4">
			<ToggleGroup.Root type="single" value="walk">
				<ToggleGroup.Item value="walk" size="sm">Walk</ToggleGroup.Item>
				<ToggleGroup.Item value="stretch" size="sm">Stretch</ToggleGroup.Item>
				<ToggleGroup.Item value="rest" size="sm">Rest</ToggleGroup.Item>
			</ToggleGroup.Root>
			<ToggleGroup.Root type="single" value="walk">
				<ToggleGroup.Item value="walk">Walk</ToggleGroup.Item>
				<ToggleGroup.Item value="stretch">Stretch</ToggleGroup.Item>
				<ToggleGroup.Item value="rest">Rest</ToggleGroup.Item>
			</ToggleGroup.Root>
			<ToggleGroup.Root type="single" value="walk">
				<ToggleGroup.Item value="walk" size="lg">Walk</ToggleGroup.Item>
				<ToggleGroup.Item value="stretch" size="lg">Stretch</ToggleGroup.Item>
				<ToggleGroup.Item value="rest" size="lg">Rest</ToggleGroup.Item>
			</ToggleGroup.Root>
		</div>
	{/snippet}
</Story>

<Story name="Disabled" parameters={{ controls: { disable: true } }}>
	{#snippet template()}
		<div class="flex flex-col items-start gap-4">
			<ToggleGroup.Root type="single" value="morning" disabled>
				<ToggleGroup.Item value="morning">Morning</ToggleGroup.Item>
				<ToggleGroup.Item value="afternoon">Afternoon</ToggleGroup.Item>
				<ToggleGroup.Item value="evening">Evening</ToggleGroup.Item>
			</ToggleGroup.Root>
			<ToggleGroup.Root type="single" value="morning">
				<ToggleGroup.Item value="morning">Morning</ToggleGroup.Item>
				<ToggleGroup.Item value="afternoon">Afternoon</ToggleGroup.Item>
				<ToggleGroup.Item value="evening" disabled>Evening (booked)</ToggleGroup.Item>
			</ToggleGroup.Root>
		</div>
	{/snippet}
</Story>
