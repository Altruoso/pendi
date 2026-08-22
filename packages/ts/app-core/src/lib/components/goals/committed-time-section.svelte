<script lang="ts">
	/**
	 * Life › You › Your world — "What your committed time goes to". The middle
	 * layer of the timeline, between "a nine-hour workday" and "the task I am
	 * doing at 11am": it only SUBDIVIDES hours already committed, and its days can
	 * narrow the commitment's own but never widen them (docs/PROJECTS.md). Where
	 * this and a project's own daily time describe the same project, this is the
	 * finer statement and wins on the days it covers.
	 *
	 * **Declared, persisted and editable, but not yet read by the fill.**
	 * `capacityFill` does not act on a split (docs/PROJECTS.md, "Time slices"), so
	 * no surface here promises a mechanism — someone who declares one and watches
	 * nothing change has been misled by our silence rather than by a bug.
	 *
	 * The internal words ("slice", "container", "target") appear nowhere in the
	 * interface.
	 */
	import type { OnboardingProfile, TimeSlice, TimeSliceTarget } from '@pendi/types';
	import { formatDuration, NatureTag, Weekday } from '@pendi/types';
	import { z } from 'zod';
	import { onMount, untrack } from 'svelte';
	import { superForm, defaults, setError } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { CalendarClock, Pencil, Plus, X } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import * as Select from '@pendi/ui/select';
	import ConfirmDialog from '@pendi/ui/confirm-dialog';
	import DurationField from '@pendi/ui/duration-field';
	import EmptyState from '@pendi/ui/empty-state';
	import Notice from '@pendi/ui/notice';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import WeekdayPicker from '@pendi/ui/weekday-picker';
	import { api } from '$lib/api.js';
	import { errorMessage } from '$lib/error-message.js';
	import { projectsData } from '$lib/projects-data.svelte.js';
	import LifeSection from '$lib/components/life-section.svelte';
	import { DAY_LABEL } from '$lib/components/projects/cadence-copy.js';
	import {
		MinutesPerDayField,
		SliceLabelField,
		sliceBody,
		sliceDays
	} from './time-slice-payload.js';

	let { profile = null }: { profile?: OnboardingProfile | null } = $props();

	let sectionOpen = $state(false);
	let loaded = $state(false);
	let slices = $state<TimeSlice[]>([]);

	const commitments = $derived(profile?.commitments ?? []);
	const commitmentById = $derived(new Map(commitments.map((c) => [c.id, c])));
	const projectById = $derived(
		new Map(projectsData.items.map((li) => [li.project.id, li.project]))
	);

	onMount(() => {
		void load();
		void projectsData.ensureLoaded();
	});
	async function load() {
		try {
			slices = await api.getTimeSlices();
		} catch {
			/* nothing declared is the honest empty state */
		} finally {
			loaded = true;
		}
	}

	/** Only commitments are offered as somewhere to split. A pursuit can hold one
	 *  too, but a pursuit's time is already what it is for. */
	const mine = $derived(
		slices
			.filter((s) => !s.archived && s.container.kind === 'commitment')
			.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
	);
	const nameOfTarget = (t: TimeSliceTarget): string => {
		if (t.kind === 'open') return t.label;
		if (t.kind === 'project') return projectById.get(t.id)?.title ?? 'A project';
		return 'Something you keep';
	};
	const insideOf = (id: string) => commitmentById.get(id)?.label ?? 'a commitment';
	/** Never raw day codes in front of a person. */
	const sayDays = (days: readonly string[]) => days.map((d) => DAY_LABEL[d] ?? d).join(', ');

	/** The CONTAINER's tags are the default, not a literal `obligation`: a
	 *  commitment can be social or leisure as well as owed, and `obligation` is
	 *  the single tag that satisfies `mayShowTally` — inventing one hands out a
	 *  key to a counter nobody agreed to. */
	const naturesOfCommitment = (id: string): NatureTag[] => {
		const declared = commitmentById.get(id)?.natures;
		return declared?.length ? [...declared] : ['obligation'];
	};

	const ALL_DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
	/** `obligation` is deliberately NOT labelled "owed to someone": the type means
	 *  owed to self, career or family too, and someone who owes it to themselves
	 *  would read the narrower label as not applying and untick the one tag that
	 *  drives the obligated-budget ceiling. */
	const NATURES: { v: NatureTag; l: string }[] = [
		{ v: 'obligation', l: 'Owed, even to yourself' },
		{ v: 'personal', l: 'For me' },
		{ v: 'social', l: 'With people' },
		{ v: 'leisure', l: 'Restorative' }
	];

	let editorOpen = $state(false);
	let editing = $state<TimeSlice | null>(null);
	let confirmRow = $state<TimeSlice | null>(null);
	let confirmOpen = $state(false);

	/**
	 * The form's own FLAT schema. `Create`/`UpdateTimeSliceRequest` — the contract
	 * this form and the LLM tool both speak — carries a discriminated `target`, a
	 * shape no set of flat controls can bind to, so the controls are collected
	 * flatly here and `sliceBody` assembles the union on submit (the
	 * `hangout-form` pattern). Every bound is read off the request rather than
	 * restated, so the server can refuse nothing a field did not already say.
	 */
	const SliceForm = z
		.object({
			inside: z.string().min(1, 'Pick which commitment this time comes out of.'),
			for: z.enum(['open', 'project']),
			// Bounded by the schema rather than by a `maxlength` on the input, which
			// would cut a pasted name off and say nothing.
			label: SliceLabelField,
			project: z.string(),
			// `Stepper`'s clamp is pure min/max and rounds nothing, so a typed `37.5`
			// reaches this schema on every path there is, blurred or not.
			minutesPerDay: MinutesPerDayField,
			days: z.array(Weekday),
			natures: z.array(NatureTag)
		})
		.superRefine((v, ctx) => {
			// The name IS the target for an `open` split (`TimeSliceTarget` requires
			// it), and a project arm with no project has nothing to point at.
			if (v.for === 'open' && !v.label) {
				ctx.addIssue({
					code: 'custom',
					path: ['label'],
					message: 'Give this stretch a name — it is what you will see on the timeline.'
				});
			}
			if (v.for === 'project' && !v.project) {
				ctx.addIssue({
					code: 'custom',
					path: ['project'],
					message: 'Pick which project this time goes to.'
				});
			}
		});

	const blankDraft = (): z.infer<typeof SliceForm> => ({
		inside: '',
		for: 'open',
		label: '',
		project: '',
		minutesPerDay: 60,
		days: [],
		natures: ['obligation']
	});

	const form = superForm(defaults(blankDraft(), zod4(SliceForm)), {
		SPA: true,
		dataType: 'json',
		resetForm: false,
		validators: zod4Client(SliceForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			const d = f.data;
			const target = editing;
			const days = sliceDays(d.days, target != null);
			try {
				// Split, rather than one body handed to both calls, so the COMPILER
				// proves `null` never reaches create (whose `days` is not nullable —
				// there is nothing there to erase). `!== undefined` and never
				// truthiness: `null` IS the payload that clears the day narrowing, so a
				// truthy check would silently make the clear a no-op.
				if (target) {
					await api.updateTimeSlice(target.id, {
						...sliceBody(d),
						...(days !== undefined ? { days } : {})
					});
				} else {
					await api.createTimeSlice({ ...sliceBody(d), ...(days ? { days } : {}) });
				}
				editorOpen = false;
				await load();
			} catch (e) {
				setError(f, errorMessage(e, "Couldn't save that just now."));
			}
		}
	});
	const { form: formData, enhance, submitting, errors, reset } = form;

	const insideLabel = $derived(commitmentById.get($formData.inside)?.label ?? 'Pick one');
	const projectLabel = $derived(projectById.get($formData.project)?.title ?? 'Pick one');
	/** The commitment's own days — the ceiling this narrows inside. */
	const allowedDays = $derived(commitmentById.get($formData.inside)?.days ?? []);
	/** No `allowedDays.length` short-circuit: a commitment with no days runs on no
	 *  days, so there is nothing to narrow and every button must be dead — the one
	 *  case where widening is easiest. */
	const disabledDays = $derived(ALL_DAYS.filter((d) => !allowedDays.includes(d)));
	/**
	 * Reconcile the picked days against the container whenever it changes.
	 * `WeekdayPicker`'s `disabled` blocks TOGGLING, not selection, so a day left
	 * over from a previous commitment stays selected with no control in the form
	 * able to turn it off.
	 */
	$effect(() => {
		const allowed = allowedDays;
		untrack(() => {
			const next = $formData.days.filter((d) => (allowed as readonly string[]).includes(d));
			if (next.length !== $formData.days.length) $formData.days = next;
		});
	});
	/** Whose time it is follows the container until the person says otherwise.
	 *
	 *  Guarded by a DIRTY FLAG rather than by "is this the original container?" —
	 *  switching Inside A → B → A makes that condition true again on the way back,
	 *  so the reseed declines and the form keeps B's tags while reading "Inside:
	 *  A". Only the toggle knows about a hand-edit, so only the toggle sets it.
	 *
	 *  Skipping a write that would change nothing is load-bearing: the container
	 *  and the tags are two fields of ONE store, so writing any part of
	 *  `$formData` invalidates the read of `$formData.inside` above and an
	 *  unconditional assignment re-runs this effect forever. (The day
	 *  reconciliation above is idempotent by its length check, for the same
	 *  reason.) */
	let naturesTouched = $state(false);
	$effect(() => {
		const id = $formData.inside;
		untrack(() => {
			if (naturesTouched) return;
			const next = naturesOfCommitment(id);
			const cur = $formData.natures;
			if (next.length === cur.length && next.every((n, i) => n === cur[i])) return;
			$formData.natures = next;
		});
	});
	/** This and the project's own daily time are the same number from two
	 *  directions, and only one of them is ever used. */
	const projectHasBudget = $derived(
		$formData.for === 'project'
			? (projectById.get($formData.project)?.dailyBudgetMin ?? null)
			: null
	);

	function openCreate() {
		editing = null;
		const inside = commitments[0]?.id ?? '';
		reset({
			data: {
				...blankDraft(),
				inside,
				project: projectsData.items[0]?.project.id ?? '',
				natures: naturesOfCommitment(inside)
			}
		});
		naturesTouched = false;
		editorOpen = true;
		sectionOpen = true;
	}
	function openEdit(row: TimeSlice) {
		editing = row;
		reset({
			data: {
				inside: row.container.id,
				for: row.target.kind === 'project' ? 'project' : 'open',
				label: row.target.kind === 'open' ? row.target.label : (row.label ?? ''),
				project: row.target.kind === 'project' ? row.target.id : '',
				minutesPerDay: row.minutesPerDay,
				days: row.days ? [...row.days] : [],
				// Tags on the row are an earlier hand-edit and the reseed must not
				// overwrite them; a row without any is still following its container.
				// A CLEARED set (`[]`) reseeds and so looks identical to a
				// never-overridden one, which is the correct reading of `[]` and
				// behaves the same either way.
				natures: row.natures?.length ? [...row.natures] : naturesOfCommitment(row.container.id)
			}
		});
		naturesTouched = !!row.natures?.length;
		editorOpen = true;
	}

	function askRemove(row: TimeSlice) {
		confirmRow = row;
		confirmOpen = true;
	}
	async function remove() {
		const row = confirmRow;
		if (!row) return;
		confirmRow = null;
		try {
			await api.deleteTimeSlice(row.id);
			await load();
		} catch {
			toast.error("Couldn't remove that just now.");
		}
	}
</script>

<LifeSection
	icon={CalendarClock}
	title="What your committed time goes to"
	subtitle="Hours you already gave, and what you mean them for. Nothing new is added to your day."
	count={mine.length || undefined}
	bind:open={sectionOpen}
>
	{#snippet actions()}
		<Button
			variant="outline"
			size="sm"
			class="h-8 text-xs"
			onclick={openCreate}
			disabled={!commitments.length}
		>
			<Plus class="size-3.5" /> Add
		</Button>
	{/snippet}

	{#if !loaded}
		<div class="h-16 animate-pulse rounded-xl bg-muted" aria-hidden="true"></div>
	{:else if !commitments.length}
		<EmptyState
			icon={CalendarClock}
			title="Nothing committed yet."
			description="Add a commitment above and you can say what happens inside it."
		/>
	{:else}
		<!-- ABOVE the empty/populated branch, so a first-run person meets the
		     caveat with the invitation rather than after already entering
		     something. Says what IS true before what is not. -->
		<Notice>
			<p class="text-xs text-muted-foreground">
				Saved, and yours to edit. Pendi does not divide your day by these yet, so nothing here is
				taking time from it.
			</p>
		</Notice>
		{#if !mine.length}
			<EmptyState
				icon={CalendarClock}
				title="Four hours on one thing, two on another?"
				description="Say how a committed stretch actually breaks down, and keep the record in one place."
			>
				<Button size="sm" onclick={openCreate}>Split some time</Button>
			</EmptyState>
		{:else}
			<ul class="mt-3 space-y-1">
				{#each mine as row (row.id)}
					<li class="group flex min-h-11 items-center gap-2.5 rounded-lg px-1 hover:bg-muted/40">
						<span class="min-w-0 flex-1">
							<span class="block truncate text-sm">{nameOfTarget(row.target)}</span>
							<span class="block truncate text-[11px] text-muted-foreground">
								{formatDuration(row.minutesPerDay)} inside {insideOf(row.container.id)}
								{#if row.days?.length}&nbsp;· {sayDays(row.days)}{/if}
							</span>
						</span>
						<button
							type="button"
							class="shrink-0 rounded-md p-1.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100 hover:bg-muted focus-visible:opacity-100"
							aria-label="Edit {nameOfTarget(row.target)}"
							onclick={() => openEdit(row)}
						>
							<Pencil class="size-3.5" />
						</button>
						<button
							type="button"
							class="shrink-0 rounded-md p-1.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100 hover:bg-muted hover:text-destructive focus-visible:opacity-100"
							aria-label="Remove {nameOfTarget(row.target)}"
							onclick={() => askRemove(row)}
						>
							<X class="size-3.5" />
						</button>
					</li>
				{/each}
			</ul>
		{/if}
	{/if}
</LifeSection>

<ResponsiveModal
	bind:open={editorOpen}
	title={editing ? 'Edit this' : 'Split some committed time'}
	description="A part of hours you have already given, not extra time on top of them."
>
	<form method="POST" use:enhance class="space-y-4">
		<!-- Repeated on purpose: `+ Add` lives in the section's COLLAPSED header,
		     so this modal opens on the first-run path without the shelf's own
		     notice ever having been on screen. -->
		<Notice>
			<p class="text-xs text-muted-foreground">
				Pendi does not divide your day by these yet, so nothing you set here is taking time from it.
			</p>
		</Notice>
		<Form.Field {form} name="inside">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label class="text-xs text-muted-foreground">Inside</Form.Label>
					<Select.Root type="single" bind:value={$formData.inside} name={props.name}>
						<Select.Trigger {...props} class="w-full min-w-0" aria-label="Inside which commitment">
							<span class="truncate">{insideLabel}</span>
						</Select.Trigger>
						<Select.Content>
							{#each commitments as c (c.id)}
								<Select.Item value={c.id} label={c.label} />
							{/each}
						</Select.Content>
					</Select.Root>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>

		<fieldset class="space-y-1.5">
			<legend class="text-xs text-muted-foreground">What for</legend>
			<div class="flex gap-2">
				<Button
					type="button"
					variant={$formData.for === 'open' ? 'secondary' : 'outline'}
					size="sm"
					class="h-8 flex-1 text-xs"
					aria-pressed={$formData.for === 'open'}
					onclick={() => ($formData.for = 'open')}
				>
					Just a kind of work
				</Button>
				<Button
					type="button"
					variant={$formData.for === 'project' ? 'secondary' : 'outline'}
					size="sm"
					class="h-8 flex-1 text-xs"
					aria-pressed={$formData.for === 'project'}
					disabled={!projectsData.items.length}
					onclick={() => ($formData.for = 'project')}
				>
					A project
				</Button>
			</div>
		</fieldset>

		{#if $formData.for === 'open'}
			<Form.Field {form} name="label">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-xs text-muted-foreground">Call it</Form.Label>
						<Input {...props} bind:value={$formData.label} placeholder="Marketing" />
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
		{:else}
			<Form.Field {form} name="project">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-xs text-muted-foreground">Which project</Form.Label>
						<Select.Root type="single" bind:value={$formData.project} name={props.name}>
							<Select.Trigger {...props} class="w-full min-w-0" aria-label="Which project">
								<span class="truncate">{projectLabel}</span>
							</Select.Trigger>
							<Select.Content>
								{#each projectsData.items as li (li.project.id)}
									<Select.Item value={li.project.id} label={li.project.title} />
								{/each}
							</Select.Content>
						</Select.Root>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
		{/if}

		<Form.Field {form} name="minutesPerDay">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label class="text-xs text-muted-foreground">How long, each day it runs</Form.Label>
					<DurationField
						id={props.id}
						name={props.name}
						bind:value={$formData.minutesPerDay}
						min={5}
						max={1440}
						step={15}
						aria-label="How long"
					/>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
			{#if projectHasBudget != null && $formData.minutesPerDay != null}
				<!-- Conditional, never present tense: two numbers for one thing is a
				     real question, but neither is read yet, so claiming one is in force
				     today would be worse than saying nothing. -->
				<p class="text-xs text-muted-foreground">
					This project already asks for {formatDuration(projectHasBudget)} a day on its own. On the days
					you pick below, the {formatDuration($formData.minutesPerDay)} you set here is the one that would
					count.
				</p>
			{/if}
		</Form.Field>

		{#if $formData.for === 'open'}
			<fieldset class="space-y-1.5">
				<legend class="text-xs text-muted-foreground">Whose time this is</legend>
				<div class="flex flex-wrap gap-1.5">
					{#each NATURES as n (n.v)}
						{@const on = $formData.natures.includes(n.v)}
						<button
							type="button"
							class="rounded-full border px-3 py-1.5 text-xs transition-colors {on
								? 'border-primary/50 bg-primary/10 text-foreground'
								: 'text-muted-foreground hover:bg-muted/40'}"
							aria-pressed={on}
							onclick={() => {
								naturesTouched = true;
								$formData.natures = on
									? $formData.natures.filter((v) => v !== n.v)
									: [...$formData.natures, n.v];
							}}
						>
							{n.l}
						</button>
					{/each}
				</div>
				<p class="text-xs text-muted-foreground">
					Taken from the commitment to start with. Change it if this stretch is a different sort of
					time.
				</p>
			</fieldset>
		{/if}

		<div class="space-y-1">
			<span class="text-xs text-muted-foreground">Which days (optional)</span>
			<!-- Not `bind:`: the picker speaks plain day codes, so the narrowing to
			     `Weekday[]` happens here rather than by widening the form's own
			     field to `string[]`. -->
			<WeekdayPicker
				value={$formData.days}
				onValueChange={(v) => ($formData.days = v as Weekday[])}
				disabled={disabledDays}
				aria-label="Which days"
			/>
			{#if !allowedDays.length}
				<p class="text-xs text-muted-foreground">
					This commitment has no days set yet, so there is nothing to narrow.
				</p>
			{:else}
				<p class="text-xs text-muted-foreground">
					Leave it blank for every day the commitment runs ({sayDays(allowedDays)}). You can only
					narrow it, never widen it.
				</p>
			{/if}
		</div>

		{#if $errors._errors?.length}
			<p class="text-sm font-medium text-destructive">{$errors._errors[0]}</p>
		{/if}
		<div class="flex justify-end">
			<!-- Live except while saving: a missing name or project is answered by a
			     sentence under the field, never by a dead button. -->
			<Form.Button disabled={$submitting}>{editing ? 'Save' : 'Add it'}</Form.Button>
		</div>
	</form>
</ResponsiveModal>

{#if confirmRow}
	<ConfirmDialog
		bind:open={confirmOpen}
		destructive
		title={`Remove "${nameOfTarget(confirmRow.target)}" from this commitment?`}
		description="The split goes for good. The commitment keeps all its hours; they just stop being spoken for."
		confirmLabel="Remove"
		cancelLabel="Keep it"
		onConfirm={remove}
	/>
{/if}
