<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import SegmentedControl, { type SegmentedItem } from '$lib/components/segmented-control.svelte';
	import { Moon, Sun, Sunset } from '@lucide/svelte';

	const PACE_ITEMS: SegmentedItem[] = [
		{ value: 'gentle', label: 'Gentle' },
		{ value: 'steady', label: 'Steady' },
		{ value: 'full', label: 'Full on' }
	];

	const DAYPART_ITEMS: SegmentedItem[] = [
		{ value: 'morning', label: 'Morning', icon: Sun },
		{ value: 'afternoon', label: 'Afternoon', icon: Sunset },
		{ value: 'evening', label: 'Evening', icon: Moon }
	];

	const ICON_ONLY_ITEMS: SegmentedItem[] = [
		{ value: 'morning', icon: Sun, ariaLabel: 'Morning' },
		{ value: 'afternoon', icon: Sunset, ariaLabel: 'Afternoon' },
		{ value: 'evening', icon: Moon, ariaLabel: 'Evening' }
	];

	const { Story } = defineMeta({
		title: 'Components/SegmentedControl',
		component: SegmentedControl,
		tags: ['autodocs'],
		argTypes: {
			value: {
				control: false,
				description: "Selected item value; '' when nothing is chosen (bindable)"
			},
			onValueChange: {
				control: false,
				description: "Called with the chosen value, or '' on deselect"
			},
			items: {
				control: 'object',
				description:
					'Plain list of { value, label?, icon?, ariaLabel? }; icon is a Component, shown in the icon stories'
			},
			size: { control: 'inline-radio', options: ['sm', 'default'] },
			disabled: { control: 'boolean' },
			class: { control: 'text' },
			'aria-label': { control: 'text' }
		},
		args: {
			items: PACE_ITEMS,
			'aria-label': 'Pace for today',
			class: 'max-w-md'
		}
	});
</script>

<script lang="ts">
	let pace = $state('steady');
	let paceLast = $state('nothing yet');
	let daypart = $state('morning');
</script>

<Story name="Default">
	{#snippet template(args)}
		<div class="space-y-2">
			<SegmentedControl {...args} bind:value={pace} onValueChange={(v) => (paceLast = `'${v}'`)} />
			<p class="text-muted-foreground text-xs">Last onValueChange: {paceLast}</p>
		</div>
	{/snippet}
</Story>

<Story name="With icons">
	{#snippet template(args)}
		<SegmentedControl
			{...args}
			items={DAYPART_ITEMS}
			bind:value={daypart}
			aria-label="When it fits best"
		/>
	{/snippet}
</Story>

<Story name="Icon only">
	{#snippet template(args)}
		<SegmentedControl
			{...args}
			items={ICON_ONLY_ITEMS}
			value="evening"
			aria-label="When it fits best"
		/>
	{/snippet}
</Story>

<Story name="Small" args={{ size: 'sm', value: 'gentle' }} />

<Story name="Nothing chosen" args={{ value: '' }} />

<Story name="Disabled" args={{ disabled: true, value: 'steady' }} />
