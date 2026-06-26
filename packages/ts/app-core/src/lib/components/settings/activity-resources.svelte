<script lang="ts" module>
	import type { GoalCategory } from '@pendi/types';

	/** Which activity kinds get a searchable media catalog (cover art + metadata),
	 *  and what amenity category a pick is stored as. Games are the only media
	 *  kind today — adding "music albums" later is a new ENTRY here, never a new
	 *  code branch. `category:'game'` is load-bearing: five surfaces key on it
	 *  (game list, pursuit reverse-suggest, rhythm seeding), so picks must keep it. */
	export const MEDIA_SEEDS: Partial<Record<GoalCategory, { kind: 'game'; pushCategory: 'game' }>> =
		{
			play: { kind: 'game', pushCategory: 'game' }
		};
</script>

<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import type { Amenity, OnboardingProfile, MediaSearchResult } from '@pendi/types';
	import { Input } from '@pendi/ui/input';
	import { X, Search } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { api } from '$lib/api.js';
	import { media } from '$lib/media-store.svelte.js';
	import SuggestionChip from './suggestion-chip.svelte';

	// A searchable catalog for ONE activity kind, pushing picks into the flat,
	// capability-tagged amenity list (game picks keep `category:'game'`). Renders
	// nothing for activity kinds without a media catalog — the seeded preset chips
	// and the manual input (owned by the parent) cover those.
	let { form, category }: { form: SuperForm<OnboardingProfile>; category: GoalCategory } = $props();
	const { form: formData } = form;

	const seed = $derived(MEDIA_SEEDS[category]);

	const has = (label: string) =>
		$formData.amenities.some((a) => a.label.toLowerCase() === label.toLowerCase());
	function push(a: Amenity) {
		if (has(a.label)) return;
		$formData.amenities = [...$formData.amenities, a];
	}

	// ── Media search (IGDB w/ cover art; absent without keys) ──────────────────
	let query = $state('');
	let results = $state<MediaSearchResult[]>([]);
	let searching = $state(false);
	let available = $state(true);
	let searchSeq = 0;
	let debounceTimer: ReturnType<typeof setTimeout> | undefined;
	function onQuery() {
		clearTimeout(debounceTimer);
		const q = query.trim();
		if (q.length < 2) {
			results = [];
			return;
		}
		debounceTimer = setTimeout(async () => {
			const mine = ++searchSeq;
			const kind = seed?.kind;
			if (!kind) return;
			searching = true;
			try {
				const { results: r, providers } = await api.searchMedia(q, kind);
				if (mine !== searchSeq) return;
				available = providers.includes('igdb');
				results = r;
			} catch {
				if (mine === searchSeq) results = [];
			} finally {
				if (mine === searchSeq) searching = false;
			}
		}, 350);
	}

	/** One quiet cross-suggestion after adding: track it in the gamelist too
	 *  (releases/patches → timeline; finite ones → pursuits). */
	let trackSuggestion = $state<MediaSearchResult | null>(null);

	function add(r: MediaSearchResult) {
		const pushCategory = seed?.pushCategory;
		if (!pushCategory) return;
		push({
			label: r.title,
			category: pushCategory,
			tags: ['gaming', 'indoor'],
			imageUrl: r.imageUrl
		});
		query = '';
		results = [];
		trackSuggestion = r;
		// Let the AI/heuristics figure out what it's *for* (cardio, relax…) —
		// and whether it's open-ended (a setup, never a finish line).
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
			// Track via the shared media store so the Goals → Lists tab reflects it
			// immediately (the store refreshes `media.tracked`, which that tab renders).
			await media.track(r);
			toast.success(`Tracking "${r.title}" — it's in your Goals lists now.`);
		} catch {
			toast.error("Couldn't track that.");
		}
	}
</script>

{#if seed && available}
	<div class="space-y-2">
		<div class="relative">
			<Search
				class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
			/>
			<Input
				class="pl-9"
				bind:value={query}
				oninput={onQuery}
				placeholder="Search games you own…"
			/>
		</div>
		<p class="text-xs text-muted-foreground">
			Adds games to your amenities, so Pendi can plan play sessions around them. Following new
			releases is your Library's job, over in the Life tab.
		</p>
		{#if searching}
			<p class="text-xs text-muted-foreground">Searching…</p>
		{:else if results.length}
			<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
				{#each results as r (r.provider + r.externalId)}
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
						onadd={() => add(r)}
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
	</div>
{/if}
