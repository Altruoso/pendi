<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';

	const { Story } = defineMeta({
		title: 'Primitives/Form',
		tags: ['autodocs'],
		parameters: {
			docs: {
				description: {
					component:
						'The shadcn Form wrappers over formsnap + sveltekit-superforms. Each story runs a self-contained client-only form: defaults(zod4(schema)) seeds the data and superForm({ SPA: true, validators: zod4Client(schema) }) validates on the client, so the canvas is fully interactive with no server.'
				}
			}
		},
		argTypes: {
			form: {
				control: false,
				description: 'Field, Fieldset, ElementField: the superForm instance the field belongs to.'
			},
			name: {
				control: false,
				description:
					'Field, Fieldset, ElementField: the schema path this field binds ("label", "wins[0]", ...).'
			},
			errorClasses: {
				control: false,
				description:
					'FieldErrors: extra classes for each rendered error line. Not a live control (the templates are full forms that take no args); "Gentle wins list" passes errorClasses="italic" statically.'
			},
			class: {
				control: false,
				description:
					'Declared on Field, ElementField, Fieldset, Label, Description, FieldErrors, Legend. Not a live control: the templates are full forms that take no args.'
			},
			ref: { control: false, description: 'Bindable element reference, declared on every part.' },
			children: {
				control: false,
				description:
					'Field/ElementField expose { constraints, errors, tainted, value }; Control exposes { props } to spread onto the input; FieldErrors exposes { errors, errorProps }.'
			}
		}
	});
</script>

<script lang="ts">
	import { z } from 'zod';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { onMount } from 'svelte';
	import * as Form from '$lib/components/ui/form/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Button } from '$lib/components/ui/button/index.js';

	const RhythmSchema = z.object({
		label: z.string().min(2, 'Give this rhythm a name of at least 2 characters.'),
		timesPerWeek: z
			.number()
			.min(1, 'Even once a week counts.')
			.max(14, 'Keep it gentle: 14 or fewer.'),
		note: z.string().max(160, 'A short note is plenty.').optional()
	});

	const WinsSchema = z.object({
		wins: z
			.array(z.string().min(3, 'Three characters or more, so future you remembers.'))
			.min(1, 'Keep at least one small win.')
			.max(4, 'Four is plenty for one day.')
	});

	let saved = $state('');
	const editForm = superForm(
		defaults(
			{ label: 'Evening walk', timesPerWeek: 3, note: 'Right after dinner, shoes by the door.' },
			zod4(RhythmSchema)
		),
		{
			SPA: true,
			id: 'rhythm-edit',
			dataType: 'json',
			validators: zod4Client(RhythmSchema),
			resetForm: false,
			/* All three story forms mount on the autodocs page; ids differ, but the shared mocked page store would still trip the duplicate-id warning. */
			warnings: { duplicateId: false },
			onUpdate({ form: f }) {
				if (f.valid) saved = `Saved: ${f.data.label}, ${f.data.timesPerWeek} times a week.`;
			}
		}
	);
	const { form: editData, enhance: editEnhance } = editForm;

	const errorsForm = superForm(
		defaults({ label: '', timesPerWeek: 0, note: '' }, zod4(RhythmSchema)),
		{
			SPA: true,
			id: 'rhythm-errors',
			dataType: 'json',
			validators: zod4Client(RhythmSchema),
			resetForm: false,
			warnings: { duplicateId: false }
		}
	);
	const { form: errorsData, enhance: errorsEnhance } = errorsForm;
	onMount(() => {
		/* Surface the validation-error state without requiring a submit. */
		void errorsForm.validateForm({ update: true });
	});

	let winsSaved = $state('');
	const winsForm = superForm(
		defaults({ wins: ['Stretch for five minutes', 'Water the plants'] }, zod4(WinsSchema)),
		{
			SPA: true,
			id: 'gentle-wins',
			dataType: 'json',
			validators: zod4Client(WinsSchema),
			resetForm: false,
			warnings: { duplicateId: false },
			onUpdate({ form: f }) {
				if (f.valid) winsSaved = `Holding on to ${f.data.wins.length} gentle wins.`;
			}
		}
	);
	const { form: winsData, enhance: winsEnhance } = winsForm;
</script>

<Story
	name="Edit a rhythm"
	parameters={{
		docs: {
			description: {
				story:
					'Field, Control, Label, Description, FieldErrors, and the submit Button working together over a zod schema. Submit with a short name or zero cadence to see errors appear.'
			}
		}
	}}
>
	{#snippet template()}
		<form method="POST" use:editEnhance class="w-full max-w-sm space-y-4">
			<Form.Field form={editForm} name="label">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>What is this rhythm called?</Form.Label>
						<Input {...props} bind:value={$editData.label} placeholder="Evening walk" />
					{/snippet}
				</Form.Control>
				<Form.Description>Short and familiar works best.</Form.Description>
				<Form.FieldErrors />
			</Form.Field>

			<Form.Field form={editForm} name="timesPerWeek">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Times a week</Form.Label>
						<Input {...props} type="number" min={1} max={14} bind:value={$editData.timesPerWeek} />
					{/snippet}
				</Form.Control>
				<Form.Description>Even once counts. You can change this any time.</Form.Description>
				<Form.FieldErrors />
			</Form.Field>

			<Form.Field form={editForm} name="note">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>
							A note to yourself <span class="text-muted-foreground">(optional)</span>
						</Form.Label>
						<Input {...props} bind:value={$editData.note} placeholder="What makes it easy?" />
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>

			<Form.Button>Save this rhythm</Form.Button>
			{#if saved}
				<p class="text-muted-foreground text-sm">{saved}</p>
			{/if}
		</form>
	{/snippet}
</Story>

<Story
	name="Validation errors"
	parameters={{
		docs: {
			description: {
				story:
					'The visible error state: the form seeds invalid values and validates on mount, so labels turn destructive and FieldErrors render without any interaction.'
			}
		}
	}}
>
	{#snippet template()}
		<form method="POST" use:errorsEnhance class="w-full max-w-sm space-y-4">
			<Form.Field form={errorsForm} name="label">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>What is this rhythm called?</Form.Label>
						<Input {...props} bind:value={$errorsData.label} placeholder="Evening walk" />
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>

			<Form.Field form={errorsForm} name="timesPerWeek">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Times a week</Form.Label>
						<Input {...props} type="number" bind:value={$errorsData.timesPerWeek} />
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>

			<Form.Button variant="outline">Try saving anyway</Form.Button>
		</form>
	{/snippet}
</Story>

<Story
	name="Gentle wins list"
	parameters={{
		docs: {
			description: {
				story:
					'Fieldset and Legend group an array field; each entry is an ElementField addressed as wins[i], with per-entry FieldErrors (errorClasses="italic") and array-level errors on the Fieldset.'
			}
		}
	}}
>
	{#snippet template()}
		<form method="POST" use:winsEnhance class="w-full max-w-sm space-y-4">
			<Form.Fieldset form={winsForm} name="wins">
				<Form.Legend>Gentle wins for today</Form.Legend>
				<Form.Description>Small, kind, doable.</Form.Description>
				<!-- eslint-disable-next-line @typescript-eslint/no-unused-vars -->
				{#each $winsData.wins as _win, i (i)}
					<Form.ElementField form={winsForm} name={`wins[${i}]`}>
						<Form.Control>
							{#snippet children({ props })}
								<Input {...props} bind:value={$winsData.wins[i]} placeholder="Water the plants" />
							{/snippet}
						</Form.Control>
						<Form.FieldErrors errorClasses="italic" />
					</Form.ElementField>
				{/each}
				<Form.FieldErrors />
			</Form.Fieldset>
			<div class="flex items-center gap-2">
				<Button
					type="button"
					variant="outline"
					size="sm"
					disabled={$winsData.wins.length >= 4}
					onclick={() => ($winsData.wins = [...$winsData.wins, ''])}
				>
					Add another
				</Button>
				<Form.Button size="sm">Keep these</Form.Button>
			</div>
			{#if winsSaved}
				<p class="text-muted-foreground text-sm">{winsSaved}</p>
			{/if}
		</form>
	{/snippet}
</Story>
