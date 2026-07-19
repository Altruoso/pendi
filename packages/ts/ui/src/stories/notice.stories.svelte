<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import Notice, { type NoticeVariant } from '$lib/components/notice.svelte';

	const variants = ['neutral', 'warning', 'success', 'destructive'] satisfies NoticeVariant[];

	const variantCopy: Record<string, string> = {
		neutral: 'Your day plan refreshes each morning around your wake time.',
		warning: 'Your subscription is billed through the App Store, so cancel it there first.',
		success: 'All set. Your changes are saved and will shape tomorrow morning.',
		destructive: 'This permanently erases everything on this device. There is no undo.'
	};

	const { Story } = defineMeta({
		title: 'Components/Notice',
		component: Notice,
		tags: ['autodocs'],
		argTypes: {
			variant: { control: 'select', options: [...variants] },
			icon: { control: false, description: 'Lucide icon override for the variant default' },
			title: { control: 'text' },
			class: { control: 'text' },
			children: { control: false, description: 'Body content snippet' }
		},
		args: { variant: 'warning' }
	});
</script>

<script lang="ts">
	import { Button } from '$lib/components/ui/button/index.js';
</script>

<Story name="Playground">
	{#snippet template(args)}
		<div class="max-w-md">
			<Notice {...args}>
				<p>{variantCopy[args.variant ?? 'neutral']}</p>
			</Notice>
		</div>
	{/snippet}
</Story>

<Story name="All variants">
	{#snippet template()}
		<div class="max-w-md space-y-3">
			{#each variants as variant (variant)}
				<Notice {variant}>
					<p>{variantCopy[variant]}</p>
				</Notice>
			{/each}
		</div>
	{/snippet}
</Story>

<Story name="With title and action">
	{#snippet template()}
		<div class="max-w-md">
			<Notice variant="warning" title="Before you delete your account">
				<p>
					Your Pendi AI subscription is billed through the App Store, and deleting your account does
					not cancel it. Cancel it in your store subscriptions first.
				</p>
				<Button variant="outline" size="sm">Manage in the App Store</Button>
			</Notice>
		</div>
	{/snippet}
</Story>
