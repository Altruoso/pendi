<script lang="ts">
	import { onMount } from 'svelte';
	import type { SuperForm } from 'sveltekit-superforms';
	import type {
		OnboardingProfile,
		Goal,
		GoalCategory,
		TimeWindow,
		ExamPlan,
		Weekday
	} from '@pendi/types';
	import { unplacedGoals } from '@pendi/engine';
	import { filterGoalPresets, inferRegion, EXAM_PRESETS, type GoalPreset } from '@pendi/presets';
	import * as Select from '@pendi/ui/select';
	import * as Tabs from '@pendi/ui/tabs';
	import * as Dialog from '@pendi/ui/dialog';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Button } from '@pendi/ui/button';
	import { Plus, Trash2, Info, GraduationCap, Sparkles, Clock, BadgeCheck } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { api } from '$lib/api.js';
	import { useSyncedTab } from '$lib/use-synced-tab.svelte.js';

	const tab = useSyncedTab(['yours', 'suggestions'] as const, 'yours');
	import { auth } from '$lib/auth.svelte.js';
	import { GOAL_CATEGORIES, GOAL_LABEL, WINDOWS, WINDOW_LABEL, cadenceText } from './labels.js';
	import SuggestionChip from './suggestion-chip.svelte';

	let { form }: { form: SuperForm<OnboardingProfile> } = $props();
	const { form: formData } = form;

	let draft = $state('');
	let draftCat = $state<GoalCategory>('exercise');

	function pushGoal(g: Goal) {
		if ($formData.goals.some((x) => x.label.toLowerCase() === g.label.toLowerCase())) return;
		$formData.goals = [...$formData.goals, g];
	}

	function add() {
		const v = draft.trim();
		if (v && !$formData.goals.some((g) => g.label === v)) {
			const g: Goal = {
				label: v,
				category: draftCat,
				cadencePerWeek: 7,
				durationMin: 45,
				preferredWindow: 'anytime',
				commuteMin: 0
			};
			$formData.goals = [...$formData.goals, g];
		}
		draft = '';
	}

	// ── Suggestions: curated presets (age/region aware) + AI "more ideas" ─────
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
	const presets = $derived(
		filterGoalPresets({
			age: $formData.age,
			region: inferRegion($formData.location),
			exclude: $formData.goals.map((g) => g.label)
		})
	);
	const examPresets = $derived(presets.filter((p) => p.exam));
	const workoutPresets = $derived(presets.filter((p) => !p.exam && p.id.startsWith('workout-')));
	const hobbyPresets = $derived(presets.filter((p) => !p.exam && p.id.startsWith('hobby-')));

	function presetBlurb(p: GoalPreset): string {
		if (!p.exam) return p.blurb;
		const months = p.exam.typicalMonths.length
			? `typically ${p.exam.typicalMonths.map((m) => MONTHS[m - 1]).join('/')}`
			: 'offered year-round';
		return [p.exam.eligibility, months].filter(Boolean).join(' · ');
	}
	function addPreset(p: GoalPreset) {
		pushGoal({
			label: p.label,
			category: p.category,
			cadencePerWeek: p.cadencePerWeek,
			durationMin: p.durationMin,
			preferredWindow: p.preferredWindow ?? 'anytime',
			commuteMin: 0
		});
	}

	// ── Exam meta-flow: pick exam → slot-pinned practice + confirm reminder ───
	let examDialog = $state<GoalPreset | null>(null);
	let examDate = $state('');
	let examBusy = $state(false);
	let examPlans = $state<ExamPlan[]>([]);
	let confirmPlan = $state<ExamPlan | null>(null);
	let confirmDate = $state('');
	let confirmSlot = $state('');

	async function loadExamPlans() {
		if (!auth.isLoggedIn) return;
		try {
			examPlans = await api.getExamPlans();
		} catch {
			/* optional section */
		}
	}
	onMount(loadExamPlans);

	async function startExamPlan() {
		if (!examDialog) return;
		examBusy = true;
		try {
			await api.createExamPlan({
				examId: examDialog.id,
				examDate: examDate || undefined
			});
			// The server added the practice goal + a fresh schedule; mirror locally.
			addPreset(examDialog);
			toast.success(
				`${examDialog.label} planned — practice pinned to the exam's sitting time, and Pendi will remind you to confirm your slot.`
			);
			examDialog = null;
			examDate = '';
			await loadExamPlans();
		} catch {
			toast.error("Couldn't set up the exam plan.");
		} finally {
			examBusy = false;
		}
	}

	function presetOf(plan: ExamPlan): GoalPreset | undefined {
		return EXAM_PRESETS.find((p) => p.id === plan.examId);
	}

	async function confirmExam() {
		if (!confirmPlan || !confirmDate || !confirmSlot) return;
		examBusy = true;
		try {
			await api.confirmExamPlan(confirmPlan.id, {
				examDate: confirmDate,
				slotLabel: confirmSlot
			});
			toast.success('Slot confirmed — practice now trains at the real sitting time.');
			confirmPlan = null;
			await loadExamPlans();
		} catch {
			toast.error("Couldn't confirm the slot.");
		} finally {
			examBusy = false;
		}
	}

	let aiItems = $state<
		{
			label: string;
			category: GoalCategory;
			durationMin: number;
			cadencePerWeek: number;
			preferredWindow: TimeWindow;
			blurb: string;
		}[]
	>([]);
	let aiLoading = $state(false);
	let aiHidden = $state(false);
	async function moreIdeas() {
		aiLoading = true;
		try {
			const res = await api.suggest('goals');
			if (!res.aiAvailable) {
				aiHidden = true;
				toast.info('Connect an AI key to get personalized ideas.');
				return;
			}
			aiItems = res.goals;
			if (!res.goals.length) toast.info('No new ideas right now — your goals look great.');
		} catch {
			toast.error("Couldn't fetch ideas just now.");
		} finally {
			aiLoading = false;
		}
	}
	function remove(label: string) {
		$formData.goals = $formData.goals.filter((g) => g.label !== label);
	}
	function setCat(label: string, c: GoalCategory) {
		$formData.goals = $formData.goals.map((g) => (g.label === label ? { ...g, category: c } : g));
	}
	function setWindow(label: string, w: TimeWindow) {
		$formData.goals = $formData.goals.map((g) =>
			g.label === label ? { ...g, preferredWindow: w } : g
		);
	}

	// ── Preferred days: pin a goal to exact weekdays (else Pendi spreads the
	// cadence evenly — the engine honors byDays outright when set). ──────────
	const WEEK: { v: Weekday; l: string; full: string }[] = [
		{ v: 'MO', l: 'M', full: 'Monday' },
		{ v: 'TU', l: 'T', full: 'Tuesday' },
		{ v: 'WE', l: 'W', full: 'Wednesday' },
		{ v: 'TH', l: 'T', full: 'Thursday' },
		{ v: 'FR', l: 'F', full: 'Friday' },
		{ v: 'SA', l: 'S', full: 'Saturday' },
		{ v: 'SU', l: 'S', full: 'Sunday' }
	];
	const weekOrder = (d: Weekday) => WEEK.findIndex((w) => w.v === d);
	function toggleDay(label: string, day: Weekday) {
		$formData.goals = $formData.goals.map((g) => {
			if (g.label !== label) return g;
			const cur = g.byDays ?? [];
			const next = cur.includes(day)
				? cur.filter((d) => d !== day)
				: [...cur, day].sort((a, b) => weekOrder(a) - weekOrder(b));
			// Picked days ARE the cadence; clearing them returns to auto-spread.
			return next.length
				? { ...g, byDays: next, cadencePerWeek: next.length }
				: { ...g, byDays: undefined };
		});
	}
	function setCadence(label: string, n: number) {
		// Choosing a frequency means "let Pendi spread it" — explicit days clear.
		$formData.goals = $formData.goals.map((g) =>
			g.label === label ? { ...g, cadencePerWeek: n, byDays: undefined } : g
		);
	}

	const catIcon = (c: GoalCategory) =>
		GOAL_CATEGORIES.find((x) => x.v === c)?.icon ?? GOAL_CATEGORIES[0].icon;

	// Live "didn't fit" advisory — the pure engine tells us exactly what won't fit
	// the current week, so the warning matches what the schedule will actually do.
	const unfit = $derived.by(() => {
		try {
			return unplacedGoals($state.snapshot($formData) as OnboardingProfile);
		} catch {
			return [] as string[];
		}
	});
</script>

<div class="space-y-4">
	<div>
		<Label>What do you want in your days?</Label>
		<p class="text-sm text-muted-foreground">
			Add as many as you like — there's no cap. Each goal's <strong>category</strong> sets a
			research-backed best time of day (exercise leans morning, reading leans evening); set a
			<strong>preferred window</strong> to override it.
		</p>
	</div>

	<Tabs.Root bind:value={tab.value} class="w-full">
		<Tabs.List class="grid w-full grid-cols-2">
			<Tabs.Trigger value="yours">Your hobbies</Tabs.Trigger>
			<Tabs.Trigger value="suggestions">Suggestions</Tabs.Trigger>
		</Tabs.List>

		<Tabs.Content value="yours" class="space-y-4 pt-3">
			<!-- Add row -->
			<div class="flex flex-wrap gap-2">
				<Input
					class="min-w-40 flex-1"
					bind:value={draft}
					placeholder="Add a hobby — e.g. cardio, piano, read"
					onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), add())}
				/>
				<Select.Root type="single" bind:value={draftCat}>
					<Select.Trigger class="w-40">{GOAL_LABEL[draftCat]}</Select.Trigger>
					<Select.Content>
						{#each GOAL_CATEGORIES as c (c.v)}
							<Select.Item value={c.v} label={c.l} />
						{/each}
					</Select.Content>
				</Select.Root>
				<Button type="button" variant="outline" size="icon" onclick={add}>
					<Plus class="size-4" />
				</Button>
			</div>

			{#if $formData.goals.length}
				<ul class="space-y-2">
					{#each $formData.goals as g (g.label)}
						{@const Icon = catIcon(g.category)}
						<li class="space-y-3 rounded-xl border p-3">
							<div class="flex items-center gap-3">
								<span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
									<Icon class="size-4" />
								</span>
								<p class="flex-1 truncate text-sm font-medium capitalize">{g.label}</p>
								<Button
									type="button"
									variant="ghost"
									size="icon"
									class="text-destructive"
									onclick={() => remove(g.label)}
								>
									<Trash2 class="size-4" />
								</Button>
							</div>
							<div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
								<div class="space-y-1">
									<Label class="text-xs">Category</Label>
									<Select.Root
										type="single"
										value={g.category}
										onValueChange={(v) => setCat(g.label, v as GoalCategory)}
									>
										<Select.Trigger class="w-full min-w-0">
											<span class="truncate">{GOAL_LABEL[g.category]}</span>
										</Select.Trigger>
										<Select.Content>
											{#each GOAL_CATEGORIES as c (c.v)}
												<Select.Item value={c.v} label={c.l} />
											{/each}
										</Select.Content>
									</Select.Root>
								</div>
								<div class="space-y-1">
									<Label class="text-xs">Preferred time</Label>
									<Select.Root
										type="single"
										value={g.preferredWindow}
										onValueChange={(v) => setWindow(g.label, v as TimeWindow)}
									>
										<Select.Trigger class="w-full min-w-0">
											<span class="truncate">{WINDOW_LABEL[g.preferredWindow]}</span>
										</Select.Trigger>
										<Select.Content>
											{#each WINDOWS as w (w.v)}
												<Select.Item value={w.v} label={w.l} />
											{/each}
										</Select.Content>
									</Select.Root>
								</div>
								<div class="space-y-1">
									<Label class="text-xs">How often</Label>
									<Select.Root
										type="single"
										value={String(g.cadencePerWeek)}
										onValueChange={(v) => setCadence(g.label, Number(v))}
									>
										<Select.Trigger class="w-full min-w-0">
											<span class="truncate">
												{g.byDays?.length
													? g.byDays
															.map((d) => WEEK.find((w) => w.v === d)?.full.slice(0, 3))
															.join(', ')
													: cadenceText(g.cadencePerWeek)}
											</span>
										</Select.Trigger>
										<Select.Content>
											<Select.Item value="7" label="daily" />
											<Select.Item value="3" label="a few times a week" />
											<Select.Item value="1" label="weekly" />
										</Select.Content>
									</Select.Root>
								</div>
								<div class="space-y-1">
									<Label class="text-xs" for="dur-{g.label}">Minutes</Label>
									<Input
										id="dur-{g.label}"
										type="number"
										min="5"
										max="480"
										step="5"
										bind:value={g.durationMin}
									/>
								</div>
								<div class="space-y-1">
									<Label class="text-xs" for="commute-{g.label}">Commute (min)</Label>
									<Input
										id="commute-{g.label}"
										type="number"
										min="0"
										max="240"
										step="5"
										bind:value={g.commuteMin}
									/>
								</div>
							</div>
							{#if g.cadencePerWeek < 7 || g.byDays?.length}
								<div class="space-y-1">
									<Label class="text-xs">
										Preferred days
										<span class="text-muted-foreground font-normal">
											{g.byDays?.length ? '· pinned' : '· auto — Pendi spreads them'}
										</span>
									</Label>
									<div class="flex gap-1">
										{#each WEEK as d (d.v)}
											{@const on = g.byDays?.includes(d.v) ?? false}
											<button
												type="button"
												title={d.full}
												aria-label="{d.full}{on ? ' — on' : ''}"
												aria-pressed={on}
												class="flex size-8 items-center justify-center rounded-full border text-xs font-medium transition-colors {on
													? 'border-primary bg-primary/15 text-primary'
													: 'text-muted-foreground hover:bg-muted'}"
												onclick={() => toggleDay(g.label, d.v)}
											>
												{d.l}
											</button>
										{/each}
									</div>
								</div>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}

			{#if unfit.length}
				<div
					class="flex items-start gap-2 rounded-xl border bg-muted/50 p-3 text-sm text-muted-foreground"
				>
					<Info class="mt-0.5 size-4 shrink-0" />
					<p>
						These don't currently fit your week, so Pendi will leave them out rather than overlap
						them:
						<strong class="text-foreground capitalize">{unfit.join(', ')}</strong>. Try a shorter
						duration, a lower frequency, or freeing up a commitment.
					</p>
				</div>
			{/if}
		</Tabs.Content>

		<Tabs.Content value="suggestions" class="space-y-5 pt-3">
			{#if examPresets.length}
				<div class="space-y-2">
					<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
						Exams you could prepare for
					</p>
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
					<p class="text-xs text-muted-foreground">
						Exam practice gets pinned to the exam's usual sitting times — training your brain for
						the hour it has to perform.
					</p>
				</div>
			{/if}

			{#if workoutPresets.length}
				<div class="space-y-2">
					<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Workouts</p>
					<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
						{#each workoutPresets as p (p.id)}
							<SuggestionChip
								label={p.label}
								blurb={p.blurb}
								icon={GOAL_CATEGORIES.find((c) => c.v === p.category)?.icon}
								onadd={() => addPreset(p)}
							/>
						{/each}
					</div>
				</div>
			{/if}

			{#if hobbyPresets.length}
				<div class="space-y-2">
					<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
						Hobbies & life
					</p>
					<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
						{#each hobbyPresets as p (p.id)}
							<SuggestionChip
								label={p.label}
								blurb={p.blurb}
								icon={GOAL_CATEGORIES.find((c) => c.v === p.category)?.icon}
								onadd={() => addPreset(p)}
							/>
						{/each}
					</div>
				</div>
			{/if}

			{#if aiItems.length}
				<div class="space-y-2">
					<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
						Ideas for you
					</p>
					<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
						{#each aiItems as s (s.label)}
							<SuggestionChip
								label={s.label}
								blurb={s.blurb}
								icon={GOAL_CATEGORIES.find((c) => c.v === s.category)?.icon}
								onadd={() => {
									pushGoal({
										label: s.label,
										category: s.category,
										cadencePerWeek: s.cadencePerWeek,
										durationMin: s.durationMin,
										preferredWindow: s.preferredWindow,
										commuteMin: 0
									});
									aiItems = aiItems.filter((x) => x.label !== s.label);
								}}
							/>
						{/each}
					</div>
				</div>
			{/if}

			{#if !aiHidden}
				<Button
					type="button"
					variant="outline"
					size="sm"
					class="gap-1.5"
					disabled={aiLoading}
					onclick={moreIdeas}
				>
					{#if aiLoading}<Clock class="size-3.5 animate-spin" /> Thinking…{:else}<Sparkles
							class="size-3.5"
						/> More ideas{/if}
				</Button>
			{/if}
		</Tabs.Content>
	</Tabs.Root>

	{#if examPlans.length}
		<div class="space-y-2">
			<Label>Exam plans</Label>
			<ul class="space-y-2">
				{#each examPlans as plan (plan.id)}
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
		</div>
	{/if}
</div>

<!-- Exam plan dialog: details + optional known date. -->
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
						Practice ({examDialog.durationMin} min, {cadenceText(examDialog.cadencePerWeek)}) gets
						pinned to the exam's usual sitting time — training your brain for the hour it has to
						perform. When admit cards come out, Pendi reminds you to confirm the real slot and
						re-pins your practice.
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
					<Button type="button" disabled={examBusy} onclick={startExamPlan}>
						{examBusy ? 'Setting up…' : 'Start prep plan'}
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
						disabled={examBusy || !confirmDate || !confirmSlot}
						onclick={confirmExam}
					>
						{examBusy ? 'Confirming…' : 'Confirm'}
					</Button>
				</div>
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>
