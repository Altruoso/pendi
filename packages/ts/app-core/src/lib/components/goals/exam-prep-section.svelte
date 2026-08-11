<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import type { ExamPlan, OnboardingProfile, Pursuit } from '@pendi/types';
	import { filterGoalPresets, inferRegion, EXAM_PRESETS, type GoalPreset } from '@pendi/presets';
	import * as Dialog from '@pendi/ui/dialog';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Select from '@pendi/ui/select';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Button } from '@pendi/ui/button';
	import SectionHeader from '@pendi/ui/section-header';
	import { BadgeCheck, GraduationCap, Pencil, Plus, Sparkles, Trash2 } from '@lucide/svelte';
	import { api, ServerRequiredError } from '$lib/api.js';
	import { consumeLifeIntent, lifeIntent } from '$lib/life-intent.svelte.js';
	import { lifeSignal } from '$lib/life-signal.svelte.js';
	import SuggestionChip from '$lib/components/settings/suggestion-chip.svelte';
	import ExamPlanDialog from './exam-plan-dialog.svelte';
	import { formatClock } from '$lib/time-format.js';

	// Exams are OBLIGATION PURSUITS — owed to self, parents, or career, never
	// hobbies (Sheldon & Elliot 1999's self-concordance axis; docs/GOALS.md).
	// Picking one creates the pursuit plus a standing practice block pinned to
	// the exam's usual sitting time (train at the hour you must perform), with
	// prep minutes counted under the obligations ceiling — never as leisure.
	let {
		profile,
		pursuits,
		onPlanned
	}: {
		profile: OnboardingProfile;
		pursuits: Pursuit[];
		/** A plan was created/confirmed — the pursuits shelf should refetch. */
		onPlanned: () => void;
	} = $props();

	const MONTHS = [
		'Jan',
		'Feb',
		'Mar',
		'Apr',
		'May',
		'Jun',
		'Jul',
		'Aug',
		'Sep',
		'Oct',
		'Nov',
		'Dec'
	];

	let plans = $state<ExamPlan[]>([]);
	let unavailable = $state(false);

	// Exclude exams already on the shelf (by pursuit title) or already planned.
	const examPresets = $derived.by(() => {
		const taken = new Set([
			...pursuits.map((p) => p.title.toLowerCase().trim()),
			...plans.map((p) =>
				p.label
					.replace(/ prep$/i, '')
					.toLowerCase()
					.trim()
			)
		]);
		return filterGoalPresets(
			{ age: profile.age, region: inferRegion(profile.location), exclude: [] },
			EXAM_PRESETS
		).filter(
			(p) =>
				!taken.has(
					p.label
						.replace(/ prep$/i, '')
						.toLowerCase()
						.trim()
				)
		);
	});

	function presetBlurb(p: GoalPreset): string {
		if (!p.exam) return p.blurb;
		const months = p.exam.typicalMonths.length
			? `typically ${p.exam.typicalMonths.map((m) => MONTHS[m - 1]).join('/')}`
			: 'offered year-round';
		return [p.exam.eligibility, months].filter(Boolean).join(' · ');
	}

	let loaded = $state(false);
	async function load() {
		try {
			plans = await api.getExamPlans();
		} catch (err) {
			if (err instanceof ServerRequiredError) unavailable = true;
		} finally {
			loaded = true;
		}
	}
	onMount(load);

	// AI created/confirmed an exam plan → refetch (the pursuits shelf refetches
	// separately, via the page's life-signal watcher).
	let seenSignal = lifeSignal.version;
	$effect(() => {
		const v = lifeSignal.version;
		if (v === seenSignal) return;
		seenSignal = v;
		if (lifeSignal.kinds.includes('exam')) void load();
	});

	// A chat "Edit in form" hand-off for an exam plan: open its edit dialog
	// prefilled, matched by id then label. Waits for `loaded` so an intent
	// filed before the fetch still lands.
	$effect(() => {
		if (!lifeIntent.current || !loaded) return;
		const req = consumeLifeIntent('exam');
		if (!req) return;
		const target =
			plans.find((p) => p.id === req.entityId) ??
			plans.find((p) => p.label.trim().toLowerCase() === req.label?.trim().toLowerCase());
		if (target) openEdit(target);
	});

	// ── The manual form is the door; presets and AI only feed it ─────────────
	let formOpen = $state(false);
	let formPreset = $state<GoalPreset | null>(null);
	let formPlan = $state<ExamPlan | null>(null);
	function openCreate(preset: GoalPreset | null) {
		formPreset = preset;
		formPlan = null;
		formOpen = true;
	}
	function openEdit(plan: ExamPlan) {
		formPlan = plan;
		formPreset = null;
		formOpen = true;
	}
	async function onFormSaved() {
		await load();
		onPlanned();
	}
	let busy = $state(false);

	// ── Confirm-slot modal (admit cards out → real sitting time) ─────────────
	// `confirmPlan` drops to null the moment the modal reports closed, but the
	// surface stays mounted for its whole exit animation, and ResponsiveModal owns
	// the title so it must resolve while closed. Hold the last plan for both: the
	// bottom sheet keeps its shape all the way off screen, and a reopen overwrites
	// this before the browser paints, so no stale title ever shows.
	let confirmPlan = $state<ExamPlan | null>(null);
	let confirmShown = $state<ExamPlan | null>(null);
	$effect(() => {
		if (confirmPlan) confirmShown = confirmPlan;
	});
	const confirmTitle = $derived(
		confirmShown ? `Confirm ${confirmShown.label.replace(/ prep$/i, '')}` : ''
	);
	let confirmDate = $state('');
	let confirmSlot = $state('');

	// ── Remove dialog (tears down the pursuit + its standing blocks too) ─────
	let removePlan = $state<ExamPlan | null>(null);
	let removing = $state(false);

	async function removeExam() {
		if (!removePlan || removing) return;
		removing = true;
		try {
			await api.deleteExamPlan(removePlan.id);
			toast.success('Removed. Its practice and any coaching blocks are off your schedule.');
			removePlan = null;
			await load();
			onPlanned();
		} catch {
			toast.error("Couldn't remove that exam.");
		} finally {
			removing = false;
		}
	}

	async function confirmExam() {
		if (!confirmPlan || !confirmDate || !confirmSlot) return;
		busy = true;
		try {
			await api.confirmExamPlan(confirmPlan.id, { examDate: confirmDate, slotLabel: confirmSlot });
			toast.success('Slot confirmed. Practice now trains at the real sitting time.');
			confirmPlan = null;
			await load();
			onPlanned();
		} catch {
			toast.error("Couldn't confirm the slot.");
		} finally {
			busy = false;
		}
	}
</script>

{#if !unavailable}
	<div class="space-y-2">
		<SectionHeader
			level={3}
			icon={GraduationCap}
			title="Exams & big deadlines"
			subtitle="Prep that trains at the real sitting time."
		>
			{#snippet actions()}
				<div class="flex items-center gap-1.5">
					<!-- AI is the optional fast path; the form is the door. -->
					<Button
						variant="ghost"
						size="sm"
						class="text-muted-foreground"
						href="/life?draft={encodeURIComponent(
							'Set up exam prep for me: ask me what exam, the date if I know it, and when it usually sits.'
						)}"
					>
						<Sparkles class="size-4" /> Ask Pendi
					</Button>
					<Button variant="outline" size="sm" onclick={() => openCreate(null)}>
						<Plus class="size-4" /> Add
					</Button>
				</div>
			{/snippet}
		</SectionHeader>

		{#if plans.length}
			<ul class="space-y-2">
				{#each plans as plan (plan.id)}
					<li class="flex items-center gap-3 rounded-xl border p-3">
						<span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
							{#if plan.status === 'confirmed'}<BadgeCheck
									class="size-4 text-primary"
								/>{:else}<GraduationCap class="size-4" />{/if}
						</span>
						<span class="min-w-0 flex-1">
							<span class="block truncate text-sm font-medium">{plan.label}</span>
							<span class="block text-xs text-muted-foreground">
								{#if plan.status === 'confirmed'}
									{plan.examDate}{plan.slot
										? ` · ${plan.slot.label} (${formatClock(plan.slot.start)}–${formatClock(plan.slot.end)})`
										: ''}
								{:else}
									Tentative. Confirm your slot once admit cards are out.
								{/if}
							</span>
						</span>
						<Button
							type="button"
							variant="ghost"
							size="sm"
							class="shrink-0"
							aria-label="Edit exam plan"
							onclick={() => openEdit(plan)}
						>
							<Pencil class="size-3.5" />
						</Button>
						{#if plan.status === 'tentative'}
							<Button
								type="button"
								variant="outline"
								size="sm"
								onclick={() => {
									confirmPlan = plan;
									confirmDate = plan.examDate ?? '';
									confirmSlot = plan.config?.slots[0]?.label ?? '';
								}}
							>
								Confirm slot
							</Button>
						{/if}
						<Button
							type="button"
							variant="ghost"
							size="sm"
							class="shrink-0 text-muted-foreground hover:text-destructive"
							aria-label="Remove exam plan"
							onclick={() => (removePlan = plan)}
						>
							<Trash2 class="size-3.5" />
						</Button>
					</li>
				{/each}
			</ul>
		{/if}

		{#if examPresets.length}
			<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
				{#each examPresets as p (p.id)}
					<SuggestionChip
						label={p.label}
						blurb={presetBlurb(p)}
						icon={GraduationCap}
						onadd={() => openCreate(p)}
					/>
				{/each}
			</div>
		{/if}
	</div>
{/if}

<ExamPlanDialog
	bind:open={formOpen}
	preset={formPreset}
	plan={formPlan}
	commitments={profile.commitments}
	onSaved={onFormSaved}
/>

<!-- Confirm-slot modal: lock practice to the real sitting time. An input surface
     — a date and a slot — so it gets the platform-aware shell, not a bare
     Dialog (AI.md). -->
<ResponsiveModal
	open={confirmPlan !== null}
	onOpenChange={(v) => !v && (confirmPlan = null)}
	title={confirmTitle}
	description="Practice re-pins to your actual sitting time from here on."
	class="sm:max-w-md"
>
	{#if confirmShown}
		{@const slots = confirmShown.config?.slots ?? []}
		<div class="space-y-4">
			<div class="space-y-1">
				<Label for="confirm-date" class="text-xs">Exam date</Label>
				<Input id="confirm-date" type="date" bind:value={confirmDate} required />
			</div>
			<div class="space-y-1">
				<Label class="text-xs">Your slot</Label>
				<Select.Root type="single" bind:value={confirmSlot}>
					<Select.Trigger class="w-full min-w-0">
						<span class="truncate"
							>{slots.find((s) => s.label === confirmSlot)?.label ?? 'Pick a slot'}</span
						>
					</Select.Trigger>
					<Select.Content>
						{#each slots as s (s.label)}
							<Select.Item
								value={s.label}
								label={`${s.label} (${formatClock(s.start)}–${formatClock(s.end)})`}
							/>
						{/each}
					</Select.Content>
				</Select.Root>
			</div>
			<div class="flex justify-end gap-2">
				<Button type="button" variant="ghost" onclick={() => (confirmPlan = null)}>Cancel</Button>
				<Button type="button" disabled={busy || !confirmDate || !confirmSlot} onclick={confirmExam}>
					{busy ? 'Confirming…' : 'Confirm'}
				</Button>
			</div>
		</div>
	{/if}
</ResponsiveModal>

<!-- Remove dialog: an exam is removable, and removing it cleans up everything
     it created — the obligation pursuit and its standing practice/coaching
     blocks — so nothing is left orphaned on the timeline. -->
<Dialog.Root open={removePlan !== null} onOpenChange={(v) => !v && (removePlan = null)}>
	<Dialog.Content class="sm:max-w-md">
		{#if removePlan}
			<Dialog.Header>
				<Dialog.Title>Remove {removePlan.label.replace(/ prep$/i, '')}?</Dialog.Title>
				<Dialog.Description>
					This clears the pursuit and takes its practice{removePlan.config?.coaching
						? ' and coaching'
						: ''} blocks off your schedule. No judgment. Plans change.
				</Dialog.Description>
			</Dialog.Header>
			<div class="flex justify-end gap-2">
				<Button type="button" variant="ghost" onclick={() => (removePlan = null)}>Keep it</Button>
				<Button type="button" variant="destructive" disabled={removing} onclick={removeExam}>
					{removing ? 'Removing…' : 'Remove'}
				</Button>
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>
