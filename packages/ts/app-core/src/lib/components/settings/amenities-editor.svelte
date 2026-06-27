<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import type { Amenity, Goal, OnboardingProfile } from '@pendi/types';
	import { filterAmenityPresets, seedResourceGroups, type AmenityPreset } from '@pendi/presets';
	import * as Form from '@pendi/ui/form';
	import * as Tabs from '@pendi/ui/tabs';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Button } from '@pendi/ui/button';
	import SectionHeader from '@pendi/ui/section-header';
	import {
		Plus,
		Sparkles,
		Clock,
		ChevronRight,
		Trash2,
		type Icon as LucideIcon
	} from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { api } from '$lib/api.js';
	import { useSyncedTab } from '$lib/use-synced-tab.svelte.js';

	// Distinct URL param so this nested tab never collides with an outer
	// useSyncedTab when hosted under the Goals view's tabs.
	const tab = useSyncedTab(['yours', 'suggestions'] as const, 'yours', 'amenityTab');
	import {
		AMENITY_CATEGORIES,
		AMENITY_ICON,
		GOAL_CATEGORIES,
		RESOURCE_GROUP_COPY
	} from './labels.js';
	import SuggestionChip from './suggestion-chip.svelte';
	import ActivityResources, { MEDIA_SEEDS } from './activity-resources.svelte';

	// `goals` (the "what you do" act) makes Act 3 narrative: it seeds per-activity
	// resource groups ("For your workouts…") as answers to what the user declared.
	// Empty (the default) → the editor behaves as a plain amenity list.
	// Passing `title` makes the editor own its section header (the Life tab): the
	// `+ Add` lives in that header and reveals the quick-add field. Without `title`
	// (onboarding) it keeps its plain field label and the field stays open inline.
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

	// The quick-add field is the section's one add affordance. When the editor owns
	// its header (Life tab) the header's `+ Add` reveals it; onboarding keeps it
	// open. Either way an empty list shows it, so the invitation is never hidden.
	let adding = $state(false);
	let inputEl = $state<HTMLInputElement | null>(null);
	const showQuickAdd = $derived(title ? adding || $formData.amenities.length === 0 : true);
	function startAdd() {
		tab.value = 'yours';
		adding = true;
	}
	$effect(() => {
		if (adding && inputEl) inputEl.focus();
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
			const res = await api.suggest('amenities');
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

<Form.Field {form} name="amenities">
	{#if title}
		<SectionHeader {icon} {title} {subtitle}>
			{#snippet actions()}
				<Button type="button" variant="outline" size="sm" class="shrink-0" onclick={startAdd}>
					<Plus class="size-4" /> Add
				</Button>
			{/snippet}
		</SectionHeader>
	{:else}
		<Label>What do you have access to?</Label>
		<Form.Description>
			Spaces, gear, and games: a Quest 3 with Beat Saber means rainy-day cardio is still on the
			table.
		</Form.Description>
	{/if}

	<Tabs.Root bind:value={tab.value} class="w-full">
		<Tabs.List class="grid w-full grid-cols-2">
			<Tabs.Trigger value="yours">Yours</Tabs.Trigger>
			<Tabs.Trigger value="suggestions">Suggestions</Tabs.Trigger>
		</Tabs.List>

		<Tabs.Content value="yours" class="space-y-4 pt-3">
			{#if showQuickAdd}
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
			{/if}

			{#if seededGroups.length}
				<!-- Act 3: resources as answers to the activities just declared. -->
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
			{:else}
				<p class="text-sm text-muted-foreground">
					Nothing yet. Add your spaces and gear, or browse the suggestions tab.
				</p>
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

			{#if !aiHidden}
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
	<Form.FieldErrors />
</Form.Field>
