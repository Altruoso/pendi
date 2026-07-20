<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { Separator } from '$lib/components/ui/separator/index.js';

	const { Story } = defineMeta({
		title: 'Primitives/Separator',
		component: Separator,
		tags: ['autodocs'],
		argTypes: {
			orientation: {
				control: 'inline-radio',
				options: ['horizontal', 'vertical'],
				description: 'Direction of the rule; vertical needs a parent with a height'
			},
			class: { control: 'text', description: 'Extra classes on the rule' },
			'data-slot': {
				control: 'text',
				description: "Rendered data-slot attribute, defaults to 'separator'"
			},
			ref: { control: false, description: 'Bindable element reference' }
		},
		args: { orientation: 'horizontal' }
	});
</script>

<Story name="Between parts of the day">
	{#snippet template(args)}
		<div class="mx-auto max-w-sm py-6">
			<div>
				<p class="text-foreground text-sm font-medium">Morning</p>
				<p class="text-muted-foreground text-sm">A walk, then the deep work stretch.</p>
			</div>
			<Separator
				orientation={args.orientation}
				class={`my-4 ${args.class ?? ''}`}
				data-slot={args['data-slot']}
			/>
			<div>
				<p class="text-foreground text-sm font-medium">Afternoon</p>
				<p class="text-muted-foreground text-sm">Lighter work, a slow tea, a stretch.</p>
			</div>
		</div>
	{/snippet}
</Story>

<Story name="Standing between links" args={{ orientation: 'vertical' }}>
	{#snippet template(args)}
		<div
			class="text-muted-foreground mx-auto flex h-5 max-w-sm items-center justify-center gap-3 py-0 text-sm"
		>
			<span>Overview</span>
			<Separator orientation={args.orientation} class={args.class} data-slot={args['data-slot']} />
			<span>Journal</span>
			<Separator orientation={args.orientation} class={args.class} data-slot={args['data-slot']} />
			<span>Reflect</span>
		</div>
	{/snippet}
</Story>
