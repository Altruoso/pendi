<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import ListRow from '$lib/components/list-row.svelte';

	const { Story } = defineMeta({
		title: 'Components/ListRow',
		component: ListRow,
		tags: ['autodocs'],
		argTypes: {
			title: { control: 'text' },
			subtitle: { control: 'text' },
			href: { control: 'text', description: 'Renders the row as an anchor' },
			onclick: { control: false, description: 'Renders the row as a button' },
			leading: { control: false, description: 'Leading icon/avatar snippet' },
			trailing: { control: false, description: 'Trailing actions snippet' },
			class: { control: 'text' }
		},
		args: {
			title: 'My availability',
			subtitle: "When I'm open, and who can see my free time."
		}
	});
</script>

<script lang="ts">
	import { Clock, ChevronRight, Trash2 } from '@lucide/svelte';
	import { Button } from '$lib/components/ui/button/index.js';
</script>

<Story name="Static" />

<Story name="As link">
	{#snippet template(args)}
		<div class="max-w-sm">
			<ListRow {...args} href="#availability">
				{#snippet leading()}
					<Clock class="size-5 text-primary" />
				{/snippet}
				{#snippet trailing()}
					<ChevronRight class="size-4 text-muted-foreground" />
				{/snippet}
			</ListRow>
		</div>
	{/snippet}
</Story>

<Story name="As button">
	{#snippet template()}
		<div class="max-w-sm">
			<ListRow
				title="Evening wind-down"
				subtitle="A slow tea and a chapter before bed."
				onclick={() => {}}
			>
				{#snippet leading()}
					<Clock class="size-5 text-primary" />
				{/snippet}
			</ListRow>
		</div>
	{/snippet}
</Story>

<Story name="With trailing actions">
	{#snippet template()}
		<div class="max-w-sm">
			<ListRow title="partyblob.webp" subtitle="Custom emoji">
				{#snippet trailing()}
					<Button variant="ghost" size="icon" aria-label="Delete">
						<Trash2 class="size-4" />
					</Button>
				{/snippet}
			</ListRow>
		</div>
	{/snippet}
</Story>
