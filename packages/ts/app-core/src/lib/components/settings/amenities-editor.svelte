<script lang="ts">
	import { tick } from 'svelte';
	import type { SuperForm } from 'sveltekit-superforms';
	import type { Amenity, Goal, OnboardingProfile } from '@pendi/types';
	import { filterAmenityPresets, seedResourceGroups, type AmenityPreset } from '@pendi/presets';
	import * as Form from '@pendi/ui/form';
	import * as Tabs from '@pendi/ui/tabs';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Button } from '@pendi/ui/button';
	import LifeSection from '$lib/components/life-section.svelte';
	import {
		Plus,
		Sparkles,
		Clock,
		ChevronRight,
		Trash2,
		Check,
		CheckCheck,
		type Icon as LucideIcon
	} from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { api } from '$lib/api.js';
	import { trackerState } from '$lib/tracker-state.svelte.js';
	import { subscription } from '$lib/subscription.svelte.js';
	import { useSyncedTab } from '$lib/use-synced-tab.svelte.js';
	import { consumeLifeIntent, lifeIntent } from '$lib/life-intent.svelte.js';
	import ResponsiveModal from '@pendi/ui/responsive-modal';

	// Distinct URL param so this nested tab never collides with an outer
	// useSyncedTab when hosted under the Life view's tabs.
	const tab = useSyncedTab(['yours', 'suggestions'] as const, 'yours', 'amenityTab');
	import {
		AMENITY_CATEGORIES,
		AMENITY_ICON,
		GOAL_CATEGORIES,
		RESOURCE_GROUP_COPY
	} from './labels.js';
	import SuggestionChip from './suggestion-chip.svelte';
	import ActivityResources, { MEDIA_SEEDS } from './activity-resources.svelte';

	// `goals` (the "what you do" act) seeds per-activity resource ideas ("For your
	// workouts…"). `title` makes the editor own a section header (the Life tab):
	// your amenities show on their own, calm, and every way to ADD (quick-add,
	// seeded ideas, the suggestions catalog) lives behind the header's `+ Add` in
	// a platform sheet/dialog, so the page never opens on a wall of suggestions.
	// Without `title` (onboarding) the add controls stay inline.
	let {
		form,
		goals = [],
		title,
		subtitle,
		icon
	}: {
		form: SuperForm<OnboardingProfile>;
		goals?: Goal[];
		title?: string;
		subtitle?: string;
		icon?: typeof LucideIcon;
	} = $props();
	const { form: formData } = form;

	// Add surface (Life tab): the header's `+ Add` opens it; the quick-add field
	// autofocuses so the keyboard path is one tap, one type, Enter.
	let addOpen = $state(false);
	let sectionOpen = $state(false);
	let inputEl = $state<HTMLInputElement | null>(null);
	$effect(() => {
		if (addOpen) void tick().then(() => inputEl?.focus());
	});

	// A chat "Edit in form" hand-off for an amenity: amenities edit inline in the
	// list (category/tags on the row), so expand the section to surface the item
	// the card named. Safe to consume directly — no intent exists in onboarding.
	$effect(() => {
		if (!lifeIntent.current) return;
		if (consumeLifeIntent('amenity')) sectionOpen = true;
	});

	// Seeded suggestions grouped by the distinct activity kinds the user has,
	// excluding what they already own. The link is never stored — re-derived here.
	const seededGroups = $derived(
		seedResourceGroups(
			goals.map((g) => g.category),
			$formData.amenities
		)
	);
	const goalIcon = (c: Goal['category']) =>
		GOAL_CATEGORIES.find((x) => x.v === c)?.icon ?? GOAL_CATEGORIES[0].icon;
	// First group open, the rest a tap away — bounds the scroll regardless of how
	// many activities were declared.
	let collapsed = $state<Record<string, boolean>>({});
	const isOpen = (cat: string, i: number) => collapsed[cat] ?? i === 0;

	const has = (label: string) =>
		$formData.amenities.some((a) => a.label.toLowerCase() === label.toLowerCase());

	function push(a: Amenity) {
		if (has(a.label)) return;
		$formData.amenities = [...$formData.amenities, a];
	}
	function remove(label: string) {
		$formData.amenities = $formData.amenities.filter((a) => a.label !== label);
	}

	// Ambient capture, the SOLE explicit mark in the tracker system: an amenity has
	// no interaction to derive use from, so "did I use this today" is a one-tap +1
	// into the shared per-day counter (a Tracker over this amenity fills itself).
	// Amenities have no id — keyed by `label` (renaming orphans history, acceptable).
	// Only on the live Life tab (`title`), never onboarding. Additive by design.
	let marking = $state<Set<string>>(new Set());
	let markedToday = $state<Set<string>>(new Set());
	async function markUsed(a: Amenity) {
		if (marking.has(a.label)) return;
		marking = new Set(marking).add(a.label);
		try {
			await api.markActivity({ system: 'amenity', ref: a.label });
			trackerState.invalidateSignal('amenity', a.label);
			markedToday = new Set(markedToday).add(a.label);
			toast.success(`Marked ${a.label} used today`);
		} catch {
			toast.error("Couldn't log that just now.");
		} finally {
			marking = new Set([...marking].filter((x) => x !== a.label));
		}
	}

	// ── Free-text add: optimistic, then capability tags arrive async ──────────
	let draft = $state('');
	function add() {
		const v = draft.trim();
		if (!v || has(v)) {
			draft = '';
			return;
		}
		push({ label: v, category: 'other', tags: [] });
		draft = '';
		void api
			.enrichAmenity(v)
			.then(({ category, tags }) => {
				$formData.amenities = $formData.amenities.map((a) =>
					a.label === v ? { ...a, category, tags } : a
				);
			})
			.catch(() => {});
	}

	// ── Suggestions: curated presets + optional AI "more ideas" ───────────────
	const presetGroups = $derived.by(() => {
		const open = filterAmenityPresets($formData.amenities);
		return AMENITY_CATEGORIES.map((c) => ({
			...c,
			items: open.filter((p) => p.category === c.v)
		})).filter((g) => g.items.length > 0);
	});
	function addPreset(p: AmenityPreset) {
		push({ label: p.label, category: p.category, tags: p.tags, imageUrl: p.imageUrl });
	}

	let aiItems = $state<
		{ label: string; category: Amenity['category']; tags: string[]; blurb: string }[]
	>([]);
	let aiLoading = $state(false);
	let aiHidden = $state(false);
	async function moreIdeas() {
		aiLoading = true;
		try {
			// Pass the in-progress form so ideas work mid-onboarding (no saved
			// profile yet) and build on the bio/self-description the user just gave.
			const res = await api.suggest('amenities', $state.snapshot($formData));
			if (!res.aiAvailable) {
				aiHidden = true;
				toast.info('Connect an AI key to get personalized ideas.');
				return;
			}
			aiItems = res.amenities;
			if (!res.amenities.length) toast.info('No new ideas right now. Your list looks great.');
		} catch {
			toast.error("Couldn't fetch ideas just now.");
		} finally {
			aiLoading = false;
		}
	}
</script>

<!-- The add controls: a quick-add field, the seeded ideas for what you do, and
     the full suggestions catalog. Rendered inline in onboarding, or inside the
     `+ Add` sheet/dialog on the Life tab. -->
{#snippet addPanel()}
	<Tabs.Root bind:value={tab.value} class="w-full">
		<Tabs.List class="grid w-full grid-cols-2">
			<Tabs.Trigger value="yours">Quick add</Tabs.Trigger>
			<Tabs.Trigger value="suggestions">Suggestions</Tabs.Trigger>
		</Tabs.List>

		<Tabs.Content value="yours" class="space-y-4 pt-3">
			<div class="flex gap-2">
				<Input
					bind:ref={inputEl}
					bind:value={draft}
					placeholder="Add anything: gym, balcony, tablet…"
					onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), add())}
				/>
				<Button type="button" variant="outline" onclick={add} aria-label="Add amenity">
					<Plus class="size-4" /> Add
				</Button>
			</div>

			{#if seededGroups.length}
				<!-- Resources as answers to the activities the user declared. -->
				<div class="space-y-2.5">
					{#each seededGroups as group, i (group.category)}
						{@const copy = RESOURCE_GROUP_COPY[group.category]}
						{@const Icon = goalIcon(group.category)}
						{@const open = isOpen(group.category, i)}
						<div class="rounded-xl border p-3">
							<button
								type="button"
								class="flex w-full items-center gap-2.5 text-left"
								aria-expanded={open}
								onclick={() => (collapsed[group.category] = !open)}
							>
								<span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
									<Icon class="size-4" />
								</span>
								<span class="min-w-0 flex-1">
									<span class="block text-sm font-medium">{copy?.title ?? 'For this'}</span>
									{#if copy?.prompt}
										<span class="block truncate text-xs text-muted-foreground">{copy.prompt}</span>
									{/if}
								</span>
								<ChevronRight
									class="size-4 shrink-0 text-muted-foreground transition-transform {open
										? 'rotate-90'
										: ''}"
								/>
							</button>
							{#if open}
								<div class="mt-2.5 space-y-2.5">
									<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
										{#each group.presets as p (p.id)}
											<SuggestionChip
												label={p.label}
												blurb={p.blurb ?? p.tags.slice(0, 3).join(' · ')}
												icon={AMENITY_ICON[p.category]}
												onadd={() => addPreset(p)}
											/>
										{/each}
									</div>
									{#if MEDIA_SEEDS[group.category]}
										<ActivityResources {form} category={group.category} />
									{/if}
								</div>
							{/if}
						</div>
					{/each}
				</div>
			{/if}
		</Tabs.Content>

		<Tabs.Content value="suggestions" class="space-y-5 pt-3">
			{#each presetGroups as group (group.v)}
				<div class="space-y-2">
					<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
						{group.l}
					</p>
					<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
						{#each group.items as p (p.id)}
							<SuggestionChip
								label={p.label}
								blurb={p.blurb ?? p.tags.slice(0, 3).join(' · ')}
								icon={AMENITY_ICON[p.category]}
								onadd={() => addPreset(p)}
							/>
						{/each}
					</div>
				</div>
			{/each}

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
								icon={AMENITY_ICON[s.category]}
								onadd={() => {
									push({ label: s.label, category: s.category, tags: s.tags });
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

<!-- What you actually have. The calm default view; adding never lives here. -->
{#snippet amenityList()}
	{#if $formData.amenities.length}
		<ul class="grid grid-cols-1 gap-2 sm:grid-cols-2">
			{#each $formData.amenities as a (a.label)}
				{@const Icon = AMENITY_ICON[a.category]}
				<li class="flex items-center gap-2.5 rounded-xl border p-2.5">
					{#if a.imageUrl}
						<img
							src={a.imageUrl}
							alt=""
							class="size-9 shrink-0 rounded-md object-cover"
							loading="lazy"
						/>
					{:else}
						<span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
							<Icon class="size-4" />
						</span>
					{/if}
					<span class="min-w-0 flex-1">
						<span class="block truncate text-sm font-medium">{a.label}</span>
						{#if a.tags.length}
							<span class="block truncate text-xs text-muted-foreground"
								>{a.tags.slice(0, 4).join(' · ')}</span
							>
						{/if}
					</span>
					{#if title}
						{@const done = markedToday.has(a.label)}
						<Button
							type="button"
							variant="ghost"
							size="icon"
							class="shrink-0 {done ? 'text-primary' : 'text-muted-foreground hover:text-primary'}"
							disabled={marking.has(a.label)}
							aria-label={done ? `${a.label} marked used today` : `Mark ${a.label} used today`}
							title={done ? 'Used today' : 'Used today?'}
							onclick={() => markUsed(a)}
						>
							{#if done}<CheckCheck class="size-4" />{:else}<Check class="size-4" />{/if}
						</Button>
					{/if}
					<Button
						type="button"
						variant="ghost"
						size="icon"
						class="shrink-0 text-muted-foreground hover:text-destructive"
						aria-label="Remove {a.label}"
						onclick={() => remove(a.label)}
					>
						<Trash2 class="size-4" />
					</Button>
				</li>
			{/each}
		</ul>
	{:else if title}
		<button
			type="button"
			onclick={() => (addOpen = true)}
			class="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed py-5 text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
		>
			<Plus class="size-4" /> Add your spaces and gear
		</button>
	{:else}
		<p class="text-sm text-muted-foreground">
			Nothing yet. Add your spaces and gear, or browse the suggestions tab.
		</p>
	{/if}
{/snippet}

<Form.Field {form} name="amenities">
	{#if title}
		<LifeSection
			{icon}
			{title}
			{subtitle}
			count={$formData.amenities.length}
			bind:open={sectionOpen}
		>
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
			{@render amenityList()}
		</LifeSection>
		<ResponsiveModal
			bind:open={addOpen}
			title={`Add to ${title.toLowerCase()}`}
			description="Your spaces, gear, and games. Pendi plans around what you have."
		>
			{@render addPanel()}
		</ResponsiveModal>
	{:else}
		<Label>What do you have access to?</Label>
		<Form.Description>
			Spaces, gear, and games: a Quest 3 with Beat Saber means rainy-day cardio is still on the
			table.
		</Form.Description>
		{@render addPanel()}
		{@render amenityList()}
	{/if}
	<Form.FieldErrors />
</Form.Field>
