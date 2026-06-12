<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import type { ExamPlan, OnboardingProfile, Pursuit } from '@pendi/types';
	import { filterGoalPresets, inferRegion, EXAM_PRESETS, type GoalPreset } from '@pendi/presets';
	import * as Dialog from '@pendi/ui/dialog';
	import * as Select from '@pendi/ui/select';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Button } from '@pendi/ui/button';
	import { BadgeCheck, GraduationCap } from '@lucide/svelte';
	import { api, ServerRequiredError } from '$lib/api.js';
	import SuggestionChip from '$lib/components/settings/suggestion-chip.svelte';
	import { cadenceText } from '$lib/components/settings/labels.js';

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

	async function load() {
		try {
			plans = await api.getExamPlans();
		} catch (err) {
			if (err instanceof ServerRequiredError) unavailable = true;
		}
	}
	onMount(load);

	// ── Plan dialog (pick exam → optional known date) ────────────────────────
	let examDialog = $state<GoalPreset | null>(null);
	let examDate = $state('');
	let busy = $state(false);

	async function startPlan() {
		if (!examDialog) return;
		busy = true;
		try {
			await api.createExamPlan({ examId: examDialog.id, examDate: examDate || undefined });
			toast.success(
				`${examDialog.label.replace(/ prep$/i, '')} is a pursuit now — an obligation, paced under your ceiling, with practice pinned to the sitting time.`
			);
			examDialog = null;
			examDate = '';
			await load();
			onPlanned();
		} catch {
			toast.error("Couldn't set up the exam plan.");
		} finally {
			busy = false;
		}
	}

	// ── Confirm-slot dialog (admit cards out → real sitting time) ────────────
	let confirmPlan = $state<ExamPlan | null>(null);
	let confirmDate = $state('');
	let confirmSlot = $state('');

	function presetOf(plan: ExamPlan): GoalPreset | undefined {
		return EXAM_PRESETS.find((p) => p.id === plan.examId);
	}

	async function confirmExam() {
		if (!confirmPlan || !confirmDate || !confirmSlot) return;
		busy = true;
		try {
			await api.confirmExamPlan(confirmPlan.id, { examDate: confirmDate, slotLabel: confirmSlot });
			toast.success('Slot confirmed — practice now trains at the real sitting time.');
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

{#if !unavailable && (examPresets.length || plans.length)}
	<div class="space-y-2">
		<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
			Exams &amp; big deadlines
		</p>
		<p class="text-xs text-muted-foreground">
			An exam is never a hobby — it's an obligation you've chosen. Prep becomes a pursuit with
			practice pinned to the exam's sitting time, counted under your obligations ceiling.
		</p>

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
										? ` · ${plan.slot.label} (${plan.slot.start}–${plan.slot.end})`
										: ''}
								{:else}
									Tentative — confirm your slot once admit cards are out.
								{/if}
							</span>
						</span>
						{#if plan.status === 'tentative'}
							<Button
								type="button"
								variant="outline"
								size="sm"
								onclick={() => {
									confirmPlan = plan;
									confirmDate = plan.examDate ?? '';
									confirmSlot = presetOf(plan)?.exam?.slots[0]?.label ?? '';
								}}
							>
								Confirm slot
							</Button>
						{/if}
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
						onadd={() => (examDialog = p)}
					/>
				{/each}
			</div>
		{/if}
	</div>
{/if}

<!-- Plan dialog: details + optional known date. -->
<Dialog.Root open={examDialog !== null} onOpenChange={(v) => !v && (examDialog = null)}>
	<Dialog.Content class="sm:max-w-md">
		{#if examDialog?.exam}
			<Dialog.Header>
				<Dialog.Title>Plan for {examDialog.label.replace(/ prep$/i, '')}</Dialog.Title>
				<Dialog.Description>{presetBlurb(examDialog)}</Dialog.Description>
			</Dialog.Header>
			<div class="space-y-4">
				<div class="rounded-xl bg-muted/50 p-3 text-sm">
					<p class="font-medium">How this works</p>
					<p class="mt-1 text-muted-foreground">
						This becomes an <strong>obligation pursuit</strong> — sessions count toward your
						obligations ceiling, never out of your own time. Practice ({examDialog.durationMin} min,
						{cadenceText(examDialog.cadencePerWeek)}) gets pinned to the exam's usual sitting time —
						training your brain for the hour it has to perform. When admit cards come out, Pendi
						reminds you to confirm the real slot and re-pins your practice.
					</p>
					<ul class="mt-2 space-y-0.5 text-xs text-muted-foreground">
						{#each examDialog.exam.slots as s (s.label)}
							<li>· {s.label}: {s.start}–{s.end}</li>
						{/each}
					</ul>
				</div>
				<div class="space-y-1">
					<Label for="exam-date" class="text-xs">Exam date, if you already know it</Label>
					<Input id="exam-date" type="date" bind:value={examDate} />
				</div>
				<div class="flex justify-end gap-2">
					<Button type="button" variant="ghost" onclick={() => (examDialog = null)}>Cancel</Button>
					<Button type="button" disabled={busy} onclick={startPlan}>
						{busy ? 'Setting up…' : 'Start the pursuit'}
					</Button>
				</div>
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>

<!-- Confirm-slot dialog: lock practice to the real sitting time. -->
<Dialog.Root open={confirmPlan !== null} onOpenChange={(v) => !v && (confirmPlan = null)}>
	<Dialog.Content class="sm:max-w-md">
		{#if confirmPlan}
			{@const slots = presetOf(confirmPlan)?.exam?.slots ?? []}
			<Dialog.Header>
				<Dialog.Title>Confirm {confirmPlan.label.replace(/ prep$/i, '')}</Dialog.Title>
				<Dialog.Description>
					Practice re-pins to your actual sitting time from here on.
				</Dialog.Description>
			</Dialog.Header>
			<div class="space-y-4">
				<div class="space-y-1">
					<Label for="confirm-date" class="text-xs">Exam date</Label>
					<Input id="confirm-date" type="date" bind:value={confirmDate} required />
				</div>
				<div class="space-y-1">
					<Label class="text-xs">Your slot</Label>
					<Select.Root type="single" bind:value={confirmSlot}>
						<Select.Trigger class="w-full">
							{slots.find((s) => s.label === confirmSlot)?.label ?? 'Pick a slot'}
						</Select.Trigger>
						<Select.Content>
							{#each slots as s (s.label)}
								<Select.Item value={s.label} label={`${s.label} (${s.start}–${s.end})`} />
							{/each}
						</Select.Content>
					</Select.Root>
				</div>
				<div class="flex justify-end gap-2">
					<Button type="button" variant="ghost" onclick={() => (confirmPlan = null)}>Cancel</Button>
					<Button
						type="button"
						disabled={busy || !confirmDate || !confirmSlot}
						onclick={confirmExam}
					>
						{busy ? 'Confirming…' : 'Confirm'}
					</Button>
				</div>
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>
