<script lang="ts">
	import { tick } from 'svelte';
	import type { SuperForm } from 'sveltekit-superforms';
	import type {
		OnboardingProfile,
		Goal,
		GoalCategory,
		NatureTag,
		TimeWindow,
		Weekday,
		TaskAppeal
	} from '@pendi/types';
	import { natureDefaultsForCategory, unplacedGoals } from '@pendi/engine';
	import { filterGoalPresets, inferRegion, type GoalPreset } from '@pendi/presets';
	import * as Form from '@pendi/ui/form';
	import * as Select from '@pendi/ui/select';
	import * as Tabs from '@pendi/ui/tabs';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Button } from '@pendi/ui/button';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import WeekdayPicker from '@pendi/ui/weekday-picker';
	import DurationField from '@pendi/ui/duration-field';
	import { ToggleGroup, ToggleGroupItem } from '@pendi/ui/toggle-group';
	import LifeSection from '$lib/components/life-section.svelte';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { Plus, Trash2, Info, Sparkles, Clock, type Icon as LucideIcon } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { api } from '$lib/api.js';
	import { subscription } from '$lib/subscription.svelte.js';
	import { useSyncedTab } from '$lib/use-synced-tab.svelte.js';
	import { consumeLifeIntent, lifeIntent } from '$lib/life-intent.svelte.js';

	// Distinct URL param so this nested tab never collides with an outer
	// useSyncedTab when hosted under the Life view's tabs.
	const tab = useSyncedTab(['yours', 'suggestions'] as const, 'yours', 'hobbyTab');
	import { GOAL_CATEGORIES, GOAL_LABEL, WINDOWS, WINDOW_LABEL, WEEKDAY_LABEL } from './labels.js';
	import SuggestionChip from './suggestion-chip.svelte';

	// 'onboarding' = the narrative "what you do" act: capture label, category,
	// a coarse cadence and an OPTIONAL preferred time (+ nature chips); the
	// engine fills sensible defaults and the deep scheduling (days, minutes,
	// commute) is deferred to the Life tab ('manage', the full editor).
	// `title` makes the editor own a collapsible section header (the Life tab):
	// your practices show on their own, and every way to ADD (quick-add, the
	// suggestions catalog) lives behind the header's `+ Add` in a sheet/dialog.
	// Without `title` (onboarding) the add controls stay inline.
	let {
		form,
		variant = 'manage',
		title,
		subtitle,
		icon
	}: {
		form: SuperForm<OnboardingProfile>;
		variant?: 'onboarding' | 'manage';
		title?: string;
		subtitle?: string;
		icon?: typeof LucideIcon;
	} = $props();
	const { form: formData } = form;
	const deep = $derived(variant === 'manage');

	let draft = $state('');
	let draftCat = $state<GoalCategory>('exercise');

	// Add surface (Life tab): the header's `+ Add` opens it; the quick-add field
	// autofocuses so the keyboard path is one tap, one type, Enter.
	let addOpen = $state(false);
	let sectionOpen = $state(false);
	let inputEl = $state<HTMLInputElement | null>(null);
	$effect(() => {
		if (addOpen) void tick().then(() => inputEl?.focus());
	});

	// A chat "Edit in form" hand-off for a recurring practice: practices edit
	// inline in the list, so expand the section to surface the item the card
	// named. Safe to consume directly — no intent exists in onboarding.
	$effect(() => {
		if (!lifeIntent.current) return;
		if (consumeLifeIntent('practice')) sectionOpen = true;
	});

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
	// Exams live on the Life tab as OBLIGATION PURSUITS now — an exam is
	// never a hobby, so this page only offers genuine practices.
	const presets = $derived(
		filterGoalPresets({
			age: $formData.age,
			region: inferRegion($formData.location),
			exclude: $formData.goals.map((g) => g.label)
		})
	);
	const workoutPresets = $derived(presets.filter((p) => !p.exam && p.id.startsWith('workout-')));
	const hobbyPresets = $derived(presets.filter((p) => !p.exam && p.id.startsWith('hobby-')));

	// Nature tags — the user's reading of each practice; combinable (a board
	// game night is social+leisure; volunteering social+obligation).
	const NATURE_CHIPS: { v: NatureTag; l: string; d: string }[] = [
		{ v: 'personal', l: 'For me', d: 'your own time' },
		{ v: 'social', l: 'With people', d: 'counts as social time' },
		{ v: 'obligation', l: 'An obligation', d: 'owed, under your ceiling' },
		{ v: 'leisure', l: 'Leisure', d: 'restorative play, not effort' }
	];
	const natureOrder = (t: string) => NATURE_CHIPS.findIndex((n) => n.v === t);
	function setNatures(g: Goal, next: NatureTag[]) {
		const sorted = [...next].sort((a, b) => natureOrder(a) - natureOrder(b));
		$formData.goals = $formData.goals.map((x) =>
			x.label === g.label ? { ...x, natures: sorted } : x
		);
	}

	// Per-practice appeal — the person's own call on THIS practice; tap again
	// to clear (docs/ATTENTION_STYLE.md: never assumed from the category).
	function toggleAppeal(g: Goal, v: TaskAppeal) {
		const next = g.appeal === v ? undefined : v;
		$formData.goals = $formData.goals.map((x) =>
			x.label === g.label ? { ...x, appeal: next } : x
		);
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
			// Pass the in-progress form so ideas work mid-onboarding (no saved
			// profile yet) and build on the bio/self-description the user just gave.
			const res = await api.suggest('goals', $state.snapshot($formData));
			if (!res.aiAvailable) {
				aiHidden = true;
				toast.info('Connect an AI key to get personalized ideas.');
				return;
			}
			aiItems = res.goals;
			if (!res.goals.length) toast.info('No new ideas right now. Your goals look great.');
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
	function setDuration(label: string, n: number) {
		$formData.goals = $formData.goals.map((g) =>
			g.label === label ? { ...g, durationMin: n } : g
		);
	}
	function setCommute(label: string, n: number) {
		$formData.goals = $formData.goals.map((g) => (g.label === label ? { ...g, commuteMin: n } : g));
	}

	// ── How often + preferred days, one legible model: a frequency means "let
	// Pendi spread it"; pinning exact days means the days ARE the cadence (the
	// engine honors byDays outright when set). The two can't contradict: the
	// frequency segment always derives from the same number the days drive. ──
	const FREQUENCIES = [
		{ value: '7', label: 'Daily' },
		{ value: '3', label: 'A few a week' },
		{ value: '1', label: 'Weekly' }
	];
	// Bucket thresholds: 7 days is daily, 2+ reads as "a few a week", 1 weekly —
	// so pinning e.g. Mon+Wed never highlights a frequency that contradicts it.
	const cadenceBucket = (n: number) => (n >= 7 ? '7' : n >= 2 ? '3' : '1');
	function setDays(label: string, days: Weekday[]) {
		// Picked days ARE the cadence; clearing them returns to auto-spread.
		$formData.goals = $formData.goals.map((g) => {
			if (g.label !== label) return g;
			return days.length
				? { ...g, byDays: days, cadencePerWeek: days.length }
				: { ...g, byDays: undefined };
		});
	}
	function setCadence(label: string, n: number) {
		// Choosing a frequency means "let Pendi spread it" — explicit days clear.
		pinned = { ...pinned, [label]: false };
		$formData.goals = $formData.goals.map((g) =>
			g.label === label ? { ...g, cadencePerWeek: n, byDays: undefined } : g
		);
	}
	// Spread-vs-pin is a UI choice until days are actually picked (no days yet
	// = still auto-spread in the data), so it rides local state seeded from
	// whether the goal has pinned days.
	let pinned = $state<Record<string, boolean>>({});
	const isPinned = (g: Goal) => pinned[g.label] ?? Boolean(g.byDays?.length);
	function setPinned(g: Goal, on: boolean) {
		pinned = { ...pinned, [g.label]: on };
		if (!on && g.byDays?.length) {
			// Back to auto-spread: the derived per-week count survives, the pins go.
			$formData.goals = $formData.goals.map((x) =>
				x.label === g.label ? { ...x, byDays: undefined } : x
			);
		}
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

<!-- Add controls: a quick-add row and the suggestions catalog. Rendered inline in
     onboarding, or inside the `+ Add` sheet/dialog on the Life tab. -->
{#snippet addPanel()}
	<Tabs.Root bind:value={tab.value} class="w-full">
		<Tabs.List class="grid w-full grid-cols-2">
			<Tabs.Trigger value="yours">Quick add</Tabs.Trigger>
			<Tabs.Trigger value="suggestions">Suggestions</Tabs.Trigger>
		</Tabs.List>

		<Tabs.Content value="yours" class="space-y-4 pt-3">
			<div class="flex flex-wrap gap-2">
				<Input
					bind:ref={inputEl}
					class="min-w-40 flex-1"
					bind:value={draft}
					placeholder="Add a practice: cardio, piano, read"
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
				<Button type="button" variant="outline" aria-label="Add practice" onclick={add}>
					<Plus class="size-4" /> Add
				</Button>
			</div>
		</Tabs.Content>

		<Tabs.Content value="suggestions" class="space-y-5 pt-3">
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
						Practices & life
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

			{#if !aiHidden && subscription.aiEntitled}
				<Button
					type="button"
					variant="ghost"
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
{/snippet}

<!-- Your practices: the rich per-goal editor. The calm default view; adding lives
     behind + Add, never here. -->
{#snippet goalList()}
	{#if $formData.goals.length}
		<ul class="space-y-2">
			{#each $formData.goals as g, i (g.label)}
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
							class="text-muted-foreground hover:text-destructive"
							aria-label="Remove {g.label}"
							onclick={() => remove(g.label)}
						>
							<Trash2 class="size-4" />
						</Button>
					</div>
					<!-- Onboarding shows exactly 3 cells → a clean 3-up from sm; the deep
					     editor's 5 cells keep the 2-then-3 responsive wrap. -->
					<div
						class={deep
							? 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3'
							: 'grid grid-cols-1 gap-3 sm:grid-cols-3'}
					>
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
						<!-- Shown in BOTH variants: auto-placement without ever asking "when
						     do you prefer this?" reads as the engine deciding for you. It
						     defaults to "anytime" so it stays optional, never a question. -->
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
						{#if deep}
							<!-- These two write straight into the shared profile form, and the
							     stepper's centre is typeable, so "12.5" reaches a `.int()` field
							     and the whole Life tab stops saving. The tab's notice names this
							     section either way; the field says which one it was. DurationField
							     carries no formsnap control props, so its field wraps only the
							     errors — the same split breaks-fields and commitments use. -->
							<div class="space-y-1">
								<Label class="text-xs" for="dur-{g.label}">Minutes per session</Label>
								<DurationField
									id="dur-{g.label}"
									min={5}
									max={480}
									step={5}
									value={g.durationMin}
									onValueChange={(v) => setDuration(g.label, v ?? 5)}
									aria-label="Minutes per session"
								/>
								<Form.Field {form} name="goals[{i}].durationMin" class="space-y-1">
									<Form.FieldErrors />
								</Form.Field>
							</div>
							<div class="space-y-1">
								<Label class="text-xs" for="commute-{g.label}">Commute</Label>
								<DurationField
									id="commute-{g.label}"
									max={240}
									value={g.commuteMin}
									onValueChange={(v) => setCommute(g.label, v ?? 0)}
									aria-label="Commute"
								/>
								<Form.Field {form} name="goals[{i}].commuteMin" class="space-y-1">
									<Form.FieldErrors />
								</Form.Field>
							</div>
						{/if}
					</div>
					<div class="space-y-1.5">
						<Label class="text-xs">How often</Label>
						<SegmentedControl
							value={cadenceBucket(g.cadencePerWeek)}
							onValueChange={(v) => v && setCadence(g.label, Number(v))}
							items={FREQUENCIES}
							size="sm"
							aria-label="How often"
						/>
						{#if deep && (g.cadencePerWeek < 7 || g.byDays?.length)}
							<SegmentedControl
								value={isPinned(g) ? 'pin' : 'spread'}
								onValueChange={(v) => v && setPinned(g, v === 'pin')}
								items={[
									{ value: 'spread', label: 'Pendi spreads them' },
									{ value: 'pin', label: 'Pin exact days' }
								]}
								size="sm"
								aria-label="Spread across the week or pin exact days"
							/>
							{#if isPinned(g)}
								<WeekdayPicker
									value={g.byDays ?? []}
									onValueChange={(v) => setDays(g.label, v as Weekday[])}
									size="sm"
									quickSets
									aria-label="Preferred days"
								/>
								<p class="text-muted-foreground text-xs">
									{#if g.byDays?.length}
										Pinned: {g.byDays.map((d) => WEEKDAY_LABEL[d]).join(' · ')}. That's your {g
											.byDays.length}×/week.
									{:else}
										Pick the days; how often follows from them.
									{/if}
								</p>
							{/if}
						{/if}
					</div>
					<div class="space-y-1">
						<Label class="text-xs">
							What kind of time
							<span class="text-muted-foreground font-normal">
								{g.natures?.length ? '· yours' : '· default, your call to change'}
							</span>
						</Label>
						<!-- Never auto-labelled: leetcode is work for most, leisure for
						     some. Unset shows the category's mechanical default. -->
						<ToggleGroup
							type="multiple"
							value={[...(g.natures ?? natureDefaultsForCategory(g.category))]}
							onValueChange={(v) => setNatures(g, v as NatureTag[])}
							class="flex-wrap"
							aria-label="What kind of time"
						>
							{#each NATURE_CHIPS as n (n.v)}
								<ToggleGroupItem
									value={n.v}
									size="sm"
									variant="outline"
									title={n.d}
									class="rounded-full px-3 text-xs flex-none"
								>
									{n.l}
								</ToggleGroupItem>
							{/each}
						</ToggleGroup>
					</div>
					<div class="space-y-1">
						<Label class="text-xs">
							How it sits with you
							<span class="text-muted-foreground font-normal">(optional)</span>
						</Label>
						<SegmentedControl
							value={g.appeal ?? ''}
							onValueChange={(v) =>
								v || g.appeal ? toggleAppeal(g, (v || g.appeal) as TaskAppeal) : undefined}
							items={[
								{ value: 'dread', label: 'Not my thing' },
								{ value: 'love', label: 'Love it' }
							]}
							size="sm"
							aria-label="How it sits with you"
						/>
					</div>
				</li>
			{/each}
		</ul>
	{:else if title}
		<button
			type="button"
			onclick={() => (addOpen = true)}
			class="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed py-5 text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
		>
			<Plus class="size-4" /> Add a practice
		</button>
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
{/snippet}

<div class="space-y-4">
	{#if title}
		<LifeSection {icon} {title} {subtitle} count={$formData.goals.length} bind:open={sectionOpen}>
			{#snippet actions()}
				<Button
					type="button"
					variant="outline"
					size="sm"
					class="shrink-0"
					onclick={() => (addOpen = true)}
				>
					<Plus class="size-4" /> Add
				</Button>
			{/snippet}
			{@render goalList()}
		</LifeSection>
		<ResponsiveModal
			bind:open={addOpen}
			title={`Add to ${title.toLowerCase()}`}
			description="Practices you want to keep showing up for. Name one, or browse the suggestions."
		>
			{@render addPanel()}
		</ResponsiveModal>
	{:else}
		<div>
			{#if deep}
				<Label>What do you want in your days?</Label>
			{/if}
			<p class="text-sm text-muted-foreground">
				{#if deep}
					Each one's <strong>category</strong> picks a research-backed time of day; set a
					<strong>preferred window</strong> to override it.
				{:else}
					Just name them and say roughly how often. Pendi handles the when, and you can fine-tune
					the timing later.
				{/if}
			</p>
		</div>
		{@render addPanel()}
		{@render goalList()}
	{/if}
</div>
