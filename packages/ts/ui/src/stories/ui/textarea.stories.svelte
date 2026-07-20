<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { Textarea } from '$lib/components/ui/textarea/index.js';

	const { Story } = defineMeta({
		title: 'Primitives/Textarea',
		component: Textarea,
		tags: ['autodocs'],
		argTypes: {
			value: { control: 'text', description: 'Bindable text value' },
			placeholder: { control: 'text' },
			disabled: { control: 'boolean' },
			'aria-invalid': { control: 'boolean' },
			'data-slot': {
				control: 'text',
				description: 'Overrides the data-slot attribute (defaults to "textarea")'
			},
			ref: { control: false, description: 'Bindable reference to the underlying textarea' },
			class: { control: 'text' }
		},
		args: {
			placeholder: 'How did today feel?'
		}
	});
</script>

<script lang="ts">
	import { Label } from '$lib/components/ui/label/index.js';

	let entry = $state(
		'Slow morning, good coffee, and the walk cleared my head before the deep block.'
	);
</script>

<Story name="Empty" />

<Story
	name="Filled"
	args={{
		value:
			'The pitch deck block ran long, but it was worth it. Tomorrow starts lighter: a walk first, then sketches.'
	}}
/>

<Story name="Disabled with placeholder" args={{ disabled: true }} />

<Story
	name="Invalid"
	args={{
		'aria-invalid': true,
		value: 'This entry needs a look before it can be saved.'
	}}
/>

<Story name="Evening journal">
	{#snippet template(args)}
		<div class="flex max-w-md flex-col gap-2">
			<Label for="journal-entry">Evening journal</Label>
			<Textarea {...args} bind:value={entry} id="journal-entry" />
			<p class="text-muted-foreground text-sm">
				{entry.length} characters. Whatever fits tonight is enough.
			</p>
		</div>
	{/snippet}
</Story>
