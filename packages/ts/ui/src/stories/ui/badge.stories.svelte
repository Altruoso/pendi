<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { Badge, type BadgeVariant } from '$lib/components/ui/badge/index.js';

	const variants = [
		'default',
		'secondary',
		'destructive',
		'outline',
		'ghost',
		'link'
	] satisfies BadgeVariant[];

	const variantCopy: Record<string, string> = {
		default: 'Deep focus',
		secondary: 'Gentle start',
		destructive: 'Overbooked',
		outline: 'Optional',
		ghost: 'Later today',
		link: 'See the plan'
	};

	const { Story } = defineMeta({
		title: 'Primitives/Badge',
		component: Badge,
		tags: ['autodocs'],
		argTypes: {
			variant: { control: 'select', options: [...variants] },
			href: {
				control: 'text',
				description: 'When set, the badge renders as an anchor instead of a span'
			},
			class: { control: 'text' },
			ref: { control: false, description: 'Bindable reference to the underlying element' },
			children: { control: false, description: 'Badge label content snippet' }
		},
		args: { variant: 'default' }
	});
</script>

<script lang="ts">
	import { Leaf, Sparkles } from '@lucide/svelte';
</script>

<Story name="Playground">
	{#snippet template(args)}
		<Badge {...args}>{variantCopy[args.variant ?? 'default']}</Badge>
	{/snippet}
</Story>

<Story name="All variants">
	{#snippet template()}
		<div class="flex flex-wrap items-center gap-2">
			{#each variants as variant (variant)}
				<Badge {variant}>{variantCopy[variant]}</Badge>
			{/each}
		</div>
	{/snippet}
</Story>

<Story name="With icon">
	{#snippet template()}
		<div class="flex flex-wrap items-center gap-2">
			<Badge><Sparkles /> Fresh suggestion</Badge>
			<Badge variant="secondary"><Leaf /> Restful</Badge>
		</div>
	{/snippet}
</Story>

<Story name="As link">
	{#snippet template()}
		<Badge href="#todays-plan" variant="outline">3 blocks this morning</Badge>
	{/snippet}
</Story>

<Story name="On a plan row">
	{#snippet template()}
		<div class="border-border flex max-w-sm items-center justify-between rounded-lg border p-3">
			<div>
				<p class="text-sm font-medium">Golden hour walk</p>
				<p class="text-muted-foreground text-xs">17:30 to 18:10</p>
			</div>
			<Badge variant="secondary">Movement</Badge>
		</div>
	{/snippet}
</Story>
