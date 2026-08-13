<script lang="ts">
	/**
	 * Create/edit a project (docs/PROJECTS.md) — the manual form the
	 * create_project chat tool mirrors 1:1. Steps are managed on the project
	 * itself; this form owns the frame: what it is, when it's due, whose time
	 * it draws from, and how much of a day it may take.
	 */
	import {
		CreateProjectRequest,
		Weekday,
		type Commitment,
		type Goal,
		type NatureTag,
		type Project,
		type ProjectDetail,
		type ProjectPairTiming
	} from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { toast } from 'svelte-sonner';
	import { Sparkles, X, Plus } from '@lucide/svelte';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Form from '@pendi/ui/form';
	import * as Select from '@pendi/ui/select';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import { Button } from '@pendi/ui/button';
	import Notice from '@pendi/ui/notice';
	import { Input } from '@pendi/ui/input';
	import DateField from '@pendi/ui/date-field';
	import { Textarea } from '@pendi/ui/textarea';
	import { PendiAiError } from '@pendi/client';
	import { blockSlug, defaultPairTiming, natureDefaultsForCategory } from '@pendi/engine';
	import { api } from '$lib/api.js';
	import { errorMessage } from '$lib/error-message.js';
	import { EDITOR_ERROR } from './editor-copy.js';
	import { loadProfile } from '$lib/profile.js';
	import { COMMITMENT_LABEL } from '$lib/components/settings/labels.js';
	import { subscription } from '$lib/subscription.svelte.js';

	let {
		open = $bindable(false),
		project = null,
		onSaved
	}: {
		open?: boolean;
		/** null = create; a project = edit. */
		project?: Project | null;
		onSaved: (detail: ProjectDetail | null, updated: Project | null) => void;
	} = $props();

	const NATURES: { v: NatureTag; l: string; d: string }[] = [
		{ v: 'personal', l: 'For me', d: 'Draws from your own time' },
		{ v: 'social', l: 'With people', d: 'Counts as connection too' },
		{ v: 'obligation', l: 'An obligation', d: 'Sits under your obligations ceiling' },
		{ v: 'leisure', l: 'Leisure', d: 'Restorative play, wherever it lives' }
	];

	const BUDGETS: { v: string; l: string }[] = [
		{ v: 'unset', l: 'Let Pendi pace it' },
		{ v: '30', l: 'Half an hour a day' },
		{ v: '45', l: '45 minutes a day' },
		{ v: '60', l: 'About an hour a day' },
		{ v: '90', l: 'An hour and a half a day' },
		{ v: '120', l: 'Two hours a day' },
		{ v: '180', l: 'Three hours a day' }
	];

	const DAYS: { v: Weekday; l: string }[] = [
		{ v: 'MO', l: 'Mon' },
		{ v: 'TU', l: 'Tue' },
		{ v: 'WE', l: 'Wed' },
		{ v: 'TH', l: 'Thu' },
		{ v: 'FR', l: 'Fri' },
		{ v: 'SA', l: 'Sat' },
		{ v: 'SU', l: 'Sun' }
	];

	function seed() {
		return {
			title: project?.title ?? '',
			description: project?.description,
			targetDate: project?.targetDate,
			nature: project?.nature ?? (['obligation'] as NatureTag[]),
			dailyBudgetMin: project?.dailyBudgetMin,
			workingDays: project?.workingDays,
			commitment: project?.commitment,
			linkedGoalLabel: project?.linkedGoalLabel,
			steps: []
		};
	}

	const form = superForm(defaults(seed(), zod4(CreateProjectRequest)), {
		SPA: true,
		dataType: 'json',
		resetForm: false,
		validators: zod4Client(CreateProjectRequest),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			try {
				if (project) {
					const updated = await api.updateProject(project.id, {
						title: f.data.title,
						description: f.data.description ?? null,
						targetDate: f.data.targetDate ?? null,
						nature: f.data.nature,
						dailyBudgetMin: f.data.dailyBudgetMin ?? null,
						workingDays: f.data.workingDays ?? null,
						// null unpairs: the project goes back to drawing on free time.
						commitment: f.data.commitment ?? null,
						// null unlinks: sessions stop preferring the goal's block.
						linkedGoalLabel: f.data.linkedGoalLabel ?? null
					});
					onSaved(null, updated);
				} else {
					const detail = await api.createProject(f.data);
					onSaved(detail, null);
				}
				open = false;
			} catch (e) {
				// One sentence, not a title over a description: `errorMessage` always
				// returns a string, so a two-part toast would print the same save twice —
				// and the only thing the description ever actually held was the wire line,
				// `"Pendi API 403 Forbidden for /projects/p1: …"`. The server's own reason
				// ("Only the project owner can change this.") now takes the whole toast.
				toast.error(errorMessage(e, EDITOR_ERROR.saveProject));
			}
		}
	});
	const { form: formData, enhance, submitting, reset, errors, allErrors } = form;

	// Re-seed whenever the modal opens for a (different) project.
	let seededFor: string | null = null;
	$effect(() => {
		if (!open) {
			seededFor = null;
			return;
		}
		const key = project?.id ?? '__new__';
		if (seededFor === key) return;
		seededFor = key;
		reset({ data: seed() });
	});

	function toggleNature(v: NatureTag) {
		const cur = $formData.nature ?? [];
		const next = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
		$formData.nature = next.length ? next : ['personal'];
	}

	const budgetValue = $derived(String($formData.dailyBudgetMin ?? 'unset'));
	const budgetLabel = $derived(
		BUDGETS.find((b) => b.v === budgetValue)?.l ?? `${budgetValue} minutes a day`
	);
	function setBudget(v: string) {
		$formData.dailyBudgetMin = v === 'unset' ? undefined : Number(v);
	}

	function toggleDay(v: Weekday) {
		const cur = $formData.workingDays ?? [];
		const next = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
		// All seven (or none) selected means "any day" — store nothing.
		$formData.workingDays = next.length === 0 || next.length === 7 ? undefined : next;
	}

	// ── Pairing to a commitment ────────────────────────────────────────────────
	// A project can belong to the work, school, or class that generates it: the
	// engine then runs it on that commitment's days, and (when the timing is
	// `during`) inside its hours. Personal is the default and always available.
	const PERSONAL = '__personal__';

	let commitments = $state<Commitment[]>([]);
	let commitmentsReady = $state(false);
	/** The recurring things they already do — what a project can say it is a
	 *  kind of. Same profile read as the commitments above, one request. */
	let goals = $state<Goal[]>([]);
	$effect(() => {
		if (!open || commitmentsReady) return;
		void loadProfile()
			.catch(() => null)
			.then((p) => {
				commitments = p?.commitments ?? [];
				goals = p?.goals ?? [];
				commitmentsReady = true;
			});
	});

	// ── What kind of activity this is ─────────────────────────────────────────
	// Naming the recurring thing this project belongs to lets its sessions sit
	// INSIDE that block instead of carving a second slot for the same activity
	// somewhere else in the day. Placement is otherwise blind to what a block
	// means, so without this a drawing project and the person's own art hour
	// are unrelated obstacles (docs/PROJECTS.md).
	const UNLINKED = '__unlinked__';
	/** The engine matches a stored label to a block by SLUG (`goal-<slug>`), so
	 *  the form has to ask the same question. On exact-label equality, renaming
	 *  "Digital art" to "Digital Art" left the link working while this field
	 *  announced "(no longer around)" — telling someone their setup is broken
	 *  when it is fine is worse than saying nothing. */
	const sameGoal = (a?: string, b?: string) => !!a && !!b && blockSlug(a) === blockSlug(b);
	const linkValue = $derived($formData.linkedGoalLabel ?? UNLINKED);
	/** A label whose goal has since been renamed or removed still shows, because
	 *  the stored value is what the engine will try to match — saying "not
	 *  linked" while a dead label sits in the row would be a lie the user
	 *  cannot act on. */
	const linkLabel = $derived(
		!$formData.linkedGoalLabel
			? 'Nothing in particular'
			: !commitmentsReady
				? 'Loading'
				: goals.some((g) => sameGoal(g.label, $formData.linkedGoalLabel))
					? $formData.linkedGoalLabel
					: `${$formData.linkedGoalLabel} (no longer around)`
	);
	const showLink = $derived(goals.length > 0 || $formData.linkedGoalLabel != null);

	/**
	 * Obligated work about to claim restorative time.
	 *
	 * A project defaults to `obligation`; a practice like "Digital art" defaults
	 * to `personal`. So the neutral-looking pairing of the two is work eating
	 * the hour someone keeps for themselves — and nothing on the form said so.
	 *
	 * Said, not prevented. Whether a drawing project is obligated work or the
	 * person's own creative time is theirs to declare, and Pendi's job is to
	 * enable rather than to judge. What it must not do is present the clash as
	 * unremarkable, so the note names it and points at the register toggle
	 * lower down the same form, which is the one field that resolves it.
	 */
	const linkedGoal = $derived(
		goals.find((g) => sameGoal(g.label, $formData.linkedGoalLabel)) ?? null
	);
	const goalNatures = $derived(
		linkedGoal
			? linkedGoal.natures?.length
				? linkedGoal.natures
				: natureDefaultsForCategory(linkedGoal.category)
			: []
	);
	/**
	 * Narrow on purpose, and this is the whole judgment.
	 *
	 * `natureDefaultsForCategory` returns `["personal"]` for its default arm, so
	 * a bare personal-or-leisure test trips on `create` and `practice` — a
	 * drawing project's "Digital art", a repertoire project's "Piano", the two
	 * worked examples in the docs. That is a warning on the feature's most
	 * likely first use, about a register nobody chose, and a note that fires
	 * every time is one nobody reads by the second week.
	 *
	 * So it fires only where somebody actually said something: an EXPLICIT
	 * register on the goal, or a category whose default is `leisure` outright
	 * (play, read, relax, social) rather than the bare `personal` fallback.
	 * A declared clash, never a derived one.
	 */
	const goalDeclaredOwnRegister = $derived(!!linkedGoal?.natures?.length);
	const registerClash = $derived(
		!!linkedGoal &&
			($formData.nature ?? ['obligation']).every((n) => n === 'obligation') &&
			(goalDeclaredOwnRegister
				? goalNatures.some((n) => n === 'personal' || n === 'leisure')
				: goalNatures.includes('leisure'))
	);

	/** The live commitment behind the pairing, or null when it's personal — or
	 *  when the commitment was deleted out from under the project (the engine
	 *  degrades that to unpaired, so the form says so rather than pretending). */
	const paired = $derived(commitments.find((c) => c.id === $formData.commitment?.id) ?? null);
	const pairValue = $derived($formData.commitment?.id ?? PERSONAL);
	const pairLabel = $derived(
		!$formData.commitment
			? 'Personal project'
			: !commitmentsReady
				? 'Loading' // never claim a healthy pairing is gone while the profile is in flight
				: (paired?.label ?? 'No longer around')
	);

	// The picker only earns its place once there's something to pair TO, but a
	// project already carrying a pairing keeps it so it can always be undone.
	const showPairing = $derived(commitments.length > 0 || $formData.commitment != null);

	function setPairing(id: string) {
		// A fresh pairing carries no timing, which leaves the type-derived default
		// live; picking one below pins it.
		$formData.commitment = id === PERSONAL ? undefined : { id };
	}

	/** Timing the engine would use if the user never picks one. */
	const timingDefault = $derived<ProjectPairTiming>(
		paired ? defaultPairTiming(paired.type) : 'around'
	);
	const timing = $derived($formData.commitment?.timing ?? timingDefault);
	/** A `during` pairing OVERRIDES the goal link on every day the commitment
	 *  runs — the engine resolves no host at all in that case. Two selects
	 *  sitting side by side with no hint that one silently wins is how a person
	 *  ends up believing they set something they did not. */
	const duringPaired = $derived(!!$formData.commitment && timing === 'during');
	const timingIsDefault = $derived($formData.commitment?.timing == null);

	/** Minutes the paired commitment actually spans (an overnight end unwraps:
	 *  22:00 to 06:00 is 8 hours, not minus 16). */
	const pairedSpanMin = $derived.by(() => {
		if (!paired) return null;
		const at = (hhmm: string) => {
			const [h, m] = hhmm.split(':').map(Number);
			return (h % 24) * 60 + (m || 0);
		};
		const s = at(paired.start);
		const e = at(paired.end);
		return (e <= s ? e + 1440 : e) - s;
	});

	// `during` work cannot outlast the thing that holds it: the engine caps the
	// daily budget at the commitment's span. Say so where the budget is chosen,
	// rather than letting a picked "three hours a day" quietly become one.
	const budgetClamped = $derived(
		timing === 'during' && pairedSpanMin != null && ($formData.dailyBudgetMin ?? 0) > pairedSpanMin
	);
	const clampedHours = $derived(
		pairedSpanMin == null ? '' : Math.round((pairedSpanMin / 60) * 10) / 10
	);

	function setTiming(v: string) {
		// SegmentedControl allows deselection, handing back ''. A pairing always
		// has a timing (the type-derived default when unpicked), so an empty pick
		// keeps the current one rather than clearing to nothing.
		if (!$formData.commitment || (v !== 'during' && v !== 'around')) return;
		$formData.commitment = { ...$formData.commitment, timing: v };
	}

	/** Possessive of a user-authored label, so "Physics" and "Physics 201s"
	 *  both read right in "During X's hours". */
	const possessive = (label: string) => `${label}${label.endsWith('s') ? "'" : "'s"}`;

	// "✨ Draft steps": AI PREFILLS the same editable step list (create only);
	// every drafted row is editable/removable before anything is saved, and the
	// form works exactly the same with zero keys (docs/PROJECTS.md).
	let drafting = $state(false);
	let draftNote = $state<string | null>(null);
	async function draftSteps() {
		if (!$formData.title.trim() || drafting) return;
		drafting = true;
		draftNote = null;
		try {
			const res = await api.suggestProjectPlan({
				title: $formData.title.trim(),
				description: $formData.description || undefined,
				targetDate: $formData.targetDate || undefined
			});
			if (!res.aiAvailable) {
				toast.info('No AI key set up. Add steps by hand; the schedule works the same.');
			} else if (res.suggestion?.steps.length) {
				$formData.steps = res.suggestion.steps;
				draftNote = res.suggestion.note ?? null;
			} else {
				toast.info("Couldn't draft steps for that. Adding them by hand works just as well.");
			}
		} catch (err) {
			if (err instanceof PendiAiError) {
				// Not entitled / over budget: stay warm and point at the manual path —
				// steps by hand schedule exactly the same (docs/PROJECTS.md).
				toast.info(
					err.isQuota
						? 'You’ve reached your Pendi AI limit for now. Add steps by hand; the schedule works the same.'
						: 'Pendi AI can draft steps. Add them by hand; the schedule works the same.'
				);
			} else {
				toast.error("Couldn't draft steps just now.");
			}
		} finally {
			drafting = false;
		}
	}
	function removeDraftStep(i: number) {
		$formData.steps = $formData.steps.filter((_, idx) => idx !== i);
	}
</script>

<ResponsiveModal
	bind:open
	title={project ? 'Edit project' : 'New project'}
	description={project
		? 'The frame around the steps: the deadline, the pace, whose time it draws from.'
		: 'Name it and set the frame; the steps come next.'}
	contentClass="sm:max-w-md"
>
	<form method="POST" use:enhance class="space-y-4">
		<Form.Field {form} name="title">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>What are you building?</Form.Label>
					<Input
						{...props}
						bind:value={$formData.title}
						placeholder="Thesis, side app, the garden…"
					/>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>

		<Form.Field {form} name="description">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>
						A line about it <span class="text-muted-foreground">(optional)</span>
					</Form.Label>
					<!-- No `maxlength`: a hard stop is invisible while typing and silently
					     truncates a paste. `CreateProjectRequest.description` owns the
					     bound, the submit refuses while the form is invalid, and the field
					     errors below (plus the line above the button) say so. -->
					<Textarea
						{...props}
						bind:value={$formData.description}
						rows={2}
						placeholder="What done looks like, why it matters…"
					/>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>

		<!-- Whose time it belongs to. Paired work rides its commitment's week, and
		     `during` work rides its hours too; personal is the default. -->
		{#if showPairing}
			<div class="space-y-3">
				<Form.Field {form} name="commitment.id">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>
								Part of <span class="text-muted-foreground font-normal">(optional)</span>
							</Form.Label>
							<Select.Root
								type="single"
								value={pairValue}
								onValueChange={setPairing}
								name={props.name}
							>
								<Select.Trigger {...props}>{pairLabel}</Select.Trigger>
								<Select.Content>
									<Select.Item value={PERSONAL} label="Personal project" />
									{#each commitments as c (c.id)}
										<Select.Item value={c.id} label="{c.label} · {COMMITMENT_LABEL[c.type]}" />
									{/each}
								</Select.Content>
							</Select.Root>
						{/snippet}
					</Form.Control>
					<Form.Description>
						{#if paired}
							It runs on the days {paired.label} runs.
						{:else if $formData.commitment && commitmentsReady}
							That commitment isn't around anymore, so this one draws on free time. Pick another, or
							keep it personal.
						{:else if !$formData.commitment}
							Yours alone, scheduled wherever your day has room.
						{/if}
					</Form.Description>
					<Form.FieldErrors />
				</Form.Field>

				{#if paired}
					<Form.Field {form} name="commitment.timing">
						<Form.Control>
							{#snippet children({ props })}
								<Form.Label>When do sessions land?</Form.Label>
								<div {...props}>
									<SegmentedControl
										value={timing}
										onValueChange={setTiming}
										items={[
											{ value: 'during', label: `During ${possessive(paired.label)} hours` },
											{ value: 'around', label: 'Around it, in free time' }
										]}
										size="sm"
										aria-label="When sessions land"
									/>
								</div>
							{/snippet}
						</Form.Control>
						<Form.Description>
							{#if timing === 'during'}
								Sessions land inside those hours, on the days it runs.
							{:else}
								Sessions land in free time, on the days it runs.
							{/if}
							{#if timingIsDefault}
								The usual fit for this one, and you can change it any time.
							{:else}
								Your call, and it sticks.
							{/if}
						</Form.Description>
						<Form.FieldErrors />
					</Form.Field>
				{/if}
			</div>
		{/if}

		<!-- What kind of activity this is, so its sessions can share the time
		     already kept for it rather than taking a second slot elsewhere. -->
		{#if showLink}
			<Form.Field {form} name="linkedGoalLabel">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>
							A kind of <span class="font-normal text-muted-foreground">(optional)</span>
						</Form.Label>
						<Select.Root
							type="single"
							value={linkValue}
							onValueChange={(v) => ($formData.linkedGoalLabel = v === UNLINKED ? undefined : v)}
							name={props.name}
						>
							<Select.Trigger {...props}>{linkLabel}</Select.Trigger>
							<Select.Content>
								<Select.Item value={UNLINKED} label="Nothing in particular" />
								{#each goals as g (g.label)}
									<Select.Item value={g.label} label={g.label} />
								{/each}
							</Select.Content>
						</Select.Root>
					{/snippet}
				</Form.Control>
				{#if registerClash}
					<Notice variant="warning" class="mt-1">
						<p class="text-xs">
							This project is set as work you owe, and {linkedGoal?.label} is time you keep for yourself.
							Linking them spends that time on the work. If it is your own thing rather than something
							owed, change "What kind of time is it?" further down.
						</p>
					</Notice>
				{/if}
				<Form.Description>
					{#if $formData.linkedGoalLabel && duringPaired}
						On {paired?.label} days this work goes inside {paired?.label}. Any other day, it tries
						to sit in your {$formData.linkedGoalLabel} time.
					{:else if $formData.linkedGoalLabel}
						Sessions will try to sit in your {$formData.linkedGoalLabel} time, instead of taking a separate
						stretch of the day for the same thing.
					{:else}
						Say what this is a kind of, and its sessions can share the time you already keep for it.
					{/if}
				</Form.Description>
				<Form.FieldErrors />
			</Form.Field>
		{/if}

		<div class="grid grid-cols-2 gap-3">
			<Form.Field {form} name="targetDate">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>
							Finish by <span class="text-muted-foreground">(optional)</span>
						</Form.Label>
						<DateField {...props} bind:value={$formData.targetDate} />
					{/snippet}
				</Form.Control>
				<Form.Description>No date means paced, not deadlined.</Form.Description>
				<Form.FieldErrors />
			</Form.Field>

			<Form.Field {form} name="dailyBudgetMin">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Time per day</Form.Label>
						<Select.Root
							type="single"
							value={budgetValue}
							onValueChange={setBudget}
							name={props.name}
						>
							<Select.Trigger {...props}>{budgetLabel}</Select.Trigger>
							<Select.Content>
								{#each BUDGETS as b (b.v)}
									<Select.Item value={b.v} label={b.l} />
								{/each}
							</Select.Content>
						</Select.Root>
					{/snippet}
				</Form.Control>
				{#if budgetClamped && paired}
					<Form.Description>
						{paired.label} runs about {clampedHours}
						{clampedHours === 1 ? 'hour' : 'hours'}, so sessions fit that. Pick "Around it, in free
						time" above if you want longer stretches.
					</Form.Description>
				{/if}
				<Form.FieldErrors />
			</Form.Field>
		</div>

		<Form.Field {form} name="workingDays">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>On these days</Form.Label>
					<div class="flex flex-wrap gap-1.5" {...props}>
						{#each DAYS as d (d.v)}
							{@const on = ($formData.workingDays ?? DAYS.map((x) => x.v)).includes(d.v)}
							<button
								type="button"
								class="rounded-full border px-2.5 py-1 text-xs transition-colors {on
									? 'border-primary/50 bg-primary/10 font-medium'
									: 'text-muted-foreground hover:bg-muted'}"
								aria-pressed={on}
								onclick={() => toggleDay(d.v)}
							>
								{d.l}
							</button>
						{/each}
					</div>
				{/snippet}
			</Form.Control>
			<Form.Description>
				{#if paired}
					All lit means every day {paired.label} runs. Narrowing here narrows within those days.
				{:else}
					All lit means any day has room.
				{/if}
			</Form.Description>
			<Form.FieldErrors />
		</Form.Field>

		{#if !project}
			<!-- The decomposition, draftable by AI but always an editable prefill. -->
			<div class="space-y-2 rounded-xl border p-3">
				<div class="flex items-center justify-between gap-2">
					<span class="text-sm font-medium">
						Steps <span class="font-normal text-muted-foreground">(optional here, add anytime)</span
						>
					</span>
					<span class="flex items-center gap-1.5">
						<Button
							variant="ghost"
							size="sm"
							class="h-7 gap-1 text-xs"
							aria-label="Add a step"
							onclick={() =>
								($formData.steps = [...$formData.steps, { title: '', dependsOnIndex: [] }])}
						>
							<Plus class="size-3.5" /> Add one
						</Button>
						{#if subscription.aiEntitled}
							<!-- Optional accelerator; hidden for unentitled users so a click
								     can't hit a paywall 402. Steps by hand schedule the same. -->
							<Button
								variant="outline"
								size="sm"
								class="h-7 gap-1.5 text-xs"
								disabled={!$formData.title.trim() || drafting}
								aria-label="Draft steps with AI"
								onclick={draftSteps}
							>
								<Sparkles class="size-3.5" />
								{drafting ? 'Drafting…' : 'Draft steps'}
							</Button>
						{/if}
					</span>
				</div>
				{#if $formData.steps.length}
					<ul class="space-y-1.5">
						{#each $formData.steps as s, i (i)}
							<li class="flex items-center gap-2">
								<Input
									bind:value={$formData.steps[i].title}
									class="h-8 flex-1"
									aria-label={`Step ${i + 1}`}
								/>
								<Input
									bind:value={
										() => $formData.steps[i].estimateMin,
										(v) =>
											($formData.steps[i].estimateMin =
												typeof v === 'number' && Number.isFinite(v) ? v : undefined)
									}
									type="number"
									min="5"
									max="4800"
									step="5"
									class="h-8 w-20"
									aria-label={`Step ${i + 1} minutes`}
									title="Likely minutes"
								/>
								<Button
									variant="ghost"
									size="icon"
									class="size-8 shrink-0"
									aria-label={`Remove ${s.title}`}
									onclick={() => removeDraftStep(i)}
								>
									<X class="size-3.5" />
								</Button>
							</li>
							{#if $errors.steps?.[i]?.title?.length || $errors.steps?.[i]?.estimateMin?.length}
								<li class="text-xs text-destructive">
									{$errors.steps[i].title?.[0] ?? $errors.steps[i].estimateMin?.[0]}
								</li>
							{/if}
						{/each}
					</ul>
					{#if $errors.steps?._errors?.length}
						<p class="text-xs text-destructive">{$errors.steps._errors[0]}</p>
					{/if}
					{#if draftNote}
						<p class="text-[11px] text-muted-foreground italic">{draftNote}</p>
					{/if}
					<p class="text-[11px] text-muted-foreground">
						A draft is a starting point. Edit, remove, resize; your version wins.
					</p>
				{/if}
			</div>
		{/if}

		<Form.Field {form} name="nature">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>What kind of time is it?</Form.Label>
					<div class="flex flex-wrap gap-1.5" {...props}>
						{#each NATURES as n (n.v)}
							{@const on = ($formData.nature ?? []).includes(n.v)}
							<button
								type="button"
								class="rounded-full border px-2.5 py-1 text-xs transition-colors {on
									? 'border-primary/50 bg-primary/10 font-medium'
									: 'text-muted-foreground hover:bg-muted'}"
								aria-pressed={on}
								title={n.d}
								onclick={() => toggleNature(n.v)}
							>
								{n.l}
							</button>
						{/each}
					</div>
				{/snippet}
			</Form.Control>
			<Form.Description>
				Project sessions default to obligated time, under the ceiling; a passion project can re-tag
				itself.
			</Form.Description>
			<Form.FieldErrors />
		</Form.Field>

		{#if $allErrors.length}
			<p class="text-xs text-destructive" role="alert">
				Almost there. One of the fields above needs a look.
			</p>
		{/if}

		<div class="flex justify-end gap-2 pt-1">
			<Form.Button disabled={$submitting} class="w-full sm:w-auto">
				{$submitting ? 'Saving…' : project ? 'Save' : 'Create project'}
			</Form.Button>
		</div>
	</form>
</ResponsiveModal>
