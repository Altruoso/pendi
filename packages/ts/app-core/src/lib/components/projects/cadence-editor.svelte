<script lang="ts">
	/**
	 * Add or edit a project's RECURRING work — the standing weekly changelog, the
	 * review that comes round every fortnight, invites going out every Monday.
	 *
	 * Not a step, and the difference is structural rather than cosmetic: the whole
	 * scheduling apparatus assumes a step is a finite effort bucket
	 * (`capacityFill` terminates on remaining effort reaching zero, the CCPM
	 * buffer sums per-step safety, CPM float is meaningless without a finish), so
	 * unbounded work modelled as a step poisons all four. This is a standing
	 * charge on capacity instead (docs/PROJECTS.md).
	 *
	 * **The "so much time, whenever it suits" form is preselected, on purpose.**
	 * A volume across a period with the days left open beat a weekday-pinned
	 * schedule in the largest field test in the canon (Rai et al. 2022,
	 * N = 9,108). A discriminated union has no first-arm default, so if this form
	 * did not make the choice the one defaulting decision the evidence actually
	 * asked us to spend would be made by omission.
	 *
	 * Every rule it enforces is read out of the wire schema by `cadence-form.ts`,
	 * which is also where the three arms are assembled. This file is the markup.
	 *
	 * The word this file is named after never appears in the interface.
	 */
	import type { ProjectCadence } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { toast } from 'svelte-sonner';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import DateField from '@pendi/ui/date-field';
	import Notice from '@pendi/ui/notice';
	import DurationField from '@pendi/ui/duration-field';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import WeekdayPicker from '@pendi/ui/weekday-picker';
	import { api } from '$lib/api.js';
	import { errorMessage } from '$lib/error-message.js';
	import {
		CadenceForm,
		parseCreateRequest,
		parseUpdateRequest,
		seedFrom,
		type CadenceShape
	} from './cadence-form.js';

	let {
		open = $bindable(false),
		projectId,
		cadence = null,
		onSaved
	}: {
		open?: boolean;
		projectId: string;
		/** null = add; a row = edit. */
		cadence?: ProjectCadence | null;
		onSaved: () => void | Promise<void>;
	} = $props();

	/** Order is the guidance: the flexible form first, and preselected.
	 *
	 *  Each `d` describes the SHAPE the person is recording, never what Pendi
	 *  does with it. "Pendi finds the days for you" was a flat promise of
	 *  scheduling that docs/PROJECTS.md marks NOT IMPLEMENTED, and it sat on the
	 *  preselected arm, so it was the first thing most people read. */
	const SHAPES: { v: CadenceShape; l: string; d: string }[] = [
		{ v: 'volume', l: 'So much time, whenever it suits', d: 'An amount, with no fixed days.' },
		{ v: 'weekdays', l: 'On certain days', d: 'You pick which days it happens.' },
		{ v: 'interval', l: 'Every so many days', d: 'A steady gap, whatever the weekday.' }
	];

	/** A payload the wire schema refused after the form said yes. Unreachable by
	 *  typing; reachable by a bug here, and silence is what a bug like that used
	 *  to buy. */
	function unsendable(error: { issues: { message: string }[] }) {
		toast.error("Couldn't save that just now.", { description: error.issues[0]?.message });
	}

	/** The row's own values, or the add-form's defaults. Read through a function
	 *  so the initial `defaults()` and the re-seed below can't drift. */
	const seed = () => seedFrom(cadence);

	const form = superForm(defaults(seed(), zod4(CadenceForm)), {
		SPA: true,
		dataType: 'json',
		resetForm: false,
		validators: zod4Client(CadenceForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			try {
				// The wire shape gets the last word on the very object being sent, so
				// what was checked and what is posted cannot be two different things.
				// Nothing reachable fails here — the validators refused it already —
				// so a failure is a bug in this file, and it says so rather than
				// posting anyway and letting the server answer in its own words.
				if (cadence) {
					const parsed = parseUpdateRequest(f.data, cadence);
					if (!parsed.success) return unsendable(parsed.error);
					await api.updateProjectCadence(projectId, cadence.id, parsed.data);
				} else {
					const parsed = parseCreateRequest(f.data, projectId);
					if (!parsed.success) return unsendable(parsed.error);
					await api.addProjectCadence(projectId, parsed.data);
				}
				open = false;
				await onSaved();
			} catch (e) {
				toast.error(errorMessage(e, "Couldn't save that just now."));
			}
		}
	});
	const { form: formData, enhance, submitting, reset, errors } = form;

	// Re-seed whenever the modal opens for a (different) row, so a second edit
	// never inherits the first.
	let seededFor: string | null = null;
	$effect(() => {
		if (!open) {
			seededFor = null;
			return;
		}
		const key = cadence?.id ?? '__new__';
		if (seededFor === key) return;
		seededFor = key;
		reset({ data: seed() });
	});
</script>

<ResponsiveModal
	bind:open
	title={cadence ? 'Edit this recurring work' : 'Work that keeps coming round'}
	description="Something with no finish line, like a standing review or a weekly tidy-up."
>
	<form method="POST" use:enhance class="space-y-4">
		<!-- Repeated inside the form on purpose: this modal is reachable without
		     the shelf's own notice having been read, and the moment someone is
		     filling the fields is the moment the caveat is worth most. -->
		<Notice>
			<p class="text-xs text-muted-foreground">
				Pendi does not shape your days around this yet, so nothing you set here is taking time from
				them.
			</p>
		</Notice>

		<Form.Field {form} name="title">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label class="text-xs text-muted-foreground">What is it?</Form.Label>
					<!-- No `maxlength`: a hard stop is invisible while typing and silently
					     truncates a paste. `ProjectCadence.title` owns the 160-character
					     bound, `cadenceIssues` asks the wire schema for it against the
					     trimmed title that is actually sent, and the refusal arrives under
					     this field rather than as a submit that does nothing. -->
					<Input {...props} bind:value={$formData.title} placeholder="The weekly changelog" />
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>

		<fieldset class="space-y-2">
			<legend class="text-xs text-muted-foreground">How it comes round</legend>
			<div class="space-y-1.5">
				{#each SHAPES as s (s.v)}
					<button
						type="button"
						class="flex w-full items-start gap-2 rounded-lg border px-3 py-2 text-left transition-colors {$formData.shape ===
						s.v
							? 'border-primary/50 bg-primary/5'
							: 'hover:bg-muted/40'}"
						aria-pressed={$formData.shape === s.v}
						onclick={() => ($formData.shape = s.v)}
					>
						<span class="min-w-0 flex-1">
							<span class="block text-sm font-medium">{s.l}</span>
							<span class="block text-xs text-muted-foreground">{s.d}</span>
						</span>
					</button>
				{/each}
			</div>
		</fieldset>

		{#if $formData.shape === 'volume'}
			<div class="grid gap-3 sm:grid-cols-2">
				<Form.Field {form} name="minutesPerPeriod">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label class="text-xs text-muted-foreground">Time to spend</Form.Label>
							<div {...props}>
								<DurationField
									bind:value={$formData.minutesPerPeriod}
									min={5}
									max={175200}
									step={15}
									aria-label="Time to spend"
								/>
							</div>
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
				<Form.Field {form} name="periodDays">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label class="text-xs text-muted-foreground">Across every (days)</Form.Label>
							<Input {...props} type="number" min="1" max="365" bind:value={$formData.periodDays} />
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
			</div>
		{:else if $formData.shape === 'weekdays'}
			<Form.Field {form} name="days">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-xs text-muted-foreground">Which days</Form.Label>
						<div {...props}>
							<WeekdayPicker bind:value={$formData.days} aria-label="Which days" />
						</div>
					{/snippet}
				</Form.Control>
				<!-- An array field carries its own issues under `_errors`, which
				     `Form.FieldErrors` does not reach — the same reason the project
				     editor renders its `steps` errors by hand. -->
				{#if $errors.days?._errors?.length}
					<p class="text-xs text-destructive">{$errors.days._errors[0]}</p>
				{/if}
			</Form.Field>
			<Form.Field {form} name="minutesPerOccurrence">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-xs text-muted-foreground">Each time</Form.Label>
						<div {...props}>
							<DurationField
								bind:value={$formData.minutesPerOccurrence}
								min={5}
								max={1440}
								step={5}
								aria-label="Each time"
							/>
						</div>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
		{:else}
			<div class="grid gap-3 sm:grid-cols-2">
				<Form.Field {form} name="everyNDays">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label class="text-xs text-muted-foreground">Every (days)</Form.Label>
							<Input {...props} type="number" min="1" max="365" bind:value={$formData.everyNDays} />
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
				<Form.Field {form} name="minutesPerOccurrence">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label class="text-xs text-muted-foreground">Each time</Form.Label>
							<div {...props}>
								<DurationField
									bind:value={$formData.minutesPerOccurrence}
									min={5}
									max={1440}
									step={5}
									aria-label="Each time"
								/>
							</div>
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
			</div>
		{/if}

		<!-- Clearable on an existing row too, now that the request shape is nullable
		     and the save sends the erase. These were withheld while an omitted key
		     silently kept the stored date, on the rule that no control beats a lying
		     one; that was a symptom of the missing null, and the null is here. -->
		<div class="grid gap-3 sm:grid-cols-2">
			<Form.Field {form} name="from">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-xs text-muted-foreground">Starts (optional)</Form.Label>
						<div {...props}>
							<DateField bind:value={$formData.from} clearable aria-label="Starts" />
						</div>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Form.Field {form} name="to">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-xs text-muted-foreground">Stops (optional)</Form.Label>
						<div {...props}>
							<DateField
								bind:value={$formData.to}
								min={$formData.from}
								clearable
								aria-label="Stops"
							/>
						</div>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
		</div>
		<p class="text-xs text-muted-foreground">
			Leave both blank and it runs as long as the project does.
		</p>

		<div class="flex justify-end">
			<Form.Button disabled={$submitting}>
				{cadence ? 'Save' : 'Add it'}
			</Form.Button>
		</div>
	</form>
</ResponsiveModal>
