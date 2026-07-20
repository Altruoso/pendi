<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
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
		Check,
		ChevronRight,
		Clapperboard,
		Library,
		Plus,
		Search,
		X
	} from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';
	import { notifications } from '$lib/notifications.svelte.js';
	import { prefs } from '$lib/prefs.svelte.js';
	import { runtime } from '$lib/runtime.js';
	import { consumeLifeIntent, lifeIntent, type LifeEditRequest } from '$lib/life-intent.svelte.js';
	import { lifeSignal } from '$lib/life-signal.svelte.js';
	import { media } from '$lib/media-store.svelte.js';
	import { loadProfile, saveProfile } from '$lib/profile.js';
	import { computeBacklog, unitOf } from './media-backlog.js';
	import MediaDetailDialog from './media-detail-dialog.svelte';

	// The watch/read/game lists — the show tracker, moved here from the Reader
	// tab (releases still land on the timeline the day they drop). New here:
	// kind-group pills, "make it a pursuit" on finite items, and the quiet
	// game↔amenity cross-suggestion.
	let {
		pursuitMediaIds = new Set<string>(),
		onPromote,
		sectionOpen = $bindable(false)
	}: {
		/** TrackedMedia ids that already have a pursuit (hides promote). */
		pursuitMediaIds?: Set<string>;
		onPromote?: (t: TrackedMedia) => void;
		/** Bindable: the Continue rail's overflow card opens the Playlist here. */
		sectionOpen?: boolean;
	} = $props();

	let mediaQuery = $state('');
	let mediaKind = $state<MediaKind>('anime');
	let addOpen = $state(false);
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

	// ── New-release heads-up invitation (opt-IN, asked once, in context) ───────
	// Release pushes default OFF: a content broadcast should never arrive because
	// of a schema default. The ask lives HERE, where tracking actually happens,
	// and only once someone tracks something episodic (a movie you added years
	// ago is not a reason to ask about new episodes).
	const serverBacked = () => {
		const m = runtime.mode();
		return m === 'hosted' || m === 'self-hosted';
	};
	const EPISODIC_KINDS: MediaKind[] = ['anime', 'tv', 'manga', 'webtoon', 'fiction'];
	const hasEpisodic = $derived(
		media.tracked.some((t) => !t.completedAt && EPISODIC_KINDS.includes(t.kind))
	);
	let releaseNudgeOpen = $state(false);
	let releaseNudgeBusy = $state(false);

	const nudgeAnswered = $derived(
		!!auth.user && prefs.current.releaseNudgeAnsweredFor.includes(auth.user.id)
	);

	function markNudgeAnswered() {
		const id = auth.user?.id;
		if (!id) return;
		const seen = prefs.current.releaseNudgeAnsweredFor;
		if (!seen.includes(id)) prefs.set('releaseNudgeAnsweredFor', [...seen, id]);
	}

	$effect(() => {
		if (!hasEpisodic || nudgeAnswered || !serverBacked() || !auth.user) return;
		// Someone who already switched this on in Settings should never be asked.
		void (async () => {
			try {
				const p = await api.getNotificationPrefs();
				if (p.mediaReleases) markNudgeAnswered();
				else releaseNudgeOpen = true;
			} catch {
				/* offline or not signed in: just don't ask */
			}
		})();
	});

	async function answerReleaseNudge(enable: boolean) {
		releaseNudgeBusy = true;
		try {
			if (!enable) {
				markNudgeAnswered();
				releaseNudgeOpen = false;
				return;
			}
			const current = await api.getNotificationPrefs();
			await api.setNotificationPrefs({ ...current, mediaReleases: true });
			// The pref is saved from here on, so nothing below may claim the SAVE
			// failed. A pref with no OS permission is a silent no-op, though, so ask
			// for permission too and report what actually happened.
			let granted = true;
			try {
				if (runtime.notifications()) {
					granted = (await notifications.enableNativePush()) === 'registered';
				} else if (notifications.webPushSupported() && !notifications.webEnabled) {
					granted = await notifications.enableWebPush();
				}
			} catch {
				granted = false;
			}
			if (granted) {
				toast.success("You'll get a heads-up when something new lands.");
				markNudgeAnswered();
				releaseNudgeOpen = false;
				return;
			}
			// Permission was declined or unavailable. Say so plainly, and leave the
			// invitation UNANSWERED so it is still here once they allow it.
			toast.info(
				"Saved. Notifications are off in your device's system settings, so turn them on there to get it."
			);
		} catch {
			toast.error("Couldn't save that. Try again.");
		} finally {
			releaseNudgeBusy = false;
		}
	}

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

	function openDetailForRelease(rel: MediaRelease) {
		const t = media.tracked.find(
			(x) => x.provider === rel.provider && x.externalId === rel.externalId
		);
		if (t) detailItem = t;
	}

	// ── Backlog (aired-but-unwatched, per series; shared with the Continue rail) ─
	const backlogSeries = $derived(
		computeBacklog(media.tracked, media.releases, media.pastReleases).filter((i) => inGroup(i.t))
	);

	// One in-flight mark per series so a double-tap can't send the same episode
	// twice before the store reflects the first.
	const marking = new SvelteSet<string>();

	async function markEpisodeWatched(t: TrackedMedia, n: number) {
		if (marking.has(t.id)) return;
		marking.add(t.id);
		try {
			const updated = await media.patch(t.id, { watchedEpisodes: [...t.watchedEpisodes, n] });
			if (updated.completedAt) completedOpen = true;
		} catch {
			toast.error("Couldn't mark that watched.");
		} finally {
			marking.delete(t.id);
		}
	}

	const episodesOf = (t: TrackedMedia): number => t.meta?.episodes ?? 0;

	// ── Poster shelves ─────────────────────────────────────────────────────────
	// Each group renders as a horizontal snap rail of portrait tiles (the
	// media-picker-card pattern) instead of a wall of full-width rows; "See all"
	// unfolds the same tiles into a wrapped grid. All row actions live in the
	// detail dialog a tile opens.
	type PosterTile = {
		key: string;
		imageUrl?: string | null;
		title: string;
		/** Muted second line (kind, progress, release label…). */
		caption?: string;
		/** Leading accent on the second line, in primary (release day, "pursuit"). */
		accent?: string;
		/** 0..1 fill for the thin bar on the poster's bottom edge. */
		progress?: number | null;
		/** Finished items render dimmed with a check badge. */
		done?: boolean;
		onOpen: () => void;
	};

	let comingExpanded = $state(false);
	let trackingExpanded = $state(false);

	const upcomingTiles = $derived<PosterTile[]>(
		releases.slice(0, 12).map((rel) => ({
			key: rel.provider + rel.externalId + rel.label,
			imageUrl: rel.imageUrl,
			title: rel.title,
			caption: rel.label,
			accent: releaseDay(rel.releaseAt),
			onOpen: () => openDetailForRelease(rel)
		}))
	);

	const trackingTiles = $derived<PosterTile[]>(
		tracking.map((t) => {
			const eps = episodesOf(t);
			// Every out episode watched while the run is still open: the show stays
			// on this shelf (it isn't finished, there's just nothing to watch yet).
			const caughtUp = eps > 0 && t.watchedEpisodes.length >= eps;
			return {
				key: t.id,
				imageUrl: t.imageUrl,
				title: t.title,
				caption: `${t.kind}${eps ? ` · ${t.watchedEpisodes.length}/${eps}` : ''}`,
				accent: pursuitMediaIds.has(t.id) ? 'pursuit' : caughtUp ? 'caught up' : undefined,
				progress: eps ? t.watchedEpisodes.length / eps : null,
				onOpen: () => (detailItem = t)
			};
		})
	);

	const completedTiles = $derived<PosterTile[]>(
		completed.map((t) => ({
			key: t.id,
			imageUrl: t.imageUrl,
			title: t.title,
			caption: `${t.kind} · finished`,
			done: true,
			onOpen: () => (detailItem = t)
		}))
	);

	// One glanceable line for the collapsed section header: what to continue,
	// else the next drop. Nothing when there's nothing to say.
	const sectionSummary = $derived.by(() => {
		if (media.unavailable || !media.loaded) return undefined;
		if (backlogSeries.length === 1) {
			const b = backlogSeries[0];
			return `${b.t.title}: ${unitOf(b.t.kind)} ${b.unwatched[0]} ready`;
		}
		if (backlogSeries.length) return `${backlogSeries.length} to continue`;
		const rel = releases[0];
		if (rel) return `Next: ${rel.title} ${releaseDay(rel.releaseAt)}`;
		return undefined;
	});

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

{#snippet posterTile(tile: PosterTile, wide: boolean)}
	<button
		type="button"
		class="{wide
			? 'w-full'
			: 'w-24 shrink-0 snap-start'} rounded-xl border bg-card p-1.5 text-left transition-colors hover:border-primary/50 active:scale-[0.98] {tile.done
			? 'opacity-80 hover:opacity-100'
			: ''}"
		onclick={tile.onOpen}
	>
		<div class="relative">
			{#if tile.imageUrl}
				<img
					src={tile.imageUrl}
					alt=""
					loading="lazy"
					class="h-32 w-full rounded-md border object-cover"
				/>
			{:else}
				<div
					class="flex h-32 w-full items-center justify-center rounded-md border bg-muted text-muted-foreground"
				>
					<Clapperboard class="size-6" />
				</div>
			{/if}
			{#if tile.progress != null}
				<div class="absolute inset-x-0 bottom-0 h-1 overflow-hidden rounded-b-md bg-black/35">
					<div class="h-full bg-primary" style="width:{Math.min(100, tile.progress * 100)}%"></div>
				</div>
			{/if}
			{#if tile.done}
				<span
					class="absolute right-1 bottom-1 flex items-center justify-center rounded-full bg-primary p-1 text-primary-foreground"
				>
					<Check class="size-2.5" />
				</span>
			{/if}
		</div>
		<p class="mt-1.5 line-clamp-2 text-xs leading-tight font-medium">{tile.title}</p>
		{#if tile.accent || tile.caption}
			<p class="mt-0.5 truncate text-[10px] text-muted-foreground">
				{#if tile.accent}<span class="font-medium text-primary">{tile.accent}</span
					>{#if tile.caption}&nbsp;·
					{/if}{/if}{#if tile.caption}<span class="capitalize">{tile.caption}</span>{/if}
			</p>
		{/if}
	</button>
{/snippet}

{#snippet shelf(tiles: PosterTile[], expanded: boolean)}
	{#if expanded}
		<div class="grid grid-cols-3 gap-2 sm:grid-cols-5">
			{#each tiles as tile (tile.key)}
				{@render posterTile(tile, true)}
			{/each}
		</div>
	{:else}
		<div
			class="scroll-fade-x -mx-1 flex max-w-full snap-x gap-2 overflow-x-auto px-4 pb-1 scroll-pl-4 [--scroll-fade:1rem]"
		>
			{#each tiles as tile (tile.key)}
				{@render posterTile(tile, false)}
			{/each}
		</div>
	{/if}
{/snippet}

{#snippet shelfHeader(label: string, expanded: boolean, toggle: (() => void) | null)}
	<div class="flex min-h-6 items-center justify-between">
		<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</p>
		{#if toggle}
			<Button
				type="button"
				variant="ghost"
				size="sm"
				class="-my-2 h-10 px-2 text-xs text-primary hover:text-primary"
				onclick={toggle}
			>
				{expanded ? 'Show less' : 'See all'}
			</Button>
		{/if}
	</div>
{/snippet}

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
			summary={sectionSummary}
			count={media.tracked.length}
			bind:open={sectionOpen}
		>
			{#snippet actions()}
				<Button type="button" variant="outline" size="sm" class="shrink-0" onclick={openAdd}>
					<Plus class="size-4" /> Add
				</Button>
			{/snippet}

			<div class="space-y-5">
				{#if releaseNudgeOpen}
					<div
						class="flex flex-col gap-3 rounded-xl border border-dashed p-4 sm:flex-row sm:items-center sm:justify-between"
					>
						<div class="min-w-0">
							<p class="font-medium">Want a heads-up when something new lands?</p>
							<p class="text-sm text-muted-foreground">
								At most one note a day for titles you track. Nothing else changes.
							</p>
						</div>
						<div class="flex shrink-0 gap-2">
							<Button
								type="button"
								variant="ghost"
								class="h-10"
								disabled={releaseNudgeBusy}
								onclick={() => answerReleaseNudge(false)}
							>
								No thanks
							</Button>
							<Button
								type="button"
								class="h-10"
								disabled={releaseNudgeBusy}
								onclick={() => answerReleaseNudge(true)}
							>
								Enable
							</Button>
						</div>
					</div>
				{/if}

				{#if media.tracked.length}
					<SegmentedControl
						value={group}
						onValueChange={(v) => (group = v as Group)}
						items={GROUPS.map((g) => ({ value: g.v, label: g.l }))}
						size="sm"
						aria-label="Filter by kind"
					/>
				{/if}

				{#if upcomingTiles.length}
					<div class="space-y-2">
						{@render shelfHeader(
							'Coming up',
							comingExpanded,
							upcomingTiles.length > 3 ? () => (comingExpanded = !comingExpanded) : null
						)}
						{@render shelf(upcomingTiles, comingExpanded)}
					</div>
				{/if}

				{#if trackingTiles.length}
					<div class="space-y-2">
						{@render shelfHeader(
							'Tracking',
							trackingExpanded,
							trackingTiles.length > 3 ? () => (trackingExpanded = !trackingExpanded) : null
						)}
						{@render shelf(trackingTiles, trackingExpanded)}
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
									<!-- One prominent tap for the next episode; a couple of skip-ahead
									     chips, then the detail dialog for anything deeper. -->
									<div class="flex flex-wrap items-center gap-1.5">
										<Button
											type="button"
											size="sm"
											class="h-10 gap-1.5 px-3 text-xs"
											disabled={marking.has(item.t.id)}
											onclick={() => markEpisodeWatched(item.t, item.unwatched[0])}
										>
											<Check class="size-3.5" /> Mark {unit}
											{item.unwatched[0]} watched
										</Button>
										{#each item.unwatched.slice(1, 3) as n (n)}
											<button
												type="button"
												class="min-h-10 min-w-10 rounded-md border px-2.5 text-xs tabular-nums text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary disabled:opacity-50"
												title="Mark {unit} {n} watched"
												disabled={marking.has(item.t.id)}
												onclick={() => markEpisodeWatched(item.t, n)}
											>
												{n}
											</button>
										{/each}
										{#if item.unwatched.length > 3}
											<button
												type="button"
												class="min-h-10 rounded-md border border-dashed px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted"
												onclick={() => (detailItem = item.t)}
											>
												+{item.unwatched.length - 3} more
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
							<div class="pt-2">
								{@render shelf(completedTiles, false)}
							</div>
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
