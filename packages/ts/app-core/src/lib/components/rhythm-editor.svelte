<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { CreateRhythmRequest, type Rhythm, type RhythmCategory } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { getLocalTimeZone, today } from '@internationalized/date';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Form from '@pendi/ui/form';
	import * as Select from '@pendi/ui/select';
	import { Input } from '@pendi/ui/input';
	import { Textarea } from '@pendi/ui/textarea';
	import Stepper from '@pendi/ui/stepper';
	import ChipSelect from '@pendi/ui/chip-select';
	import DateField from '@pendi/ui/date-field';
	import { api } from '$lib/api.js';

	// Track / edit a rhythm — something you like coming back to, by when you last
	// did it. AI is the optional fast path (track_rhythm); this is the manual
	// door, and the two share CreateRhythmRequest so they can't drift.
	let {
		open = $bindable(false),
		rhythm = null,
		prefill = null,
		onSaved
	}: {
		open?: boolean;
		/** Editing an existing rhythm (else creating). */
		rhythm?: Rhythm | null;
		/** Creation prefill (seeded amenity/practice passes label/category here). */
		prefill?: Partial<CreateRhythmRequest> | null;
		onSaved: (r: Rhythm) => void;
	} = $props();

	const CATEGORIES: { v: RhythmCategory; l: string }[] = [
		{ v: 'chore', l: 'Chore' },
		{ v: 'hobby', l: 'Hobby' },
		{ v: 'play', l: 'Play' },
		{ v: 'movement', l: 'Movement' },
		{ v: 'social', l: 'Social' },
		{ v: 'selfcare', l: 'Self-care' },
		{ v: 'outdoor', l: 'Outdoors' },
		{ v: 'other', l: 'Other' }
	];

	const seed = (): CreateRhythmRequest => ({
		label: rhythm?.label ?? prefill?.label ?? '',
		category: rhythm?.category ?? prefill?.category ?? 'other',
		lastDoneAt: rhythm?.lastDoneAt ?? prefill?.lastDoneAt,
		cadenceDays: rhythm?.cadenceDays ?? prefill?.cadenceDays,
		tags: rhythm?.tags ?? prefill?.tags ?? [],
		amenityLabel: rhythm?.amenityLabel ?? prefill?.amenityLabel,
		notes: rhythm?.notes ?? prefill?.notes,
		archived: rhythm?.archived ?? false
	});

	const form = superForm(defaults(seed(), zod4(CreateRhythmRequest)), {
		SPA: true,
		dataType: 'json',
		validators: zod4Client(CreateRhythmRequest),
		resetForm: false,
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			try {
				const saved = rhythm
					? await api.updateRhythm(rhythm.id, f.data)
					: await api.createRhythm(f.data);
				open = false;
				onSaved(saved);
				toast.success(rhythm ? 'Saved.' : `Now tracking "${saved.label}".`);
			} catch {
				toast.error("Couldn't save that just now — try again.");
			}
		}
	});
	const { form: formData, enhance, submitting, reset } = form;

	// Re-seed whenever the dialog opens for a different rhythm/prefill.
	$effect(() => {
		if (open) reset({ data: seed() });
	});
</script>

<ResponsiveModal
	bind:open
	title={rhythm ? 'Edit rhythm' : 'Track something'}
	description="Something you like coming back to, a chore, a console, a hobby. Pendi keeps the date and gently surfaces it when it's gone quiet. No streaks, no guilt."
	contentClass="sm:max-w-md"
>
	<form method="POST" use:enhance class="space-y-4">
		<Form.Field {form} name="label">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>What is it?</Form.Label>
					<Input {...props} bind:value={$formData.label} placeholder="Clean my desk" />
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>

		<div class="grid grid-cols-2 gap-3">
			<Form.Field {form} name="category">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Kind</Form.Label>
						<Select.Root type="single" bind:value={$formData.category} name={props.name}>
							<Select.Trigger {...props} class="w-full min-w-0">
								<span class="truncate">{CATEGORIES.find((c) => c.v === $formData.category)?.l}</span
								>
							</Select.Trigger>
							<Select.Content>
								{#each CATEGORIES as c (c.v)}
									<Select.Item value={c.v} label={c.l} />
								{/each}
							</Select.Content>
						</Select.Root>
					{/snippet}
				</Form.Control>
			</Form.Field>

			<Form.Field {form} name="lastDoneAt">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Last done <span class="text-muted-foreground">(optional)</span></Form.Label>
						<DateField
							{...props}
							bind:value={$formData.lastDoneAt}
							max={today(getLocalTimeZone()).toString()}
							clearable
							quickSets={[
								{ label: 'Today', offsetDays: 0 },
								{ label: 'Yesterday', offsetDays: -1 },
								{ label: 'A week ago', offsetDays: -7 }
							]}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
		</div>

		<Form.Field {form} name="cadenceDays">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>
						Ideal gap, in days <span class="text-muted-foreground">(optional)</span>
					</Form.Label>
					<Stepper
						id={props.id}
						name={props.name}
						min={1}
						max={365}
						suffix="days"
						bind:value={$formData.cadenceDays}
						aria-label="Ideal gap in days"
					/>
				{/snippet}
			</Form.Control>
			<Form.Description>
				How often you'd ideally come back to it. Blank is fine — Pendi uses a gentle default.
			</Form.Description>
			<Form.FieldErrors />
		</Form.Field>

		<Form.Field {form} name="tags">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Tags <span class="text-muted-foreground">(optional)</span></Form.Label>
					<ChipSelect
						id={props.id}
						bind:value={$formData.tags}
						placeholder="Add a tag and press Enter"
						aria-label="Tags"
					/>
				{/snippet}
			</Form.Control>
			<Form.Description>
				Words that group this with similar rhythms. Type one and press Enter.
			</Form.Description>
			<Form.FieldErrors />
		</Form.Field>

		<Form.Field {form} name="notes">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Notes <span class="text-muted-foreground">(optional)</span></Form.Label>
					<Textarea
						{...props}
						bind:value={$formData.notes}
						rows={2}
						placeholder="Anything to remember"
					/>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>

		<div class="flex justify-end gap-2 pt-1">
			<Form.Button variant="ghost" type="button" onclick={() => (open = false)}>Cancel</Form.Button>
			<Form.Button disabled={$submitting}>
				{$submitting ? 'Saving…' : rhythm ? 'Save' : 'Track it'}
			</Form.Button>
		</div>
	</form>
</ResponsiveModal>
