<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import EmptyState from '$lib/components/empty-state.svelte';
	import { Users } from '@lucide/svelte';

	const { Story } = defineMeta({
		title: 'Components/EmptyState',
		component: EmptyState,
		tags: ['autodocs'],
		argTypes: {
			icon: { control: false, description: 'Lucide icon shown above the line' },
			title: { control: 'text' },
			description: { control: 'text' },
			class: { control: 'text' },
			children: { control: false, description: 'Single CTA snippet' }
		},
		args: {
			title: 'No conversations yet',
			description: "Invite a friend or start a circle, then find time you're all actually free."
		}
	});
</script>

<script lang="ts">
	import { UserPlus } from '@lucide/svelte';
	import { Button } from '$lib/components/ui/button/index.js';
</script>

<Story name="Line only" args={{ description: undefined }} />

<Story name="With description" />

<Story name="With icon and CTA">
	{#snippet template(args)}
		<div class="max-w-sm">
			<EmptyState {...args} icon={Users}>
				<Button size="sm" class="gap-1.5">
					<UserPlus class="size-4" /> Invite a friend
				</Button>
			</EmptyState>
		</div>
	{/snippet}
</Story>
