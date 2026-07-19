<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { Label } from '$lib/components/ui/label/index.js';

	const { Story } = defineMeta({
		title: 'Primitives/Label',
		component: Label,
		tags: ['autodocs'],
		parameters: {
			docs: {
				description: {
					component:
						'The shadcn Label wrapper over bits-ui. It dims automatically next to disabled controls, either via a peer input or a group wrapper carrying data-disabled.'
				}
			}
		},
		argTypes: {
			for: {
				control: false,
				description:
					'Id of the control this label names (accessible for/id wiring). Not a live control: each story pairs it with a matching input id, so editing it here would only break the pairing.'
			},
			class: { control: 'text' },
			ref: { control: false, description: 'Bindable label element reference.' },
			children: { control: false, description: 'Label content snippet.' }
		}
	});
</script>

<script lang="ts">
	import { Input } from '$lib/components/ui/input/index.js';
</script>

<Story
	name="Field label"
	parameters={{
		docs: {
			description: { story: 'Standard for/id pairing with an input.' }
		}
	}}
>
	{#snippet template(args)}
		<div class="max-w-sm space-y-2">
			<Label {...args} for="wind-down">Wind-down reminder</Label>
			<Input id="wind-down" type="text" placeholder="9:30 pm" />
		</div>
	{/snippet}
</Story>

<Story
	name="With optional hint"
	parameters={{
		docs: {
			description: { story: 'A muted hint inside the label keeps optional fields low-pressure.' }
		}
	}}
>
	{#snippet template(args)}
		<div class="max-w-sm space-y-2">
			<Label {...args} for="fav-walk">
				Favorite walking spot <span class="text-muted-foreground font-normal">(optional)</span>
			</Label>
			<Input id="fav-walk" type="text" placeholder="The park by the river" />
		</div>
	{/snippet}
</Story>

<Story
	name="Disabled states"
	parameters={{
		docs: {
			description: {
				story:
					'Two built-in dimming paths: a peer input that is disabled (label follows via peer-disabled), and a group wrapper with data-disabled="true" dimming every label inside.'
			}
		}
	}}
>
	{#snippet template()}
		<div class="max-w-sm space-y-6">
			<div class="flex flex-col gap-2">
				<Input class="peer order-2" id="nap-window" type="text" value="2:00 pm" disabled />
				<Label class="order-1" for="nap-window">Nap window</Label>
				<p class="text-muted-foreground order-3 text-sm">
					Follows your energy curve, so it is set for you today.
				</p>
			</div>
			<div class="group flex flex-col gap-2" data-disabled="true">
				<Label for="lights-out">Lights out</Label>
				<Input id="lights-out" type="text" value="10:45 pm" disabled />
				<p class="text-muted-foreground text-sm">The whole group carries data-disabled.</p>
			</div>
		</div>
	{/snippet}
</Story>
