<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { Button, type ButtonSize, type ButtonVariant } from '$lib/components/ui/button/index.js';

	const variants = [
		'default',
		'outline',
		'secondary',
		'ghost',
		'destructive',
		'link'
	] satisfies ButtonVariant[];
	const textSizes = ['xs', 'sm', 'default', 'lg'] satisfies ButtonSize[];
	const iconSizes = ['icon-xs', 'icon-sm', 'icon', 'icon-lg'] satisfies ButtonSize[];

	const { Story } = defineMeta({
		title: 'Primitives/Button',
		component: Button,
		tags: ['autodocs'],
		argTypes: {
			variant: { control: 'select', options: [...variants] },
			size: { control: 'select', options: [...textSizes, ...iconSizes] },
			href: {
				control: 'text',
				description: 'When set, the button renders as an anchor instead of a button'
			},
			disabled: { control: 'boolean' },
			type: {
				control: 'inline-radio',
				options: ['button', 'submit', 'reset'],
				description: "Native button type, defaults to 'button' (ignored when href is set)"
			},
			class: { control: 'text' },
			ref: { control: false, description: 'Bindable reference to the underlying element' },
			children: { control: false, description: 'Button label content snippet' }
		},
		args: { variant: 'default', size: 'default', disabled: false }
	});
</script>

<script lang="ts">
	import { Plus, Sun } from '@lucide/svelte';

	let blocksPlanned = $state(0);
</script>

<Story name="Playground">
	{#snippet template(args)}
		<Button {...args}>Plan my morning</Button>
	{/snippet}
</Story>

<Story name="All variants and sizes">
	{#snippet template()}
		<div class="flex flex-col gap-5">
			{#each variants as variant (variant)}
				<div class="flex flex-wrap items-center gap-2">
					<span class="text-muted-foreground w-24 shrink-0 text-xs">{variant}</span>
					{#each textSizes as size (size)}
						<Button {variant} {size}>Add a rest block</Button>
					{/each}
					{#each iconSizes as size (size)}
						<Button {variant} {size} aria-label="Add a rest block, {variant} {size}">
							<Plus />
						</Button>
					{/each}
				</div>
			{/each}
		</div>
	{/snippet}
</Story>

<Story name="With icon">
	{#snippet template()}
		<Button variant="secondary"><Sun /> Start the day gently</Button>
	{/snippet}
</Story>

<Story name="As link">
	{#snippet template()}
		<div class="flex items-center gap-3">
			<Button href="#todays-plan" variant="outline">Open today's plan</Button>
			<Button href="#todays-plan" variant="link">See what changed</Button>
		</div>
	{/snippet}
</Story>

<Story name="Disabled">
	{#snippet template()}
		<div class="flex items-center gap-3">
			<Button disabled>Plan my morning</Button>
			<Button disabled variant="outline">Reshuffle</Button>
			<Button disabled href="#todays-plan" variant="link">Open today's plan</Button>
		</div>
	{/snippet}
</Story>

<Story name="Live interaction">
	{#snippet template()}
		<div class="flex items-center gap-3">
			<Button onclick={() => (blocksPlanned += 1)}><Plus /> Plan a block</Button>
			<p class="text-muted-foreground text-sm" aria-live="polite">
				{blocksPlanned === 0
					? 'Nothing planned yet, no rush.'
					: `${blocksPlanned} ${blocksPlanned === 1 ? 'block' : 'blocks'} shaping your day.`}
			</p>
		</div>
	{/snippet}
</Story>
