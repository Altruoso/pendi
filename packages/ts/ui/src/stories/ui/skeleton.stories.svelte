<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { Skeleton, SkeletonBlock, SkeletonRow } from '$lib/components/ui/skeleton/index.js';

	const { Story } = defineMeta({
		title: 'Primitives/Skeleton',
		component: Skeleton,
		tags: ['autodocs'],
		argTypes: {
			class: {
				control: 'text',
				description: 'Sizing/shape classes; the surface and pulse are fixed'
			},
			ref: { control: false, description: 'Bindable element reference' }
		},
		args: { class: 'h-4 w-40' }
	});
</script>

<Story name="Playground" />

<Story name="List rows settling in">
	{#snippet template()}
		<div class="max-w-sm space-y-1">
			<SkeletonRow />
			<SkeletonRow />
			<SkeletonRow />
		</div>
	{/snippet}
</Story>

<Story name="Bordered rows">
	{#snippet template()}
		<div class="max-w-sm space-y-2">
			<SkeletonRow class="border" />
			<SkeletonRow class="border" avatar={false} />
		</div>
	{/snippet}
</Story>

<Story name="Blocks">
	{#snippet template()}
		<div class="max-w-sm space-y-3">
			<Skeleton class="h-4 w-24" />
			<SkeletonBlock />
			<SkeletonBlock class="h-14" />
		</div>
	{/snippet}
</Story>
