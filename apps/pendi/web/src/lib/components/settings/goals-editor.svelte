<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import type { OnboardingProfile, Goal, GoalCategory, TimeWindow } from '@pendi/types';
	import { unplacedGoals } from '@pendi/engine';
	import { filterGoalPresets, inferRegion, type GoalPreset } from '@pendi/presets';
	import * as Select from '@pendi/ui/select';
	import * as Tabs from '@pendi/ui/tabs';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Button } from '@pendi/ui/button';
	import { Plus, Trash2, Info, GraduationCap, Sparkles, Clock } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { api } from '$lib/api';
	import { GOAL_CATEGORIES, GOAL_LABEL, WINDOWS, WINDOW_LABEL, cadenceText } from './labels';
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
	const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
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

	let aiItems = $state<
		{ label: string; category: GoalCategory; durationMin: number; cadencePerWeek: number; preferredWindow: TimeWindow; blurb: string }[]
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

	<Tabs.Root value="yours" class="w-full">
		<Tabs.List class="grid w-full grid-cols-2">
			<Tabs.Trigger value="yours">Your goals</Tabs.Trigger>
			<Tabs.Trigger value="suggestions">Suggestions</Tabs.Trigger>
		</Tabs.List>

		<Tabs.Content value="yours" class="space-y-4 pt-3">
	<!-- Add row -->
	<div class="flex flex-wrap gap-2">
		<Input
			class="min-w-40 flex-1"
			bind:value={draft}
			placeholder="Add a goal — e.g. cardio, piano, read"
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
					<div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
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
								onValueChange={(v) => (g.cadencePerWeek = Number(v))}
							>
								<Select.Trigger class="w-full min-w-0">
									<span class="truncate">{cadenceText(g.cadencePerWeek)}</span>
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
				These don't currently fit your week, so Pendi will leave them out rather than overlap them:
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
					<div class="grid gap-2 sm:grid-cols-2">
						{#each examPresets as p (p.id)}
							<SuggestionChip
								label={p.label}
								blurb={presetBlurb(p)}
								icon={GraduationCap}
								onadd={() => addPreset(p)}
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
					<div class="grid gap-2 sm:grid-cols-2">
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
					<div class="grid gap-2 sm:grid-cols-2">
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
					<div class="grid gap-2 sm:grid-cols-2">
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
</div>
