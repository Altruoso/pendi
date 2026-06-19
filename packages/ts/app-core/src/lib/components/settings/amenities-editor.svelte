<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import type { Amenity, OnboardingProfile, MediaSearchResult } from '@pendi/types';
	import { filterAmenityPresets, type AmenityPreset } from '@pendi/presets';
	import * as Form from '@pendi/ui/form';
	import * as Tabs from '@pendi/ui/tabs';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Button } from '@pendi/ui/button';
	import { X, Plus, Search, Sparkles, Clock } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { api } from '$lib/api.js';
	import { media } from '$lib/media-store.svelte.js';
	import { useSyncedTab } from '$lib/use-synced-tab.svelte.js';

	// Distinct URL param so this nested tab never collides with an outer
	// useSyncedTab when hosted under the Goals view's tabs.
	const tab = useSyncedTab(['yours', 'suggestions'] as const, 'yours', 'amenityTab');
	import { AMENITY_CATEGORIES, AMENITY_ICON } from './labels.js';
	import SuggestionChip from './suggestion-chip.svelte';

	let { form }: { form: SuperForm<OnboardingProfile> } = $props();
	const { form: formData } = form;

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

	// ── Game search (IGDB w/ cover art; absent without keys) ──────────────────
	let gameQuery = $state('');
	let gameResults = $state<MediaSearchResult[]>([]);
	let gameSearching = $state(false);
	let gamesAvailable = $state(true);
	let searchSeq = 0;
	let debounceTimer: ReturnType<typeof setTimeout> | undefined;
	function onGameQuery() {
		clearTimeout(debounceTimer);
		const q = gameQuery.trim();
		if (q.length < 2) {
			gameResults = [];
			return;
		}
		debounceTimer = setTimeout(async () => {
			const mine = ++searchSeq;
			gameSearching = true;
			try {
				const { results, providers } = await api.searchMedia(q, 'game');
				if (mine !== searchSeq) return;
				gamesAvailable = providers.includes('igdb');
				gameResults = results;
			} catch {
				if (mine === searchSeq) gameResults = [];
			} finally {
				if (mine === searchSeq) gameSearching = false;
			}
		}, 350);
	}
	/** One quiet cross-suggestion after adding a game: track it in the
	 *  gamelist too (releases/patches → timeline; finite ones → pursuits). */
	let trackSuggestion = $state<MediaSearchResult | null>(null);

	function addGame(r: MediaSearchResult) {
		push({ label: r.title, category: 'game', tags: ['gaming', 'indoor'], imageUrl: r.imageUrl });
		gameQuery = '';
		gameResults = [];
		trackSuggestion = r;
		// Let the AI/heuristics figure out what the game is *for* (cardio,
		// relax…) — and whether it's open-ended (a setup, never a finish line).
		void api
			.enrichAmenity(r.title)
			.then(({ tags }) => {
				$formData.amenities = $formData.amenities.map((a) =>
					a.label === r.title ? { ...a, tags: [...new Set([...a.tags, ...tags])] } : a
				);
			})
			.catch(() => {});
		void api
			.classifyGame(r.title)
			.then(({ disposition }) => {
				if (disposition !== 'amenity') return;
				$formData.amenities = $formData.amenities.map((a) =>
					a.label === r.title ? { ...a, openEnded: true } : a
				);
			})
			.catch(() => {});
	}

	async function trackSuggested() {
		const r = trackSuggestion;
		if (!r) return;
		trackSuggestion = null;
		try {
			// Track via the shared media store (not api.trackMedia directly) so the
			// Goals → Lists tab reflects it immediately — the store refreshes
			// `media.tracked`, which that tab renders. A bare api call wouldn't.
			await media.track(r);
			toast.success(`Tracking "${r.title}" — it's in your Goals lists now.`);
		} catch {
			toast.error("Couldn't track that.");
		}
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
			if (!res.amenities.length) toast.info('No new ideas right now — your list looks great.');
		} catch {
			toast.error("Couldn't fetch ideas just now.");
		} finally {
			aiLoading = false;
		}
	}
</script>

<Form.Field {form} name="amenities">
	<Label>What do you have access to?</Label>
	<Form.Description>
		Spaces, gear, and games — a Quest 3 with Beat Saber means rainy-day cardio is still on the
		table.
	</Form.Description>

	<Tabs.Root bind:value={tab.value} class="w-full">
		<Tabs.List class="grid w-full grid-cols-2">
			<Tabs.Trigger value="yours">Yours</Tabs.Trigger>
			<Tabs.Trigger value="suggestions">Suggestions</Tabs.Trigger>
		</Tabs.List>

		<Tabs.Content value="yours" class="space-y-4 pt-3">
			<div class="flex gap-2">
				<Input
					bind:value={draft}
					placeholder="Add anything — gym, balcony, tablet…"
					onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), add())}
				/>
				<Button type="button" variant="outline" size="icon" onclick={add} aria-label="Add amenity">
					<Plus class="size-4" />
				</Button>
			</div>

			{#if gamesAvailable}
				<div class="space-y-2">
					<div class="relative">
						<Search
							class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
						/>
						<Input
							class="pl-9"
							bind:value={gameQuery}
							oninput={onGameQuery}
							placeholder="Search games (box art included)…"
						/>
					</div>
					{#if gameSearching}
						<p class="text-xs text-muted-foreground">Searching…</p>
					{:else if gameResults.length}
						<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
							{#each gameResults as r (r.provider + r.externalId)}
								<SuggestionChip
									label={r.title}
									blurb={[
										r.year,
										r.subtitle,
										r.meta?.hltbMainHours ? `~${r.meta.hltbMainHours}h main` : null
									]
										.filter(Boolean)
										.join(' · ')}
									imageUrl={r.imageUrl}
									onadd={() => addGame(r)}
								/>
							{/each}
						</div>
					{/if}
					{#if trackSuggestion}
						<div class="flex items-center gap-2.5 rounded-xl border border-dashed p-2.5">
							<span class="min-w-0 flex-1 text-xs text-muted-foreground">
								Track <span class="font-medium text-foreground">{trackSuggestion.title}</span> in your
								gamelist too? Releases land on your timeline — and if it has an ending, it can become
								a pursuit.
							</span>
							<button
								type="button"
								class="shrink-0 rounded-md border px-2 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/10"
								onclick={trackSuggested}
							>
								Track it
							</button>
							<button
								type="button"
								class="shrink-0 text-muted-foreground hover:text-foreground"
								aria-label="Dismiss"
								onclick={() => (trackSuggestion = null)}
							>
								<X class="size-4" />
							</button>
						</div>
					{/if}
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
							<button
								type="button"
								class="text-muted-foreground transition-colors hover:text-destructive"
								aria-label="Remove {a.label}"
								onclick={() => remove(a.label)}
							>
								<X class="size-4" />
							</button>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="text-sm text-muted-foreground">
					Nothing yet — add your spaces and gear, or browse the suggestions tab.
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
	<Form.FieldErrors />
</Form.Field>
