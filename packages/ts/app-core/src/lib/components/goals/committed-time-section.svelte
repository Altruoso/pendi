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
	import type {
		NatureTag,
		OnboardingProfile,
		TimeSlice,
		TimeSliceTarget,
		Weekday
	} from '@pendi/types';
	import { formatDuration } from '@pendi/types';
	import { onMount, untrack } from 'svelte';
	import { CalendarClock, Pencil, Plus, X } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import * as Select from '@pendi/ui/select';
	import ConfirmDialog from '@pendi/ui/confirm-dialog';
	import DurationField from '@pendi/ui/duration-field';
	import EmptyState from '@pendi/ui/empty-state';
	import Notice from '@pendi/ui/notice';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import WeekdayPicker from '@pendi/ui/weekday-picker';
	import { api } from '$lib/api.js';
	import { projectsData } from '$lib/projects-data.svelte.js';
	import LifeSection from '$lib/components/life-section.svelte';
	import { DAY_LABEL } from '$lib/components/projects/cadence-copy.js';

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
	let draftInside = $state('');
	let draftFor = $state<'open' | 'project'>('open');
	let draftLabel = $state('');
	let draftProject = $state('');
	let draftMinutes = $state<number | undefined>(60);
	let draftDays = $state<string[]>([]);
	let draftNatures = $state<NatureTag[]>(['obligation']);
	let saving = $state(false);
	let confirmRow = $state<TimeSlice | null>(null);
	let confirmOpen = $state(false);

	const insideLabel = $derived(commitmentById.get(draftInside)?.label ?? 'Pick one');
	const projectLabel = $derived(projectById.get(draftProject)?.title ?? 'Pick one');
	/** The commitment's own days. Anything outside them cannot be chosen, because
	 *  this narrows and never widens. */
	const allowedDays = $derived(commitmentById.get(draftInside)?.days ?? []);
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
			const next = draftDays.filter((d) => (allowed as readonly string[]).includes(d));
			if (next.length !== draftDays.length) draftDays = next;
		});
	});
	/** Whose time it is follows the container until the person says otherwise.
	 *
	 *  Guarded by a DIRTY FLAG, not by "is this the original container?". The
	 *  latter asked the wrong question: switching Inside A → B → A made the
	 *  condition true again on the way back, so the reseed declined and the form
	 *  kept B's tags while reading "Inside: A". The question the guard means to
	 *  ask is whether the person has hand-edited these, which only the toggle
	 *  knows, so only the toggle sets it. */
	let naturesTouched = $state(false);
	$effect(() => {
		const id = draftInside;
		untrack(() => {
			if (naturesTouched) return;
			draftNatures = naturesOfCommitment(id);
		});
	});
	/** Said out loud in the form: this and the project's own daily time are the
	 *  same number from two directions, and only one of them is used. */
	const projectHasBudget = $derived(
		draftFor === 'project' ? (projectById.get(draftProject)?.dailyBudgetMin ?? null) : null
	);
	const valid = $derived(
		!!draftInside && !!draftMinutes && (draftFor === 'open' ? !!draftLabel.trim() : !!draftProject)
	);

	function openCreate() {
		editing = null;
		draftInside = commitments[0]?.id ?? '';
		draftFor = 'open';
		draftLabel = '';
		draftProject = projectsData.items[0]?.project.id ?? '';
		draftMinutes = 60;
		draftDays = [];
		draftNatures = naturesOfCommitment(draftInside);
		naturesTouched = false;
		editorOpen = true;
		sectionOpen = true;
	}
	function openEdit(row: TimeSlice) {
		editing = row;
		draftInside = row.container.id;
		draftFor = row.target.kind === 'project' ? 'project' : 'open';
		draftLabel = row.target.kind === 'open' ? row.target.label : (row.label ?? '');
		draftProject = row.target.kind === 'project' ? row.target.id : '';
		draftMinutes = row.minutesPerDay;
		draftDays = row.days ? [...row.days] : [];
		// A row carrying its own tags is a hand-edit made earlier, so the reseed
		// must not overwrite it when the container changes. A row without them is
		// still following its container, and should keep following.
		draftNatures = row.natures?.length ? [...row.natures] : naturesOfCommitment(row.container.id);
		naturesTouched = !!row.natures?.length;
		editorOpen = true;
	}

	/**
	 * What to send for `days`, given "nothing picked" means "every day it runs".
	 *
	 * On CREATE that is simply unset, which is also the better row: an unset
	 * slice keeps following the commitment if its own days change later.
	 *
	 * On an existing row it is an explicit `null`. `UpdateTimeSliceRequest.days`
	 * is nullable precisely so a merge can reach "unset" from a narrowed state —
	 * an `undefined` does not survive JSON, so it would leave the stored days
	 * outliving the person who cleared them. This once wrote the commitment's
	 * full day set instead, which says the same thing TODAY and a different thing
	 * tomorrow: it freezes the current answer, so the same gesture produced a
	 * following row on create and a frozen one on edit. One gesture, one row.
	 */
	function daysPayload(): Weekday[] | null | undefined {
		if (draftDays.length) return draftDays as Weekday[];
		return editing ? null : undefined;
	}

	async function save() {
		if (!valid || !draftMinutes || saving) return;
		saving = true;
		try {
			const target: TimeSliceTarget =
				draftFor === 'open'
					? { kind: 'open', label: draftLabel.trim() }
					: { kind: 'project', id: draftProject };
			const days = daysPayload();
			const common = {
				container: { kind: 'commitment' as const, id: draftInside },
				target,
				minutesPerDay: draftMinutes,
				// Sent even when EMPTY, and that is the point. Gating on
				// `draftNatures.length` made unticking every tag unsaveable: the key
				// dropped out, the merge kept the old set, and the person's clearing
				// gesture did nothing. `natures` is a plain array here (not the
				// transforming `NatureTags`), and every consumer guards with
				// `?.length`, so `[]` reads identically to absent — "no override,
				// follow the container".
				//
				// Note the clear is not visibly distinguishable on reopen: `openEdit`
				// reseeds from the container, so the chips light up again. That is the
				// correct READING of `[]` (it does follow the container now), but it
				// means the stored state and the never-overridden state look the same
				// in the form. They behave the same too, so nothing is lost — the
				// point of the change is that the save no longer silently keeps tags
				// the person just removed.
				//
				// Only an `open` split carries its own tags: it has no entity behind
				// it to inherit from. A project target keeps the register declared on
				// the project, and sending anything here would silently override it.
				...(draftFor === 'open' ? { natures: draftNatures } : {})
			};
			// Split, rather than one body handed to both calls, so the compiler is
			// what proves `null` never reaches CREATE (whose `days` is not nullable —
			// there is nothing there to erase). `!== undefined` and never
			// truthiness: `null` IS the payload that clears the day narrowing, and a
			// truthy check would drop it on the floor and make the clear a no-op.
			if (editing) {
				await api.updateTimeSlice(editing.id, {
					...common,
					...(days !== undefined ? { days } : {})
				});
			} else {
				await api.createTimeSlice({ ...common, ...(days ? { days } : {}) });
			}
			editorOpen = false;
			await load();
		} catch (e) {
			toast.error("Couldn't save that just now.", {
				description: e instanceof Error ? e.message : undefined
			});
		} finally {
			saving = false;
		}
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
	<div class="space-y-4">
		<!-- Repeated inside the form on purpose. `+ Add` lives in the section's
		     COLLAPSED header, so this modal can be opened without the shelf's own
		     notice ever having been on screen — which is precisely the first-run
		     path, and the one where reading it matters most. -->
		<Notice>
			<p class="text-xs text-muted-foreground">
				Pendi does not divide your day by these yet, so nothing you set here is taking time from it.
			</p>
		</Notice>
		<div class="space-y-1">
			<span class="text-xs text-muted-foreground">Inside</span>
			<Select.Root type="single" bind:value={draftInside}>
				<Select.Trigger class="w-full min-w-0" aria-label="Inside which commitment">
					<span class="truncate">{insideLabel}</span>
				</Select.Trigger>
				<Select.Content>
					{#each commitments as c (c.id)}
						<Select.Item value={c.id} label={c.label} />
					{/each}
				</Select.Content>
			</Select.Root>
		</div>

		<fieldset class="space-y-1.5">
			<legend class="text-xs text-muted-foreground">What for</legend>
			<div class="flex gap-2">
				<Button
					variant={draftFor === 'open' ? 'secondary' : 'outline'}
					size="sm"
					class="h-8 flex-1 text-xs"
					aria-pressed={draftFor === 'open'}
					onclick={() => (draftFor = 'open')}
				>
					Just a kind of work
				</Button>
				<Button
					variant={draftFor === 'project' ? 'secondary' : 'outline'}
					size="sm"
					class="h-8 flex-1 text-xs"
					aria-pressed={draftFor === 'project'}
					disabled={!projectsData.items.length}
					onclick={() => (draftFor = 'project')}
				>
					A project
				</Button>
			</div>
		</fieldset>

		{#if draftFor === 'open'}
			<div class="space-y-1">
				<label class="text-xs text-muted-foreground" for="split-label">Call it</label>
				<Input id="split-label" bind:value={draftLabel} maxlength={80} placeholder="Marketing" />
			</div>
		{:else}
			<div class="space-y-1">
				<span class="text-xs text-muted-foreground">Which project</span>
				<Select.Root type="single" bind:value={draftProject}>
					<Select.Trigger class="w-full min-w-0" aria-label="Which project">
						<span class="truncate">{projectLabel}</span>
					</Select.Trigger>
					<Select.Content>
						{#each projectsData.items as li (li.project.id)}
							<Select.Item value={li.project.id} label={li.project.title} />
						{/each}
					</Select.Content>
				</Select.Root>
			</div>
		{/if}

		<div class="space-y-1">
			<span class="text-xs text-muted-foreground">How long, each day it runs</span>
			<DurationField bind:value={draftMinutes} min={5} max={1440} step={15} aria-label="How long" />
			{#if projectHasBudget != null && draftMinutes != null}
				<!-- Conditional, not present tense. Naming a winner is right — two
				     numbers for the same thing is a real question a person will ask —
				     but claiming one of them is in force today would be worse than
				     saying nothing, because neither is read yet. -->
				<p class="text-xs text-muted-foreground">
					This project already asks for {formatDuration(projectHasBudget)} a day on its own. On the days
					you pick below, the {formatDuration(draftMinutes)} you set here is the one that would count.
				</p>
			{/if}
		</div>

		{#if draftFor === 'open'}
			<fieldset class="space-y-1.5">
				<legend class="text-xs text-muted-foreground">Whose time this is</legend>
				<div class="flex flex-wrap gap-1.5">
					{#each NATURES as n (n.v)}
						{@const on = draftNatures.includes(n.v)}
						<button
							type="button"
							class="rounded-full border px-3 py-1.5 text-xs transition-colors {on
								? 'border-primary/50 bg-primary/10 text-foreground'
								: 'text-muted-foreground hover:bg-muted/40'}"
							aria-pressed={on}
							onclick={() => {
								naturesTouched = true;
								draftNatures = on ? draftNatures.filter((v) => v !== n.v) : [...draftNatures, n.v];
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
			<WeekdayPicker bind:value={draftDays} disabled={disabledDays} aria-label="Which days" />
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

		<div class="flex justify-end">
			<Button onclick={save} disabled={!valid || saving}>{editing ? 'Save' : 'Add it'}</Button>
		</div>
	</div>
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
