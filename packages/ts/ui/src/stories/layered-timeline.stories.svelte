<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import LayeredTimeline, { type LayeredNode } from '$lib/components/layered-timeline.svelte';

	const hm = (h: number, m = 0) => h * 60 + m;

	// L1 the declared workday, L2 the split inside it, L3 the steps inside that.
	const day: LayeredNode[] = [
		{
			uid: 'commit-workday',
			title: 'Workday',
			startMin: hm(9),
			endMin: hm(17),
			kind: 'work',
			energy: 'medium',
			natures: ['obligation'],
			meta: '8h'
		},
		{
			uid: 'alloc-atlas',
			parentUid: 'commit-workday',
			title: 'Atlas',
			startMin: hm(9, 30),
			endMin: hm(13),
			kind: 'work',
			energy: 'high',
			category: 'create',
			natures: ['obligation'],
			meta: '3h 30m'
		},
		{
			uid: 'step-schema',
			parentUid: 'alloc-atlas',
			title: 'Draft the schema',
			startMin: hm(9, 30),
			endMin: hm(11),
			kind: 'work',
			energy: 'high',
			category: 'create',
			natures: ['obligation']
		},
		{
			uid: 'step-migration',
			parentUid: 'alloc-atlas',
			title: 'Migration plan',
			startMin: hm(11),
			endMin: hm(12, 30),
			kind: 'work',
			energy: 'medium',
			category: 'create',
			natures: ['obligation'],
			blockedBy: 'Draft the schema'
		},
		{
			uid: 'alloc-marketing',
			parentUid: 'commit-workday',
			title: 'Marketing hours',
			startMin: hm(14),
			endMin: hm(16),
			kind: 'work',
			energy: 'medium',
			natures: ['obligation'],
			meta: '2h'
		},
		{
			uid: 'standup',
			title: 'Standup',
			startMin: hm(10),
			endMin: hm(10, 15),
			kind: 'connection',
			energy: 'low',
			natures: ['obligation']
		},
		{
			uid: 'lunch',
			title: 'Lunch',
			startMin: hm(12, 45),
			endMin: hm(13, 30),
			kind: 'break',
			energy: 'low'
		},
		{
			uid: 'guitar',
			title: 'Guitar',
			startMin: hm(19),
			endMin: hm(19, 45),
			kind: 'personal',
			energy: 'medium',
			category: 'practice',
			natures: ['personal', 'leisure']
		},
		{
			uid: 'film',
			title: 'Film with Sam',
			startMin: hm(20, 30),
			endMin: hm(22, 30),
			kind: 'connection',
			energy: 'low',
			natures: ['social', 'leisure']
		}
	];

	const { Story } = defineMeta({
		title: 'Components/LayeredTimeline',
		component: LayeredTimeline,
		tags: ['autodocs'],
		argTypes: {
			nodes: { control: 'object' },
			frame: { control: 'object' },
			frameLabel: { control: 'text' },
			hour12: { control: 'boolean' },
			layers: { control: { type: 'number', min: 1, max: 4 } },
			stepMin: { control: 'number' }
		},
		args: {
			nodes: day,
			frame: { startMin: hm(7), endMin: hm(23) },
			frameLabel: 'The day'
		}
	});

	let lastAction = $state('nothing yet');
</script>

<!-- Desktop: several layers at once. -->
<Story name="Layers" args={{ layers: 3 }} />

<!-- Phone: one layer at a time. Everything else is one tap away on the trail. -->
<Story name="One layer (phone)" args={{ layers: 1 }} />

<!-- Opened into a container: the trail says where you are. -->
<Story name="Opened into a project" args={{ layers: 3, open: 'alloc-atlas' }} />

<Story name="Twelve hour clock" args={{ hour12: true, layers: 2 }} />

<Story name="Nothing here yet" args={{ nodes: [] }} />

<Story name="Interactive">
	{#snippet template(args)}
		<div class="space-y-3">
			<p class="text-muted-foreground bg-muted rounded-lg px-3 py-2 text-xs">
				Last action: {lastAction}
			</p>
			<LayeredTimeline
				{...args}
				onSelect={(n) => (lastAction = `Selected "${n.title}"`)}
				onMove={(n, startMin) => (lastAction = `Move "${n.title}" to minute ${startMin}`)}
			/>
		</div>
	{/snippet}
</Story>
