<script lang="ts">
	/**
	 * Life › You › Your world — "What your committed time goes to".
	 *
	 * The middle layer of the timeline, between "a nine-hour workday" and "the
	 * task I am doing at 11am". A person has already given those hours; this is
	 * where they say what happens inside them.
	 *
	 * **Net-zero on the calendar by construction.** Nothing declared here invents
	 * an evening hour for work someone is already sitting in a building for: it
	 * only subdivides time they already committed, and the days it runs can narrow
	 * the commitment's own days but never widen them (docs/PROJECTS.md).
	 *
	 * Where this and a project's own daily time describe the same project, **this
	 * is the finer statement and wins on the days it covers** — so the form says
	 * that out loud rather than letting someone set two numbers and wonder which
	 * one the plan used.
	 *
	 * **NOT IMPLEMENTED in the fill, and the interface says so.** Splits are
	 * declared, persisted and editable here, but `capacityFill` does not read one
	 * yet (docs/PROJECTS.md, "Time slices"). Every present-tense promise that the
	 * plan follows these was removed and replaced with one quiet `Notice`: someone
	 * who declares a split and watches nothing change has been misled by our
	 * silence, not by a bug. Same standing, and the same treatment, as cadences.
	 *
	 * The `Notice` sits ABOVE the empty/populated branch, and the modal's own
	 * description promises no mechanism either — because the failure mode worth
	 * avoiding is not an unqualified list, it is an unqualified FORM. Guarding
	 * only the list left a first-run person reading the invitation and filling
	 * the fields with no caveat anywhere, meeting the retraction only after they
	 * had already spent the effort. Promise at the point of commitment and
	 * correction afterwards is the worst of the available orders.
	 *
	 * The internal words for all of this ("slice", "container", "target") appear
	 * nowhere in the interface.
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

	/** Only commitments are offered as somewhere to split: a pursuit can hold one
	 *  too, but a pursuit's time is already what it is for, so the question only
	 *  reads as a question on committed hours. */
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

	/** Whose time this is, and what character it has.
	 *
	 *  The container is the default, NOT a literal `obligation`. A commitment can
	 *  be social and leisure as well as owed (the weekly team dinner, a standing
	 *  volunteer shift), and stamping a split inside one as bare `obligation`
	 *  would throw away tags the person themselves declared. That is not a
	 *  harmless simplification: `obligation` is the single tag that satisfies
	 *  `mayShowTally`, so an invented one is a key to a counter nobody agreed to.
	 *  Inherited here and editable below, exactly as the type describes. */
	const naturesOfCommitment = (id: string): NatureTag[] => {
		const declared = commitmentById.get(id)?.natures;
		return declared?.length ? [...declared] : ['obligation'];
	};

	const ALL_DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
	/** Labels are the type's own comments in plain English. `obligation` is
	 *  deliberately NOT "owed to someone": the type says "owed — to self, career,
	 *  family", and someone who owes it to themselves would read the narrower
	 *  label as not applying and untick it — losing the one tag that drives the
	 *  obligated-budget ceiling. */
	const NATURES: { v: NatureTag; l: string }[] = [
		{ v: 'obligation', l: 'Owed, even to yourself' },
		{ v: 'personal', l: 'For me' },
		{ v: 'social', l: 'With people' },
		{ v: 'leisure', l: 'Restorative' }
	];

	// ── The form ────────────────────────────────────────────────────────────
	let editorOpen = $state(false);
	let editing = $state<TimeSlice | null>(null);
	let confirmRow = $state<TimeSlice | null>(null);
	let confirmOpen = $state(false);

	/**
	 * The form's own flat schema.
	 *
	 * `CreateTimeSliceRequest`/`UpdateTimeSliceRequest` are the contract this
	 * form and the LLM tool both have to speak, and its `target` is a
	 * discriminated union — a shape no set of flat controls can bind to. So the
	 * controls are collected flatly here and the union is assembled on submit by
	 * `sliceBody` (the `hangout-form` pattern), with every bound taken from the
	 * request — the name's read straight off it — so the server can refuse
	 * nothing the field did not already say.
	 *
	 * What this replaces is a `valid` derived driving a disabled button: an empty
	 * name, or a project arm with no project, left the only control in the form
	 * dead and unexplained. The comment above `$effect` records where that ends
	 * up — "the save was correctly rejected by the server and no control in the
	 * form could undo it".
	 */
	const SliceForm = z
		.object({
			inside: z.string().min(1, 'Pick which commitment this time comes out of.'),
			for: z.enum(['open', 'project']),
			// Bounded by the schema rather than by a `maxlength` on the input: an
			// attribute silently cuts a pasted name off and says nothing, which is
			// the same quiet discarding this sweep exists to remove. The ceiling is
			// read off `TimeSliceTarget` in `time-slice-payload`, never restated.
			label: SliceLabelField,
			project: z.string(),
			// Bounds AND their sentences in `time-slice-payload`, where a test can
			// read them — including the whole-minutes one. `Stepper`'s clamp is pure
			// min/max and rounds nothing, so a typed `37.5` reaches this schema on
			// every path there is, blurred or not.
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
				// Split, rather than one body handed to both calls, so the compiler is
				// what proves `null` never reaches CREATE (whose `days` is not nullable —
				// there is nothing there to erase). `!== undefined` and never
				// truthiness: `null` IS the payload that clears the day narrowing, and a
				// truthy check would drop it on the floor and make the clear a no-op.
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
				// In the form, where the fields are, and carrying the server's own
				// reason when it wrote one.
				setError(f, errorMessage(e, "Couldn't save that just now."));
			}
		}
	});
	const { form: formData, enhance, submitting, errors, reset } = form;

	const insideLabel = $derived(commitmentById.get($formData.inside)?.label ?? 'Pick one');
	const projectLabel = $derived(projectById.get($formData.project)?.title ?? 'Pick one');
	/** The commitment's own days. Anything outside them cannot be chosen, because
	 *  this narrows and never widens. */
	const allowedDays = $derived(commitmentById.get($formData.inside)?.days ?? []);
	/** No short-circuit on an empty container: a commitment with no days runs on
	 *  no days, so there is nothing to narrow and every button must be dead —
	 *  the old `allowedDays.length > 0` guard disabled nothing in exactly that
	 *  case, which is the one where widening is easiest. */
	const disabledDays = $derived(ALL_DAYS.filter((d) => !allowedDays.includes(d)));
	/**
	 * Reconcile the picked days against the container whenever it changes.
	 *
	 * `WeekdayPicker`'s `disabled` blocks TOGGLING, not selection, so a day left
	 * over from a previous commitment stays selected and can no longer be turned
	 * off. Editing a slice and switching `Inside` used to leave every day the new
	 * commitment does not run selected-and-disabled: the save was correctly
	 * rejected by the server and no control in the form could undo it.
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
	 *  Guarded by a DIRTY FLAG, not by "is this the original container?". The
	 *  latter asked the wrong question: switching Inside A → B → A made the
	 *  condition true again on the way back, so the reseed declined and the form
	 *  kept B's tags while reading "Inside: A". The question the guard means to
	 *  ask is whether the person has hand-edited these, which only the toggle
	 *  knows, so only the toggle sets it.
	 *
	 *  The write is skipped when it would change nothing, and that is load-bearing
	 *  now that the container and the tags are two fields of ONE store: writing
	 *  any part of `$formData` invalidates the read of `$formData.inside` above,
	 *  so an unconditional assignment of a freshly-built array would re-run this
	 *  effect forever. Comparing first makes it idempotent, which is what stops
	 *  it. (The day reconciliation above is already idempotent by its length
	 *  check, for the same reason.) */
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
	/** Said out loud in the form: this and the project's own daily time are the
	 *  same number from two directions, and only one of them is used. */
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
				// A row carrying its own tags is a hand-edit made earlier, so the reseed
				// must not overwrite it when the container changes. A row without them is
				// still following its container, and should keep following.
				//
				// A CLEARED set (`[]` on the row) is not visibly distinguishable here:
				// this reseeds from the container, so the chips light up again. That is
				// the correct READING of `[]` — it does follow the container now — but
				// it means the stored state and the never-overridden state look the
				// same in the form. They behave the same too, so nothing is lost; what
				// matters is that the save no longer silently keeps tags the person
				// removed (see `sliceBody`).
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
		<!-- ABOVE the empty/populated branch, not inside the populated one — which
		     is where the sibling surface (recurring work) puts it, and the reason
		     matters. Guarding only the list meant a first-run person met the
		     invitation and the form with no caveat anywhere, and read the
		     retraction only after they had already entered something. The promise
		     at the moment of commitment and the correction afterwards is the worst
		     of the available orders.
		     Says what IS true before what is not: the record is kept and will be
		     used, which is why spending a minute on it is worth it. "Kept here for
		     now" alone is a shrug. -->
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
		<!-- Repeated inside the form on purpose. `+ Add` lives in the section's
		     COLLAPSED header, so this modal can be opened without the shelf's own
		     notice ever having been on screen — which is precisely the first-run
		     path, and the one where reading it matters most. -->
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
				<!-- Conditional, not present tense. Naming a winner is right — two
				     numbers for the same thing is a real question a person will ask —
				     but claiming one of them is in force today would be worse than
				     saying nothing, because neither is read yet. -->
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
			<!-- Not `bind:`: the picker speaks plain day codes and the form field is
			     `Weekday[]`, so the narrowing happens here rather than by widening
			     the form's own type to `string[]`. -->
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
			<!-- Live except while saving. A missing name or project is answered with
			     a sentence under the field it belongs to, never with a button that
			     will not say what is wrong with it. -->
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
