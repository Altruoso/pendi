<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import {
		relativeDayLabel,
		type MediaKind,
		type MediaRelease,
		type MediaSearchResult,
		type TrackedMedia
	} from '@pendi/types';
	import * as Select from '@pendi/ui/select';
	import * as Collapsible from '@pendi/ui/collapsible';
	import { Input } from '@pendi/ui/input';
	import { Button } from '@pendi/ui/button';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import LifeSection from '$lib/components/life-section.svelte';
	import {
		CalendarClock,
		CheckCheck,
		ChevronRight,
		Library,
		Plus,
		Search,
		Trash2,
		X
	} from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';
	import { consumeLifeIntent, lifeIntent, type LifeEditRequest } from '$lib/life-intent.svelte.js';
	import { lifeSignal } from '$lib/life-signal.svelte.js';
	import { media } from '$lib/media-store.svelte.js';
	import { loadProfile, saveProfile } from '$lib/profile.js';
	import MediaDetailDialog from './media-detail-dialog.svelte';

	// The watch/read/game lists — the show tracker, moved here from the Reader
	// tab (releases still land on the timeline the day they drop). New here:
	// kind-group pills, "make it a pursuit" on finite items, and the quiet
	// game↔amenity cross-suggestion.
	let {
		pursuitMediaIds = new Set<string>(),
		onPromote
	}: {
		/** TrackedMedia ids that already have a pursuit (hides promote). */
		pursuitMediaIds?: Set<string>;
		onPromote?: (t: TrackedMedia) => void;
	} = $props();

	let mediaQuery = $state('');
	let mediaKind = $state<MediaKind>('anime');
	let addOpen = $state(false);
	let sectionOpen = $state(false);
	let mediaResults = $state<MediaSearchResult[]>([]);
	let mediaSearching = $state(false);
	/** Which providers answered the LAST search — [] means none configured. */
	let mediaProviders = $state<string[] | null>(null);
	let searchSeq = 0;
	let debounceTimer: ReturnType<typeof setTimeout> | undefined;

	let detailItem = $state<TrackedMedia | null>(null);
	let completedOpen = $state(false);

	// All · Watch · Read · Play — the lists, grouped how people think of them.
	type Group = 'all' | 'watch' | 'read' | 'play';
	let group = $state<Group>('all');
	const GROUPS: { v: Group; l: string }[] = [
		{ v: 'all', l: 'All' },
		{ v: 'watch', l: 'Watch' },
		{ v: 'read', l: 'Read' },
		{ v: 'play', l: 'Play' }
	];
	const GROUP_KINDS: Record<Exclude<Group, 'all'>, MediaKind[]> = {
		watch: ['anime', 'tv', 'movie'],
		read: ['manga', 'book', 'webtoon', 'fiction'],
		play: ['game']
	};
	const inGroup = (t: { kind: MediaKind }): boolean =>
		group === 'all' || GROUP_KINDS[group].includes(t.kind);

	// Human noun for each filter's empty state.
	const GROUP_NOUN: Record<Group, string> = {
		all: 'shows, games or books',
		watch: 'shows or movies',
		read: 'books, manga or comics',
		play: 'games'
	};

	// Open the add sheet in the active tab's context: seed the search kind from the
	// current filter, so Add on Play searches games, on Read searches manga, etc.
	function openAdd() {
		if (group !== 'all') mediaKind = GROUP_KINDS[group][0];
		addOpen = true;
	}

	const tracking = $derived(media.tracked.filter((t) => !t.completedAt && inGroup(t)));
	const completed = $derived(media.tracked.filter((t) => t.completedAt && inGroup(t)));
	const releases = $derived(
		media.releases.filter((r) => group === 'all' || GROUP_KINDS[group].includes(r.kind))
	);

	// ── Game↔amenity cross-suggestion (one quiet chip, dismiss leaves no trace) ─
	let amenitySuggestion = $state<{ title: string; tags: string[]; imageUrl?: string } | null>(null);

	async function maybeSuggestAmenity(r: MediaSearchResult) {
		if (r.kind !== 'game') return;
		try {
			const res = await api.classifyGame(r.title);
			if (res.disposition !== 'amenity') return;
			const profile = await loadProfile();
			const has = profile?.amenities.some(
				(a) => a.label.toLowerCase().trim() === r.title.toLowerCase().trim()
			);
			if (!has) amenitySuggestion = { title: r.title, tags: res.tags, imageUrl: r.imageUrl };
		} catch {
			/* classification is a nicety, never an error */
		}
	}

	async function addAsAmenity() {
		const s = amenitySuggestion;
		if (!s) return;
		amenitySuggestion = null;
		try {
			const profile = await loadProfile();
			if (!profile) return;
			await saveProfile({
				...profile,
				amenities: [
					...profile.amenities,
					{ label: s.title, category: 'game', tags: s.tags, imageUrl: s.imageUrl, openEnded: true }
				]
			});
			toast.success(`${s.title} is an amenity now. Pendi can plan sessions around it.`);
		} catch {
			toast.error("Couldn't add that amenity.");
		}
	}

	// ── Search + track (verbatim from the Reader's watchlist) ──────────────────
	function onMediaQuery() {
		clearTimeout(debounceTimer);
		const q = mediaQuery.trim();
		if (q.length < 2) {
			mediaResults = [];
			mediaProviders = null;
			return;
		}
		debounceTimer = setTimeout(async () => {
			const mine = ++searchSeq;
			mediaSearching = true;
			try {
				const { results, providers } = await api.searchMedia(q, mediaKind);
				if (mine === searchSeq) {
					mediaResults = results;
					mediaProviders = providers;
				}
			} catch {
				if (mine === searchSeq) {
					mediaResults = [];
					mediaProviders = null;
					toast.error('Search hiccuped. Try again in a moment.');
				}
			} finally {
				if (mine === searchSeq) mediaSearching = false;
			}
		}, 350);
	}

	async function track(r: MediaSearchResult) {
		try {
			await media.track(r);
			mediaQuery = '';
			mediaResults = [];
			toast.success(`Tracking "${r.title}". Releases will land on your timeline.`);
			void maybeSuggestAmenity(r);
		} catch {
			toast.error("Couldn't track that.");
		}
	}

	async function untrack(t: TrackedMedia) {
		try {
			await media.untrack(t);
		} catch {
			toast.error("Couldn't remove that.");
		}
	}

	function openDetailForRelease(rel: MediaRelease) {
		const t = media.tracked.find(
			(x) => x.provider === rel.provider && x.externalId === rel.externalId
		);
		if (t) detailItem = t;
	}

	// ── Backlog (aired-but-unwatched, per series) ──────────────────────────────
	/** "Ep 10" / "Ch 112" → 10 / 112; null for unnumbered labels (movies…). */
	const epNumOf = (label: string): number | null => {
		const m = /(?:ep|episode|ch|chapter)\.?\s*#?(\d+)/i.exec(label);
		return m ? Number(m[1]) : null;
	};

	const backlogSeries = $derived.by(() => {
		const numsFor = (list: MediaRelease[], t: TrackedMedia) =>
			list
				.filter((r) => r.provider === t.provider && r.externalId === t.externalId)
				.map((r) => epNumOf(r.label))
				.filter((n): n is number => n !== null);
		const out: { t: TrackedMedia; aired: number; unwatched: number[] }[] = [];
		for (const t of media.tracked) {
			if (t.completedAt || !inGroup(t)) continue;
			const epCount = t.meta?.episodes ?? null;
			const future = numsFor(media.releases, t);
			const past = numsFor(media.pastReleases, t);
			let aired: number;
			if (future.length) aired = Math.min(...future) - 1;
			else if (past.length) aired = Math.max(...past);
			else if (epCount)
				aired = epCount; // no schedule info → assume it's all out
			else aired = 0; // ongoing, unknown count, nothing synced yet
			if (epCount) aired = Math.min(aired, epCount);
			const watched = new Set(t.watchedEpisodes);
			const unwatched: number[] = [];
			for (let n = 1; n <= aired; n++) if (!watched.has(n)) unwatched.push(n);
			if (unwatched.length) out.push({ t, aired, unwatched });
		}
		return out.sort((a, b) => a.t.title.localeCompare(b.t.title));
	});

	async function markEpisodeWatched(t: TrackedMedia, n: number) {
		try {
			const updated = await media.patch(t.id, { watchedEpisodes: [...t.watchedEpisodes, n] });
			if (updated.completedAt) completedOpen = true;
		} catch {
			toast.error("Couldn't mark that watched.");
		}
	}

	const episodesOf = (t: TrackedMedia): number => t.meta?.episodes ?? 0;
	const unitOf = (kind: MediaKind): string =>
		kind === 'manga' || kind === 'webtoon' || kind === 'fiction' || kind === 'book' ? 'Ch' : 'Ep';

	const KINDS: { v: MediaKind; l: string }[] = [
		{ v: 'anime', l: 'Anime' },
		{ v: 'manga', l: 'Manga' },
		{ v: 'tv', l: 'TV show' },
		{ v: 'movie', l: 'Movie' },
		{ v: 'game', l: 'Game' },
		{ v: 'book', l: 'Book' }
	];

	// Compare LOCAL calendar days — slicing the ISO string compares UTC dates,
	// which says "today" for yesterday's drop east of Greenwich.
	const releaseDay = (iso: string): string =>
		relativeDayLabel(iso, { lowercase: true, weekday: 'short' });

	onMount(() => {
		void media.load();
		// "Coming up" is windowed from *today* server-side, so a tab that lives
		// past midnight shows yesterday's list. Reload on day rollover — checked
		// on a slow tick AND on focus/visibility (timers sleep with the laptop).
		let day = new Date().toDateString();
		const refreshIfNewDay = () => {
			if (new Date().toDateString() === day) return;
			day = new Date().toDateString();
			if (auth.isLoggedIn) void media.load(true);
		};
		const tick = setInterval(refreshIfNewDay, 60_000);
		window.addEventListener('focus', refreshIfNewDay);
		document.addEventListener('visibilitychange', refreshIfNewDay);
		return () => {
			clearInterval(tick);
			window.removeEventListener('focus', refreshIfNewDay);
			document.removeEventListener('visibilitychange', refreshIfNewDay);
		};
	});

	// The chat's "Edit in form" hand-off: open the detail dialog for the item
	// the card pointed at. A deep-link can arrive before load() finishes, so
	// wait for it; a stale id/label consumes the intent and opens nothing.
	async function openFromIntent(req: LifeEditRequest) {
		if (!media.loaded) await media.load();
		const label = req.label?.toLowerCase().trim();
		const t =
			media.tracked.find((x) => x.id === req.entityId) ??
			(label ? media.tracked.find((x) => x.title.toLowerCase().trim() === label) : undefined);
		if (!t) return;
		sectionOpen = true;
		detailItem = t;
	}

	$effect(() => {
		if (!lifeIntent.current) return;
		const req = consumeLifeIntent('media');
		if (!req) return;
		void openFromIntent(req);
	});

	// AI edits to the watchlist land mid-conversation; refetch so the lists
	// show them without a reload. Mount-time version is the baseline (onMount
	// already loads).
	let seenSignal = lifeSignal.version;
	$effect(() => {
		const v = lifeSignal.version;
		if (v === seenSignal) return;
		seenSignal = v;
		if (lifeSignal.kinds.includes('media')) void media.load(true);
	});
</script>

{#if media.unavailable}
	<!-- Local/on-device mode: tracking is server-bound; teach, don't error. -->
	<p class="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
		Tracking shows, games and books lives on a Pendi server. Link one from Settings → Account and
		your lists will appear here. Pursuits, quotas and to-dos all work right on this device.
	</p>
{:else}
	<div class="space-y-4">
		<!-- Every way to add to the playlist lives behind + Add: search-to-track in a
		     platform sheet/dialog, so the page opens on your lists, not a search bar. -->
		<ResponsiveModal
			bind:open={addOpen}
			title="Add to your playlist"
			description="Search shows, games and books to track. Tap a result to add it."
		>
			<!-- Search-to-track. The kind picker is joined to the field as ONE control so
			     it reads as "what to search for", never a filter on the list below (that's
			     the All/Watch/Read/Play pills). The placeholder names the kind to match. -->
			<div
				class="flex items-stretch overflow-hidden rounded-lg border border-input transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50"
			>
				<Select.Root type="single" bind:value={mediaKind} onValueChange={onMediaQuery}>
					<Select.Trigger
						class="h-10 w-28 shrink-0 rounded-none border-0 border-r border-input bg-muted/40 focus-visible:ring-0 sm:w-32"
						aria-label="What to search for"
					>
						{KINDS.find((k) => k.v === mediaKind)?.l}
					</Select.Trigger>
					<Select.Content>
						{#each KINDS as k (k.v)}
							<Select.Item value={k.v} label={k.l} />
						{/each}
					</Select.Content>
				</Select.Root>
				<div class="relative flex-1">
					<Search
						class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
					/>
					<Input
						class="h-10 rounded-none border-0 pl-8 focus-visible:ring-0"
						bind:value={mediaQuery}
						oninput={onMediaQuery}
						placeholder={`Search ${(KINDS.find((k) => k.v === mediaKind)?.l ?? '').toLowerCase()} to track…`}
					/>
				</div>
			</div>

			{#if mediaSearching}
				<p class="text-xs text-muted-foreground">Searching…</p>
			{:else if mediaQuery.trim().length >= 2 && mediaProviders && !mediaResults.length}
				<p class="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
					{#if mediaProviders.length === 0}
						This server can't search {KINDS.find((k) => k.v === mediaKind)?.l.toLowerCase()}s yet.
						It needs a provider key ({mediaKind === 'movie' || mediaKind === 'tv'
							? 'TMDB_API_KEY'
							: mediaKind === 'game'
								? 'TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET'
								: 'see .env.example'}).
					{:else}
						No matches for “{mediaQuery.trim()}”. Try another spelling or kind.
					{/if}
				</p>
			{:else if mediaResults.length}
				<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
					{#each mediaResults as r (r.provider + r.externalId)}
						<button
							type="button"
							class="group flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition-colors hover:border-primary/40 hover:bg-muted/40"
							onclick={() => track(r)}
						>
							{#if r.imageUrl}
								<img
									src={r.imageUrl}
									alt=""
									class="h-14 w-10 shrink-0 rounded-md object-cover"
									loading="lazy"
								/>
							{:else}
								<span
									class="flex h-14 w-10 shrink-0 items-center justify-center rounded-md bg-muted"
								>
									<Search class="size-4" />
								</span>
							{/if}
							<span class="min-w-0 flex-1">
								<span class="block truncate text-sm font-medium">{r.title}</span>
								<span class="block truncate text-xs text-muted-foreground">
									{[r.year, r.subtitle, r.meta?.hltbMainHours ? `~${r.meta.hltbMainHours}h` : null]
										.filter(Boolean)
										.join(' · ')}
								</span>
							</span>
							<Plus class="size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
						</button>
					{/each}
				</div>
			{/if}

			{#if amenitySuggestion}
				<!-- Sim rigs, sandboxes, party games: sessions forever, no finish line —
			     amenities, so the planner can route days through them. -->
				<div class="flex items-center gap-2.5 rounded-xl border border-dashed p-2.5">
					<span class="min-w-0 flex-1 text-xs text-muted-foreground">
						<span class="font-medium text-foreground">{amenitySuggestion.title}</span> looks open-ended.
						Add it as an amenity so Pendi can plan sessions around it (no finish line, no pressure)?
					</span>
					<button
						type="button"
						class="shrink-0 rounded-md border px-2 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/10"
						onclick={addAsAmenity}
					>
						Add amenity
					</button>
					<button
						type="button"
						class="shrink-0 text-muted-foreground hover:text-foreground"
						aria-label="Dismiss"
						onclick={() => (amenitySuggestion = null)}
					>
						<X class="size-4" />
					</button>
				</div>
			{/if}
		</ResponsiveModal>

		<LifeSection
			icon={Library}
			title="Playlist"
			subtitle="Shows, games and books you're tracking."
			count={media.tracked.length}
			bind:open={sectionOpen}
		>
			{#snippet actions()}
				<Button type="button" variant="outline" size="sm" class="shrink-0" onclick={openAdd}>
					<Plus class="size-4" /> Add
				</Button>
			{/snippet}

			<div class="space-y-5">
				{#if media.tracked.length}
					<SegmentedControl
						value={group}
						onValueChange={(v) => (group = v as Group)}
						items={GROUPS.map((g) => ({ value: g.v, label: g.l }))}
						size="sm"
						aria-label="Filter by kind"
					/>
				{/if}

				{#if releases.length}
					<div class="space-y-2">
						<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
							Coming up
						</p>
						<ul class="space-y-2">
							{#each releases.slice(0, 8) as rel (rel.provider + rel.externalId + rel.label)}
								<li>
									<button
										type="button"
										class="flex w-full items-center gap-2.5 rounded-xl border p-2.5 text-left transition-colors hover:border-primary/40 hover:bg-muted/40"
										onclick={() => openDetailForRelease(rel)}
									>
										{#if rel.imageUrl}
											<img
												src={rel.imageUrl}
												alt=""
												class="h-12 w-9 shrink-0 rounded-md object-cover"
												loading="lazy"
											/>
										{:else}
											<span
												class="flex h-12 w-9 shrink-0 items-center justify-center rounded-md bg-muted"
											>
												<CalendarClock class="size-4" />
											</span>
										{/if}
										<span class="min-w-0 flex-1">
											<span class="block truncate text-sm font-medium">{rel.title}</span>
											<span class="block text-xs text-muted-foreground">{rel.label}</span>
										</span>
										<span class="shrink-0 text-xs font-medium text-primary"
											>{releaseDay(rel.releaseAt)}</span
										>
									</button>
								</li>
							{/each}
						</ul>
					</div>
				{/if}

				{#if tracking.length}
					<div class="space-y-2">
						<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
							Tracking
						</p>
						<ul class="grid grid-cols-1 gap-2 sm:grid-cols-2">
							{#each tracking as t (t.id)}
								{@const eps = episodesOf(t)}
								<li
									class="flex items-center gap-2.5 rounded-xl border p-2.5 transition-colors hover:border-primary/40 hover:bg-muted/40"
								>
									<button
										type="button"
										class="flex min-w-0 flex-1 items-center gap-2.5 text-left"
										onclick={() => (detailItem = t)}
									>
										{#if t.imageUrl}
											<img
												src={t.imageUrl}
												alt=""
												class="h-12 w-9 shrink-0 rounded-md object-cover"
												loading="lazy"
											/>
										{:else}
											<span
												class="flex h-12 w-9 shrink-0 items-center justify-center rounded-md bg-muted"
											>
												<CalendarClock class="size-4" />
											</span>
										{/if}
										<span class="min-w-0 flex-1">
											<span class="block truncate text-sm font-medium">{t.title}</span>
											<span class="block text-xs text-muted-foreground capitalize">
												{t.kind}{#if eps}&nbsp;· {t.watchedEpisodes
														.length}/{eps}{/if}{#if pursuitMediaIds.has(t.id)}&nbsp;·
													<span class="text-primary">pursuit</span>{/if}
											</span>
										</span>
									</button>
									<Button
										type="button"
										variant="ghost"
										size="icon"
										class="shrink-0 text-muted-foreground hover:text-destructive"
										aria-label="Stop tracking {t.title}"
										onclick={() => untrack(t)}
									>
										<Trash2 class="size-4" />
									</Button>
								</li>
							{/each}
						</ul>
					</div>
				{/if}

				{#if backlogSeries.length}
					<!-- Catch-up shelf: every aired episode you haven't watched, per series. -->
					<div class="space-y-2">
						<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
							Backlog: out now, unwatched
						</p>
						<ul class="space-y-2">
							{#each backlogSeries as item (item.t.id)}
								{@const unit = unitOf(item.t.kind)}
								<li class="space-y-2 rounded-xl border p-2.5">
									<button
										type="button"
										class="flex w-full items-center gap-2.5 text-left"
										onclick={() => (detailItem = item.t)}
									>
										{#if item.t.imageUrl}
											<img
												src={item.t.imageUrl}
												alt=""
												class="h-12 w-9 shrink-0 rounded-md object-cover"
												loading="lazy"
											/>
										{:else}
											<span
												class="flex h-12 w-9 shrink-0 items-center justify-center rounded-md bg-muted"
											>
												<CalendarClock class="size-4" />
											</span>
										{/if}
										<span class="min-w-0 flex-1">
											<span class="block truncate text-sm font-medium">{item.t.title}</span>
											<span class="block text-xs text-muted-foreground">
												{item.unwatched.length} to catch up · next {unit}
												{item.unwatched[0]}
											</span>
										</span>
									</button>
									<!-- Tap an episode to mark it watched; the rest live in the grid. -->
									<div class="flex flex-wrap gap-1.5">
										{#each item.unwatched.slice(0, 24) as n (n)}
											<button
												type="button"
												class="min-w-9 rounded-md border px-2 py-1 text-xs tabular-nums text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary"
												title="Mark {unit} {n} watched"
												onclick={() => markEpisodeWatched(item.t, n)}
											>
												{n}
											</button>
										{/each}
										{#if item.unwatched.length > 24}
											<button
												type="button"
												class="rounded-md border border-dashed px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted"
												onclick={() => (detailItem = item.t)}
											>
												+{item.unwatched.length - 24} more
											</button>
										{/if}
									</div>
								</li>
							{/each}
						</ul>
					</div>
				{/if}

				{#if completed.length}
					<!-- Finished things fold away instead of cluttering the tracking grid. -->
					<Collapsible.Root bind:open={completedOpen}>
						<Collapsible.Trigger
							class="flex w-full items-center gap-2 rounded-lg px-1 py-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase transition-colors hover:text-foreground"
						>
							<ChevronRight
								class={`size-3.5 transition-transform ${completedOpen ? 'rotate-90' : ''}`}
							/>
							Completed ({completed.length})
						</Collapsible.Trigger>
						<Collapsible.Content>
							<ul class="grid grid-cols-1 gap-2 pt-2 sm:grid-cols-2">
								{#each completed as t (t.id)}
									<li
										class="flex items-center gap-2.5 rounded-xl border p-2.5 opacity-80 transition-all hover:border-primary/40 hover:opacity-100"
									>
										<button
											type="button"
											class="flex min-w-0 flex-1 items-center gap-2.5 text-left"
											onclick={() => (detailItem = t)}
										>
											{#if t.imageUrl}
												<img
													src={t.imageUrl}
													alt=""
													class="h-12 w-9 shrink-0 rounded-md object-cover"
													loading="lazy"
												/>
											{:else}
												<span
													class="flex h-12 w-9 shrink-0 items-center justify-center rounded-md bg-muted"
												>
													<CheckCheck class="size-4" />
												</span>
											{/if}
											<span class="min-w-0 flex-1">
												<span class="block truncate text-sm font-medium">{t.title}</span>
												<span class="block text-xs text-muted-foreground capitalize"
													>{t.kind} · finished</span
												>
											</span>
										</button>
										<Button
											type="button"
											variant="ghost"
											size="icon"
											class="shrink-0 text-muted-foreground hover:text-destructive"
											aria-label="Remove {t.title}"
											onclick={() => untrack(t)}><Trash2 class="size-4" /></Button
										>
									</li>
								{/each}
							</ul>
						</Collapsible.Content>
					</Collapsible.Root>
				{/if}

				{#if !media.tracked.length}
					<p class="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
						Track shows, manga, games or books. New episodes and chapters get a slot on your
						timeline the day they drop, and anything with an ending can become a pursuit.
					</p>
				{:else if !tracking.length && !completed.length && !backlogSeries.length && !releases.length}
					<p class="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
						Nothing here yet. Add {GROUP_NOUN[group]} with the + Add button above.
					</p>
				{/if}
			</div>
		</LifeSection>
	</div>
{/if}

<MediaDetailDialog
	bind:item={detailItem}
	isPursuit={(t) => pursuitMediaIds.has(t.id)}
	{onPromote}
/>
