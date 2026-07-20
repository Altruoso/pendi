<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { Checkbox } from '$lib/components/ui/checkbox/index.js';

	const { Story } = defineMeta({
		title: 'Primitives/Checkbox',
		component: Checkbox,
		tags: ['autodocs'],
		argTypes: {
			checked: { control: 'boolean', description: 'Bindable checked state' },
			indeterminate: {
				control: 'boolean',
				description: 'Bindable indeterminate state, cleared on the next toggle'
			},
			disabled: { control: 'boolean', description: 'Passed through to the bits-ui root' },
			class: { control: 'text' },
			ref: { control: false, description: 'Bindable reference to the underlying element' }
		},
		args: { checked: false, indeterminate: false, disabled: false }
	});
</script>

<script lang="ts">
	import { Label } from '$lib/components/ui/label/index.js';

	let woundDown = $state(false);
	let windDown = $state([
		{ id: 'wd-tea', label: 'Make chamomile tea', done: true },
		{ id: 'wd-screens', label: 'Screens away by ten', done: false },
		{ id: 'wd-journal', label: 'One line in the journal', done: false }
	]);
	const allDone = $derived(windDown.every((step) => step.done));
	const someDone = $derived(windDown.some((step) => step.done));
</script>

<Story name="Playground">
	{#snippet template(args)}
		<div class="flex items-center gap-2">
			<Checkbox {...args} id="cb-playground" />
			<Label for="cb-playground">Keep Friday afternoon free</Label>
		</div>
	{/snippet}
</Story>

<Story name="Interactive">
	{#snippet template()}
		<div class="flex flex-col gap-2">
			<div class="flex items-center gap-2">
				<Checkbox id="cb-live" bind:checked={woundDown} />
				<Label for="cb-live">Wound down before eleven</Label>
			</div>
			<p class="text-muted-foreground text-sm" aria-live="polite">
				{woundDown ? 'Lovely. Sleep well.' : 'Still winding down, take your time.'}
			</p>
		</div>
	{/snippet}
</Story>

<Story name="Indeterminate select-all">
	{#snippet template()}
		<div class="flex max-w-xs flex-col gap-3">
			<div class="flex items-center gap-2">
				<Checkbox
					id="cb-wd-all"
					bind:checked={
						() => allDone, (next) => (windDown = windDown.map((step) => ({ ...step, done: next })))
					}
					bind:indeterminate={() => someDone && !allDone, () => {}}
				/>
				<Label for="cb-wd-all" class="font-medium">Evening wind-down</Label>
			</div>
			<div class="border-border ml-2 flex flex-col gap-2 border-l pl-4">
				{#each windDown as step (step.id)}
					<div class="flex items-center gap-2">
						<Checkbox id={step.id} bind:checked={step.done} />
						<Label for={step.id}>{step.label}</Label>
					</div>
				{/each}
			</div>
		</div>
	{/snippet}
</Story>

<Story name="States">
	{#snippet template()}
		<div class="flex flex-col gap-3">
			<div class="flex items-center gap-2">
				<Checkbox id="cb-st-unchecked" />
				<Label for="cb-st-unchecked">Unchecked</Label>
			</div>
			<div class="flex items-center gap-2">
				<Checkbox id="cb-st-checked" checked />
				<Label for="cb-st-checked">Checked</Label>
			</div>
			<div class="flex items-center gap-2">
				<Checkbox id="cb-st-indeterminate" indeterminate />
				<Label for="cb-st-indeterminate">Indeterminate</Label>
			</div>
			<div class="flex items-center gap-2">
				<Checkbox id="cb-st-disabled" disabled />
				<Label for="cb-st-disabled">Disabled</Label>
			</div>
			<div class="flex items-center gap-2">
				<Checkbox id="cb-st-disabled-checked" disabled checked />
				<Label for="cb-st-disabled-checked">Disabled and checked</Label>
			</div>
		</div>
	{/snippet}
</Story>
