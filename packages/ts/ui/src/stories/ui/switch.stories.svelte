<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { Switch } from '$lib/components/ui/switch/index.js';

	const { Story } = defineMeta({
		title: 'Primitives/Switch',
		component: Switch,
		tags: ['autodocs'],
		argTypes: {
			checked: { control: 'boolean', description: 'Bindable on/off state' },
			size: { control: 'inline-radio', options: ['sm', 'default'] },
			disabled: { control: 'boolean' },
			ref: { control: false, description: 'Bindable reference to the underlying element' },
			class: { control: 'text' }
		},
		args: {
			checked: false,
			size: 'default',
			disabled: false
		}
	});
</script>

<script lang="ts">
	import { Label } from '$lib/components/ui/label/index.js';

	// Live rhythm toggles: each switch binds its own rune so the read-back updates.
	let morningPages = $state(true);
	let middayWalk = $state(false);
	let windDownReading = $state(true);

	const activeCount = $derived([morningPages, middayWalk, windDownReading].filter(Boolean).length);
</script>

<Story name="Default" />

<Story name="Checked" args={{ checked: true }} />

<Story name="Small" args={{ size: 'sm', checked: true }} />

<Story name="Disabled">
	{#snippet template(args)}
		<div class="flex flex-col gap-4">
			<div class="flex items-center gap-3">
				<Switch {...args} disabled checked={false} id="disabled-off" />
				<Label for="disabled-off" class="text-muted-foreground">Quiet hours (off, locked)</Label>
			</div>
			<div class="flex items-center gap-3">
				<Switch {...args} disabled checked={true} id="disabled-on" />
				<Label for="disabled-on" class="text-muted-foreground">Gentle reminders (on, locked)</Label>
			</div>
		</div>
	{/snippet}
</Story>

<Story name="Rhythm toggles">
	{#snippet template(args)}
		<div class="bg-card border-border flex max-w-sm flex-col gap-4 rounded-xl border p-4">
			<div class="flex items-center justify-between gap-3">
				<Label for="rhythm-pages">Morning pages</Label>
				<Switch {...args} bind:checked={morningPages} id="rhythm-pages" />
			</div>
			<div class="flex items-center justify-between gap-3">
				<Label for="rhythm-walk">Midday walk</Label>
				<Switch {...args} bind:checked={middayWalk} id="rhythm-walk" />
			</div>
			<div class="flex items-center justify-between gap-3">
				<Label for="rhythm-reading">Wind-down reading</Label>
				<Switch {...args} bind:checked={windDownReading} id="rhythm-reading" />
			</div>
			<p class="text-muted-foreground text-sm">
				{activeCount} of 3 rhythms in this week's plan.
			</p>
		</div>
	{/snippet}
</Story>
