<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import type { ArgTypes } from 'storybook/internal/types';
	import type { ComponentProps } from 'svelte';
	import * as Tabs from '$lib/components/ui/tabs/index.js';
	import { cn } from '$lib/utils.js';

	/** What these stories actually drive, taken FROM the components rather than
	 *  restated: `class` off Root and `variant` off List. Storybook cannot infer
	 *  it — `defineMeta` knows only `component: Tabs.Root`, and `variant` lives on
	 *  List — so the snippet has to say. It used to say `Record<string, unknown>`,
	 *  which types every `args.x` as `unknown` and fails on the way into a real
	 *  prop; deriving keeps it honest if either component's props change. */
	type TabsStoryArgs = Pick<ComponentProps<typeof Tabs.Root>, 'class'> &
		Pick<ComponentProps<typeof Tabs.List>, 'variant'>;

	// Locally declared across the group: Root { ref, value, class },
	// List { ref, variant, class }, Trigger { ref, class }, Content { ref, class }.
	const argTypes: ArgTypes = {
		value: {
			control: false,
			description: 'Bindable active tab value (bound to a rune in these stories)'
		},
		variant: {
			control: 'inline-radio',
			options: ['default', 'line'],
			description: 'Tabs.List visual variant, wired to the list in the first story'
		},
		ref: {
			control: false,
			description: 'Bindable reference to the underlying element (each part exposes its own)'
		},
		class: {
			control: 'text',
			description: 'Extra classes merged onto the root (each part accepts its own class)'
		}
	};

	const { Story } = defineMeta({
		title: 'Primitives/Tabs',
		component: Tabs.Root,
		tags: ['autodocs'],
		argTypes
	});
</script>

<script lang="ts">
	// Bound so switching tabs in the canvas is live.
	let lifeTab = $state('pendi');
	let lineTab = $state('today');
	let daypartTab = $state('morning');
</script>

<Story name="Life tabs">
	{#snippet template(args: TabsStoryArgs)}
		<Tabs.Root bind:value={lifeTab} class={cn('max-w-md', args.class)}>
			<Tabs.List variant={args.variant ?? 'default'}>
				<Tabs.Trigger value="pendi">Pendi</Tabs.Trigger>
				<Tabs.Trigger value="you">You</Tabs.Trigger>
				<Tabs.Trigger value="reflect">Reflect</Tabs.Trigger>
			</Tabs.List>
			<Tabs.Content value="pendi">
				<p class="text-muted-foreground">
					Chat with Pendi about how the day should feel, and shape the plan together.
				</p>
			</Tabs.Content>
			<Tabs.Content value="you">
				<p class="text-muted-foreground">
					Your world: commitments, amenities, and the rhythms that carry your week.
				</p>
			</Tabs.Content>
			<Tabs.Content value="reflect">
				<p class="text-muted-foreground">
					A calm look back at the week, one gentle note at a time.
				</p>
			</Tabs.Content>
		</Tabs.Root>
	{/snippet}
</Story>

<Story name="Line variant" parameters={{ controls: { disable: true } }}>
	{#snippet template()}
		<Tabs.Root bind:value={lineTab} class="max-w-md">
			<Tabs.List variant="line">
				<Tabs.Trigger value="today">Today</Tabs.Trigger>
				<Tabs.Trigger value="week">This week</Tabs.Trigger>
				<Tabs.Trigger value="month">This month</Tabs.Trigger>
			</Tabs.List>
			<Tabs.Content value="today">
				<p class="text-muted-foreground">Three focus blocks, a walk at noon, dinner with Sam.</p>
			</Tabs.Content>
			<Tabs.Content value="week">
				<p class="text-muted-foreground">A steady week: mornings for deep work, evenings free.</p>
			</Tabs.Content>
			<Tabs.Content value="month">
				<p class="text-muted-foreground">July leans outdoors: two hikes and a slow weekend away.</p>
			</Tabs.Content>
		</Tabs.Root>
	{/snippet}
</Story>

<Story name="With a disabled trigger">
	{#snippet template()}
		<Tabs.Root bind:value={daypartTab} class="max-w-md">
			<Tabs.List>
				<Tabs.Trigger value="morning">Morning</Tabs.Trigger>
				<Tabs.Trigger value="afternoon">Afternoon</Tabs.Trigger>
				<Tabs.Trigger value="evening">Evening</Tabs.Trigger>
				<Tabs.Trigger value="night" disabled>Night</Tabs.Trigger>
			</Tabs.List>
			<Tabs.Content value="morning">
				<p class="text-muted-foreground">Sunrise walk, then one deep block before lunch.</p>
			</Tabs.Content>
			<Tabs.Content value="afternoon">
				<p class="text-muted-foreground">Lighter tasks while energy dips, coffee with Ana.</p>
			</Tabs.Content>
			<Tabs.Content value="evening">
				<p class="text-muted-foreground">Kitchen wind-down and a chapter before bed.</p>
			</Tabs.Content>
			<Tabs.Content value="night">
				<p class="text-muted-foreground">Night planning is off while sleep is protected.</p>
			</Tabs.Content>
		</Tabs.Root>
	{/snippet}
</Story>
