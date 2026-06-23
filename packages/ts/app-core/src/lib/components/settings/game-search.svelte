<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import type { Amenity, OnboardingProfile, MediaSearchResult } from '@pendi/types';
	import { Input } from '@pendi/ui/input';
	import { X, Search, Gamepad2 } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { api } from '$lib/api.js';
	import { media } from '$lib/media-store.svelte.js';
	import SuggestionChip from './suggestion-chip.svelte';

	let { form }: { form: SuperForm<OnboardingProfile> } = $props();
	const { form: formData } = form;

	// Games are still stored as `game` amenities — the engine reads them as
	// "what you have access to". This component just surfaces the IGDB-backed
	// search next to the Video games hobby instead of on the amenities step.
	const myGames = $derived($formData.amenities.filter((a) => a.category === 'game'));

	const has = (label: string) =>
		$formData.amenities.some((a) => a.label.toLowerCase() === label.toLowerCase());
	function push(a: Amenity) {
		if (has(a.label)) return;
		$formData.amenities = [...$formData.amenities, a];
	}
	function remove(label: string) {
		$formData.amenities = $formData.amenities.filter((a) => a.label !== label);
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
</script>

<div class="space-y-2">
	{#if gamesAvailable}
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
					Track <span class="font-medium text-foreground">{trackSuggestion.title}</span> in your gamelist
					too? Releases land on your timeline — and if it has an ending, it can become a pursuit.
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
	{/if}

	{#if myGames.length}
		<ul class="grid grid-cols-1 gap-2 sm:grid-cols-2">
			{#each myGames as a (a.label)}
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
							<Gamepad2 class="size-4" />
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
	{/if}
</div>
