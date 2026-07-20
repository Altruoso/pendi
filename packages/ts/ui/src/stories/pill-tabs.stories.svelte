<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import PillTabs, { type PillTabItem } from '$lib/components/pill-tabs.svelte';
	import { CalendarDays, Sprout, Users } from '@lucide/svelte';

	const FILTER_ITEMS: PillTabItem[] = [
		{ id: 'all', label: 'All' },
		{ id: 'rhythms', label: 'Rhythms' },
		{ id: 'pursuits', label: 'Pursuits' },
		{ id: 'commitments', label: 'Commitments' }
	];

	const NAV_ITEMS: PillTabItem[] = [
		{ id: 'today', label: 'Today', icon: CalendarDays },
		{ id: 'life', label: 'Life', icon: Sprout },
		{ id: 'social', label: 'Social', icon: Users, badge: 3 }
	];

	const BUSY_NAV_ITEMS: PillTabItem[] = [
		{ id: 'today', label: 'Today', icon: CalendarDays },
		{ id: 'life', label: 'Life', icon: Sprout },
		{ id: 'social', label: 'Social', icon: Users, badge: 12 }
	];

	const LINK_ITEMS: PillTabItem[] = [
		{ id: 'overview', label: 'Overview', href: '#overview' },
		{ id: 'week', label: 'This week', href: '#week' },
		{ id: 'month', label: 'This month', href: '#month' }
	];

	const { Story } = defineMeta({
		title: 'Components/PillTabs',
		component: PillTabs,
		tags: ['autodocs'],
		argTypes: {
			items: {
				control: 'object',
				description:
					'Plain list of { id, label, icon?, badge?, href? }; icon is a Component, shown in the icon stories'
			},
			activeId: { control: 'text' },
			onselect: {
				control: false,
				description: 'Called with the tapped item id; the caller owns selection state'
			},
			size: { control: 'inline-radio', options: ['sm', 'md'] },
			labelMode: {
				control: 'inline-radio',
				options: ['always', 'active'],
				description: "'always' keeps every label visible; 'active' shows only the selected one"
			},
			class: { control: 'text' }
		},
		args: {
			items: FILTER_ITEMS,
			activeId: 'all'
		}
	});
</script>

<script lang="ts">
	let filterActive = $state('all');
	let navActive = $state('today');
	let busyActive = $state('today');
	let quietActive = $state('life');
	let smallActive = $state('rhythms');
	let linkActive = $state('overview');
</script>

<Story name="Default">
	{#snippet template(args)}
		<PillTabs {...args} activeId={filterActive} onselect={(id) => (filterActive = id)} />
	{/snippet}
</Story>

<Story name="With icons and badge">
	{#snippet template(args)}
		<PillTabs
			{...args}
			items={NAV_ITEMS}
			activeId={navActive}
			onselect={(id) => (navActive = id)}
		/>
	{/snippet}
</Story>

<Story name="Badge overflow">
	{#snippet template(args)}
		<PillTabs
			{...args}
			items={BUSY_NAV_ITEMS}
			activeId={busyActive}
			onselect={(id) => (busyActive = id)}
		/>
	{/snippet}
</Story>

<Story name="Active label only" args={{ labelMode: 'active' }}>
	{#snippet template(args)}
		<PillTabs
			{...args}
			items={NAV_ITEMS}
			activeId={quietActive}
			onselect={(id) => (quietActive = id)}
		/>
	{/snippet}
</Story>

<Story name="Small" args={{ size: 'sm' }}>
	{#snippet template(args)}
		<PillTabs {...args} activeId={smallActive} onselect={(id) => (smallActive = id)} />
	{/snippet}
</Story>

<Story name="As links">
	{#snippet template(args)}
		<PillTabs
			{...args}
			items={LINK_ITEMS}
			activeId={linkActive}
			onselect={(id) => (linkActive = id)}
		/>
	{/snippet}
</Story>

<Story name="No active tab" args={{ activeId: 'archive' }} />
