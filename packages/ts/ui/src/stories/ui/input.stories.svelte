<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';

	const { Story } = defineMeta({
		title: 'Primitives/Input',
		tags: ['autodocs'],
		parameters: {
			docs: {
				description: {
					component:
						'The shadcn Input wrapper. It special-cases two types: type="file" binds a FileList through the files prop, and type="number" coerces the bound value to a real number (empty clears to undefined so zod defaults still apply).'
				}
			}
		},
		argTypes: {
			type: {
				control: 'select',
				options: ['text', 'email', 'password', 'number', 'search', 'url', 'tel', 'file'],
				description:
					'The input type. "file" switches to the FileList branch; "number" enables numeric coercion.'
			},
			value: {
				control: false,
				description: 'Bindable current value. Bound live in "Number coercion".'
			},
			files: {
				control: false,
				description: 'Bindable FileList, only for type="file". Bound in "File picker".'
			},
			ref: { control: false, description: 'Bindable input element reference.' },
			class: { control: 'text' },
			'data-slot': {
				control: false,
				description: 'Slot name for styling context (default "input").'
			},
			placeholder: { control: 'text' },
			disabled: { control: 'boolean' }
		},
		args: {
			type: 'text',
			placeholder: 'What should we call this rhythm?',
			disabled: false
		}
	});
</script>

<script lang="ts">
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';

	let perWeek = $state<number | undefined>(3);
	let coverFiles = $state<FileList | undefined>();
</script>

<Story name="Default">
	{#snippet template(args)}
		<div class="max-w-sm">
			<Input {...args} />
		</div>
	{/snippet}
</Story>

<Story
	name="Types"
	parameters={{
		docs: {
			description: {
				story: 'Common input types, each wired to a Label through for/id for accessible naming.'
			}
		}
	}}
>
	{#snippet template()}
		<div class="grid max-w-lg grid-cols-1 gap-4 sm:grid-cols-2">
			<div class="space-y-2">
				<Label for="in-text">Rhythm name</Label>
				<Input id="in-text" type="text" placeholder="Evening walk" />
			</div>
			<div class="space-y-2">
				<Label for="in-email">Email</Label>
				<Input id="in-email" type="email" placeholder="you@example.com" />
			</div>
			<div class="space-y-2">
				<Label for="in-password">Password</Label>
				<Input id="in-password" type="password" placeholder="Something only you know" />
			</div>
			<div class="space-y-2">
				<Label for="in-number">Times a week</Label>
				<Input id="in-number" type="number" min={1} max={14} placeholder="3" />
			</div>
			<div class="space-y-2">
				<Label for="in-search">Find a pursuit</Label>
				<Input id="in-search" type="search" placeholder="Search your library" />
			</div>
			<div class="space-y-2">
				<Label for="in-file">Cover photo</Label>
				<Input id="in-file" type="file" accept="image/*" />
			</div>
		</div>
	{/snippet}
</Story>

<Story
	name="Number coercion"
	parameters={{
		docs: {
			description: {
				story:
					'type="number" binds a real number (not a string), and clearing the field yields undefined so zod .default() still applies. The readout shows the live value and its typeof.'
			}
		}
	}}
>
	{#snippet template()}
		<div class="max-w-sm space-y-2">
			<Label for="in-coerce">Times a week</Label>
			<Input id="in-coerce" type="number" min={1} max={14} bind:value={perWeek} />
			<p class="text-muted-foreground text-sm">
				{perWeek === undefined
					? 'Cleared: value is undefined.'
					: `Value: ${perWeek} (${typeof perWeek})`}
			</p>
		</div>
	{/snippet}
</Story>

<Story
	name="File picker"
	parameters={{
		docs: {
			description: {
				story: 'type="file" binds the selection through the files prop as a FileList.'
			}
		}
	}}
>
	{#snippet template()}
		<div class="max-w-sm space-y-2">
			<Label for="in-cover">Add a cover photo</Label>
			<Input id="in-cover" type="file" accept="image/*" bind:files={coverFiles} />
			<p class="text-muted-foreground text-sm">
				{coverFiles?.length ? `Chosen: ${coverFiles[0].name}` : 'No photo chosen yet.'}
			</p>
		</div>
	{/snippet}
</Story>

<Story
	name="States"
	parameters={{
		docs: {
			description: {
				story:
					'Disabled and aria-invalid presentation; invalid inputs pick up the destructive ring.'
			}
		}
	}}
>
	{#snippet template()}
		<div class="max-w-sm space-y-4">
			<div class="space-y-2">
				<Label for="in-disabled">Wake time</Label>
				<Input id="in-disabled" type="text" value="7:00 am" disabled />
				<p class="text-muted-foreground text-sm">Synced from your sleep schedule.</p>
			</div>
			<div class="space-y-2">
				<Label for="in-invalid">Email</Label>
				<Input id="in-invalid" type="email" value="not-an-email" aria-invalid="true" />
				<p class="text-destructive text-sm">That address does not look right yet.</p>
			</div>
		</div>
	{/snippet}
</Story>
