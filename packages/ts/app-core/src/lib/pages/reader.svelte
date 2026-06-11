<script lang="ts">
	import { onMount } from 'svelte';
	import DOMPurify from 'dompurify';
	import { toast } from 'svelte-sonner';
	import type {
		FeedItem,
		FeedRecommendation,
		MediaDetail,
		MediaKind,
		MediaRelease,
		MediaSearchResult,
		TrackedMedia
	} from '@pendi/types';
	import * as Tabs from '@pendi/ui/tabs';
	import * as Dialog from '@pendi/ui/dialog';
	import * as Select from '@pendi/ui/select';
	import * as Sheet from '@pendi/ui/sheet';
	import * as Collapsible from '@pendi/ui/collapsible';
	import * as DropdownMenu from '@pendi/ui/dropdown-menu';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Switch } from '@pendi/ui/switch';
	import { Label } from '@pendi/ui/label';
	import {
		Plus,
		Rss,
		X,
		ExternalLink,
		CheckCheck,
		Search,
		CalendarClock,
		Sparkles,
		ChevronRight,
		Folder,
		FolderPlus,
		Inbox,
		MoreHorizontal,
		PanelLeft,
		RefreshCw
	} from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';
	import { reader } from '$lib/reader-store.svelte.js';
	import { useSyncedTab } from '$lib/use-synced-tab.svelte.js';
	import { prefs } from '$lib/prefs.svelte.js';
	import { applyBionic, bionicText } from '$lib/bionic.js';

	let view = $state<'auth' | 'guest' | 'ready'>('auth');

	// Tabs sync with ?tab=… so reloads and deep links land on the right pane.
	const tab = useSyncedTab(['articles', 'watchlist'] as const, 'articles');

	// ── Articles state ─────────────────────────────────────────────────────────
	// Subscriptions/folders/read marks live in the local reader store; the API
	// only proxies the actual feed fetches. Items are session state.
	let itemsByFeed = $state<Record<string, FeedItem[]>>({});
	let failedFeeds = $state<string[]>([]);
	let refreshing = $state(false);
	let recommendations = $state<FeedRecommendation[]>([]);
	let unreadOnly = $state(false);
	let scope = $state<
		{ kind: 'all' } | { kind: 'folder'; id: string } | { kind: 'feed'; url: string }
	>({ kind: 'all' });
	let openFolders = $state<Record<string, boolean>>({});
	let sidebarOpen = $state(false); // mobile sheet
	let reading = $state<FeedItem | null>(null);

	let addOpen = $state(false);
	let addUrl = $state('');
	let addFolderId = $state<string>('');
	let adding = $state(false);
	let folderDialog = $state<{ open: boolean; name: string; editingId: string | null }>({
		open: false,
		name: '',
		editingId: null
	});

	// ── Watchlist state ────────────────────────────────────────────────────────
	let tracked = $state<TrackedMedia[]>([]);
	let releases = $state<MediaRelease[]>([]);
	/** Already-released drops from the last 30 days (filtered against watched). */
	let pastReleases = $state<MediaRelease[]>([]);
	let mediaQuery = $state('');
	let mediaKind = $state<MediaKind>('anime');
	let mediaResults = $state<MediaSearchResult[]>([]);
	let mediaSearching = $state(false);
	/** Which providers answered the LAST search — [] means none configured. */
	let mediaProviders = $state<string[] | null>(null);
	let searchSeq = 0;
	let debounceTimer: ReturnType<typeof setTimeout> | undefined;

	// ── Detail dialog (episodes, description, completion) ─────────────────────
	let detail = $state<{ tracked: TrackedMedia; rich: MediaDetail | null; loading: boolean } | null>(
		null
	);
	let progressBusy = $state(false);
	let completedOpen = $state(false);

	const tracking = $derived(tracked.filter((t) => !t.completedAt));
	const completed = $derived(tracked.filter((t) => t.completedAt));

	function openDetail(t: TrackedMedia) {
		detail = { tracked: t, rich: null, loading: true };
		void api
			.getMediaDetail(t.provider, t.externalId, t.kind)
			.then((rich) => {
				if (detail?.tracked.id === t.id) detail = { ...detail, rich, loading: false };
			})
			.catch(() => {
				if (detail?.tracked.id === t.id) detail = { ...detail, loading: false };
			});
	}

	function openDetailForRelease(rel: MediaRelease) {
		const t = tracked.find(
			(x) => x.provider === rel.provider && x.externalId === rel.externalId
		);
		if (t) openDetail(t);
	}

	/** "Ep 10" / "Ch 112" → 10 / 112; null for unnumbered labels (movies…). */
	const epNumOf = (label: string): number | null => {
		const m = /(?:ep|episode|ch|chapter)\.?\s*#?(\d+)/i.exec(label);
		return m ? Number(m[1]) : null;
	};

	/**
	 * Per-series catch-up: every aired-but-unwatched episode. "Aired" is
	 * inferred from the next upcoming release (next − 1), else the highest
	 * past release we synced, else the full count (finished shows).
	 */
	const backlogSeries = $derived.by(() => {
		const numsFor = (list: MediaRelease[], t: TrackedMedia) =>
			list
				.filter((r) => r.provider === t.provider && r.externalId === t.externalId)
				.map((r) => epNumOf(r.label))
				.filter((n): n is number => n !== null);
		const out: { t: TrackedMedia; aired: number; unwatched: number[] }[] = [];
		for (const t of tracked) {
			if (t.completedAt) continue;
			const epCount = t.meta?.episodes ?? null;
			const future = numsFor(releases, t);
			const past = numsFor(pastReleases, t);
			let aired: number;
			if (future.length) aired = Math.min(...future) - 1;
			else if (past.length) aired = Math.max(...past);
			else if (epCount) aired = epCount; // no schedule info → assume it's all out
			else aired = 0; // ongoing, unknown count, nothing synced yet
			if (epCount) aired = Math.min(aired, epCount);
			const watched = new Set(t.watchedEpisodes);
			const unwatched: number[] = [];
			for (let n = 1; n <= aired; n++) if (!watched.has(n)) unwatched.push(n);
			if (unwatched.length) out.push({ t, aired, unwatched });
		}
		return out.sort((a, b) => a.t.title.localeCompare(b.t.title));
	});

	/** Patch a tracked row and reflect it everywhere (list + open dialog). */
	async function patchTracked(
		id: string,
		input: { watchedEpisodes?: number[]; completed?: boolean }
	) {
		const updated = await api.updateTrackedMedia(id, input);
		tracked = tracked.map((t) => (t.id === id ? updated : t));
		if (detail?.tracked.id === id) detail = { ...detail, tracked: updated };
		if (updated.completedAt) completedOpen = true;
		return updated;
	}

	/** One-tap "watched it" for a single episode chip in the backlog. */
	async function markEpisodeWatched(t: TrackedMedia, n: number) {
		try {
			await patchTracked(t.id, { watchedEpisodes: [...t.watchedEpisodes, n] });
		} catch {
			toast.error("Couldn't mark that watched.");
		}
	}

	async function patchProgress(input: { watchedEpisodes?: number[]; completed?: boolean }) {
		if (!detail || progressBusy) return;
		progressBusy = true;
		try {
			await patchTracked(detail.tracked.id, input);
		} catch {
			toast.error("Couldn't save your progress.");
		} finally {
			progressBusy = false;
		}
	}

	function toggleEpisode(n: number) {
		if (!detail) return;
		const cur = new Set(detail.tracked.watchedEpisodes);
		if (cur.has(n)) cur.delete(n);
		else cur.add(n);
		void patchProgress({ watchedEpisodes: [...cur] });
	}

	const episodeCount = (t: TrackedMedia, rich: MediaDetail | null): number =>
		rich?.episodes ?? t.meta?.episodes ?? 0;
	const unitOf = (kind: MediaKind): string =>
		kind === 'manga' || kind === 'webtoon' || kind === 'fiction' || kind === 'book'
			? 'Ch'
			: 'Ep';

	const KINDS: { v: MediaKind; l: string }[] = [
		{ v: 'anime', l: 'Anime' },
		{ v: 'manga', l: 'Manga' },
		{ v: 'tv', l: 'TV show' },
		{ v: 'movie', l: 'Movie' },
		{ v: 'game', l: 'Game' },
		{ v: 'book', l: 'Book' }
	];

	// ── Derived reader views ───────────────────────────────────────────────────

	const topLevelSubs = $derived(reader.subs.filter((s) => !s.folderId));
	const subsOfFolder = (folderId: string) => reader.subs.filter((s) => s.folderId === folderId);

	const unreadByFeed = $derived.by(() => {
		const m: Record<string, number> = {};
		for (const s of reader.subs) {
			m[s.url] = (itemsByFeed[s.url] ?? []).filter((i) => !reader.isRead(s.url, i.guid)).length;
		}
		return m;
	});
	const unreadOfFolder = (folderId: string) =>
		subsOfFolder(folderId).reduce((n, s) => n + (unreadByFeed[s.url] ?? 0), 0);
	const unreadTotal = $derived(Object.values(unreadByFeed).reduce((a, b) => a + b, 0));

	const scopedUrls = $derived(
		scope.kind === 'all'
			? reader.subs.map((s) => s.url)
			: scope.kind === 'folder'
				? subsOfFolder(scope.id).map((s) => s.url)
				: [scope.url]
	);
	const scopeTitle = $derived.by(() => {
		const s = scope; // narrow once — closures don't keep $state narrowing
		if (s.kind === 'all') return 'All items';
		if (s.kind === 'folder') return reader.folders.find((f) => f.id === s.id)?.name ?? 'Folder';
		return reader.subs.find((x) => x.url === s.url)?.title ?? 'Feed';
	});

	const scopedItems = $derived(
		scopedUrls
			.flatMap((u) => itemsByFeed[u] ?? [])
			.map((i) => ({ ...i, read: reader.isRead(i.feedId, i.guid) }))
			.filter((i) => !unreadOnly || !i.read)
			.sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
	);

	const dayGroups = $derived.by(() => {
		const groups: { label: string; items: FeedItem[] }[] = [];
		for (const item of scopedItems) {
			const label = dayLabel(item.publishedAt);
			const last = groups[groups.length - 1];
			if (last && last.label === label) last.items.push(item);
			else groups.push({ label, items: [item] });
		}
		return groups;
	});

	// ── Fetching ───────────────────────────────────────────────────────────────

	/** Items live server-side now: one call returns everything, read flags included. */
	async function loadItems() {
		if (!reader.subs.length) {
			itemsByFeed = {};
			return;
		}
		const items = await api.getFeedItems({ limit: 400 }).catch(() => [] as FeedItem[]);
		reader.seedRead(items);
		const urlByFeedId = new Map(reader.subs.map((s) => [s.feedId, s.url]));
		const grouped: Record<string, FeedItem[]> = {};
		for (const item of items) {
			const url = urlByFeedId.get(item.feedId);
			if (!url) continue;
			(grouped[url] ??= []).push(item);
		}
		itemsByFeed = grouped;
		// Feed titles refresh server-side on poll; mirror them into the sidebar.
		failedFeeds = reader.subs
			.filter((sub) => !(sub.url in grouped))
			.map((sub) => sub.url);
	}

	async function refreshAll() {
		if (!reader.subs.length || refreshing) return;
		refreshing = true;
		try {
			await api.refreshFeeds(); // server polls this account's feeds
		} catch {
			/* a failed poll still leaves the stored items below */
		}
		await loadItems();
		await reader.load(true); // pick up refreshed titles/art
		refreshing = false;
	}

	async function loadRecommendations() {
		recommendations = await api.getFeedRecommendations().catch(() => []);
	}

	async function loadWatchlist() {
		try {
			// "Coming up" is strictly future; anything already aired belongs to
			// the backlog (last 30 days, minus what's been watched).
			const now = new Date();
			const horizon = new Date(now.getTime() + 15 * 86400000);
			const lookback = new Date(now.getTime() - 30 * 86400000);
			[tracked, releases, pastReleases] = await Promise.all([
				api.getTrackedMedia(),
				api.getReleases(now.toISOString(), horizon.toISOString()),
				api.getReleases(lookback.toISOString(), now.toISOString())
			]);
		} catch {
			/* watchlist is non-critical */
		}
	}

	// ── Subscriptions / folders ────────────────────────────────────────────────

	async function subscribe(url: string, folderId?: string) {
		if (reader.isSubscribed(url)) {
			toast.info('Already subscribed to that feed.');
			return;
		}
		adding = true;
		try {
			const sub = await reader.subscribe(url, folderId || undefined);
			await loadItems();
			toast.success(`Subscribed to ${sub.title}.`);
			addUrl = '';
			addOpen = false;
		} catch (err) {
			toast.error(
				(err as Error).message.replace(/^Pendi API \d+ [^:]*:?\s*/, '') || 'Subscription failed.'
			);
		} finally {
			adding = false;
		}
	}

	function unsubscribe(url: string) {
		const title = reader.subs.find((s) => s.url === url)?.title ?? 'feed';
		reader.unsubscribe(url);
		delete itemsByFeed[url];
		if (scope.kind === 'feed' && scope.url === url) scope = { kind: 'all' };
		toast.success(`Unsubscribed from ${title}.`);
	}

	async function saveFolder() {
		const name = folderDialog.name.trim();
		if (!name) return;
		if (folderDialog.editingId) {
			reader.renameFolder(folderDialog.editingId, name);
		} else {
			try {
				const folder = await reader.addFolder(name);
				openFolders[folder.id] = true;
			} catch {
				toast.error("Couldn't create that folder.");
				return;
			}
		}
		folderDialog = { open: false, name: '', editingId: null };
	}

	function removeFolder(id: string) {
		if (scope.kind === 'folder' && scope.id === id) scope = { kind: 'all' };
		reader.removeFolder(id);
	}

	// ── Drag-and-drop (same shape as syren's channel/category organizer) ──────

	let dragType = $state<'feed' | 'folder' | null>(null);
	let draggedId = $state<string | null>(null); // feed url or folder id
	let dropTargetId = $state<string | null>(null);
	let dropTargetKind = $state<'feed' | 'folder-header' | 'folder' | null>(null);
	let dropSide = $state<'above' | 'below'>('above');

	function startFeedDrag(e: DragEvent, url: string) {
		if (!e.dataTransfer) return;
		dragType = 'feed';
		draggedId = url;
		e.dataTransfer.effectAllowed = 'move';
		e.dataTransfer.setData('text/plain', url);
	}

	function startFolderDrag(e: DragEvent, folderId: string) {
		if (!e.dataTransfer) return;
		dragType = 'folder';
		draggedId = folderId;
		e.dataTransfer.effectAllowed = 'move';
		e.dataTransfer.setData('text/plain', folderId);
	}

	function onFeedDragOver(e: DragEvent, url: string) {
		if (dragType !== 'feed' || !draggedId || draggedId === url) return;
		e.preventDefault();
		e.stopPropagation();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		dropTargetId = url;
		dropTargetKind = 'feed';
		dropSide = e.clientY < rect.top + rect.height / 2 ? 'above' : 'below';
	}

	function onFolderHeaderDragOver(e: DragEvent, folderId: string) {
		if (dragType !== 'feed' || !draggedId) return;
		e.preventDefault();
		e.stopPropagation();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		dropTargetId = folderId;
		dropTargetKind = 'folder-header';
	}

	function onFolderWrapperDragOver(e: DragEvent, folderId: string) {
		if (!draggedId) return;
		if (dragType === 'feed') {
			e.preventDefault();
			if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
			dropTargetId = folderId;
			dropTargetKind = 'folder-header';
		} else if (dragType === 'folder' && draggedId !== folderId) {
			e.preventDefault();
			if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
			const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
			dropTargetId = folderId;
			dropTargetKind = 'folder';
			dropSide = e.clientY < rect.top + rect.height / 2 ? 'above' : 'below';
		}
	}

	function onTopLevelZoneDragOver(e: DragEvent) {
		if (dragType !== 'feed' || !draggedId) return;
		e.preventDefault();
		e.stopPropagation();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		dropTargetId = '__top__';
		dropTargetKind = 'feed';
	}

	function onDragLeave(e: DragEvent) {
		const related = e.relatedTarget as Node | null;
		if (related && (e.currentTarget as HTMLElement).contains(related)) return;
		e.stopPropagation();
		dropTargetId = null;
		dropTargetKind = null;
	}

	function onDrop(e: DragEvent) {
		e.preventDefault();
		e.stopPropagation();
		if (!draggedId || !dropTargetId) return resetDrag();
		if (dragType === 'feed') handleFeedDrop();
		else if (dragType === 'folder') handleFolderDrop();
		resetDrag();
	}

	function handleFeedDrop() {
		const dragged = reader.subs.find((s) => s.url === draggedId);
		if (!dragged) return;

		// Dropped onto a folder header (or the top-level zone): append to that group.
		if (dropTargetKind === 'folder-header' || dropTargetId === '__top__') {
			const folderId = dropTargetId === '__top__' ? undefined : dropTargetId!;
			const group = (folderId ? subsOfFolder(folderId) : topLevelSubs).filter(
				(s) => s.url !== dragged.url
			);
			reader.reorderSubs([...group.map((s) => s.url), dragged.url], folderId);
			if (folderId) openFolders[folderId] = true;
			return;
		}

		// Dropped onto a feed row: insert above/below within that row's group.
		const target = reader.subs.find((s) => s.url === dropTargetId);
		if (!target) return;
		const folderId = target.folderId;
		const group = (folderId ? subsOfFolder(folderId) : topLevelSubs).filter(
			(s) => s.url !== dragged.url
		);
		let insertIdx = group.findIndex((s) => s.url === target.url);
		if (insertIdx < 0) insertIdx = group.length;
		if (dropSide === 'below') insertIdx++;
		const urls = group.map((s) => s.url);
		urls.splice(insertIdx, 0, dragged.url);
		reader.reorderSubs(urls, folderId);
	}

	function handleFolderDrop() {
		if (dropTargetKind !== 'folder') return;
		const ids = reader.folders.map((f) => f.id).filter((id) => id !== draggedId);
		let insertIdx = ids.indexOf(dropTargetId!);
		if (insertIdx < 0) insertIdx = ids.length;
		if (dropSide === 'below') insertIdx++;
		ids.splice(insertIdx, 0, draggedId!);
		reader.reorderFolders(ids);
	}

	function resetDrag() {
		dragType = null;
		draggedId = null;
		dropTargetId = null;
		dropTargetKind = null;
	}

	// ── Reading ────────────────────────────────────────────────────────────────

	function openItem(item: FeedItem) {
		reading = item;
		reader.markRead(item.feedId, [item.guid]);
	}

	function markScopeRead() {
		for (const url of scopedUrls) {
			const guids = (itemsByFeed[url] ?? []).map((i) => i.guid);
			reader.markRead(url, guids);
		}
	}

	function selectScope(next: typeof scope) {
		scope = next;
		sidebarOpen = false;
	}

	// ── Watchlist (server-side tracked media, unchanged) ───────────────────────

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
					toast.error("Search hiccuped — try again in a moment.");
				}
			} finally {
				if (mine === searchSeq) mediaSearching = false;
			}
		}, 350);
	}

	async function track(r: MediaSearchResult) {
		try {
			await api.trackMedia({
				kind: r.kind,
				provider: r.provider,
				externalId: r.externalId,
				title: r.title,
				imageUrl: r.imageUrl,
				url: r.url,
				meta: r.meta
			});
			mediaQuery = '';
			mediaResults = [];
			toast.success(`Tracking "${r.title}" — releases will land on your timeline.`);
			await loadWatchlist();
		} catch {
			toast.error("Couldn't track that.");
		}
	}

	async function untrack(t: TrackedMedia) {
		try {
			await api.untrackMedia(t.id);
			await loadWatchlist();
		} catch {
			toast.error("Couldn't remove that.");
		}
	}

	// ── Helpers ────────────────────────────────────────────────────────────────

	const stripHtml = (html: string): string => {
		const div = document.createElement('div');
		div.innerHTML = html;
		return (div.textContent ?? '').trim();
	};
	// Server-side sanitizer already restricts iframe hosts to known players;
	// client pass re-checks everything else but must let those media tags through.
	const clean = (html: string): string =>
		DOMPurify.sanitize(html, {
			ADD_TAGS: ['iframe', 'video', 'audio', 'source'],
			ADD_ATTR: ['allowfullscreen', 'frameborder', 'allow', 'controls', 'poster', 'preload']
		});
	/** Sanitize, then bionic-format text nodes when the reading pref is on. */
	const cleanForReading = (html: string): string =>
		prefs.current.bionic ? applyBionic(clean(html)) : clean(html);
	const timeAgo = (iso?: string): string => {
		if (!iso) return '';
		const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
		if (mins < 60) return `${mins}m`;
		const h = Math.round(mins / 60);
		if (h < 24) return `${h}h`;
		return `${Math.round(h / 24)}d`;
	};
	const dayLabel = (iso?: string): string => {
		if (!iso) return 'Earlier';
		const d = new Date(iso);
		const today = new Date();
		const yesterday = new Date(today);
		yesterday.setDate(today.getDate() - 1);
		const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
		if (same(d, today)) return 'Today';
		if (same(d, yesterday)) return 'Yesterday';
		return d.toLocaleDateString('en', { weekday: 'long', month: 'short', day: 'numeric' });
	};
	const releaseDay = (iso: string): string => {
		// Compare LOCAL calendar days — slicing the ISO string compares UTC
		// dates, which says "today" for yesterday's drop east of Greenwich.
		const d = new Date(iso);
		const now = new Date();
		const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
		if (sameDay(d, now)) return 'today';
		const tomorrow = new Date(now);
		tomorrow.setDate(now.getDate() + 1);
		if (sameDay(d, tomorrow)) return 'tomorrow';
		const yesterday = new Date(now);
		yesterday.setDate(now.getDate() - 1);
		if (sameDay(d, yesterday)) return 'yesterday';
		return d.toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' });
	};
	const hideBrokenImg = (e: Event) =>
		((e.currentTarget as HTMLImageElement).style.display = 'none');

	onMount(async () => {
		await auth.restore();
		if (!auth.isLoggedIn) {
			view = 'guest';
			return;
		}
		view = 'ready';
		await reader.load().catch(() => {});
		await Promise.all([
			loadItems(),
			loadWatchlist(),
			reader.subs.length ? Promise.resolve() : loadRecommendations()
		]);
	});

	// "Coming up" is windowed from *today* server-side, so a tab that lives
	// past midnight shows yesterday's list. Reload on day rollover — checked on
	// a slow tick AND on focus/visibility, since timers don't fire through
	// laptop sleep. (Separate non-async onMount: async ones can't clean up.)
	onMount(() => {
		let day = new Date().toDateString();
		const refreshIfNewDay = () => {
			if (new Date().toDateString() === day) return;
			day = new Date().toDateString();
			if (auth.isLoggedIn) void loadWatchlist();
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
</script>

{#snippet feedRow(sub: (typeof reader.subs)[number], indent: boolean)}
	{@const isDragged = dragType === 'feed' && draggedId === sub.url}
	{@const isDropTarget = dropTargetKind === 'feed' && dropTargetId === sub.url}
	<div
		class="relative"
		role="listitem"
		ondragover={(e) => onFeedDragOver(e, sub.url)}
		ondragleave={onDragLeave}
		ondrop={onDrop}
	>
		{#if isDropTarget && dropSide === 'above'}
			<div class="absolute -top-px right-0 left-0 z-10 h-0.5 rounded-full bg-primary"></div>
		{/if}
		<div
			class={`group flex items-center gap-2 rounded-lg py-1.5 pr-1 transition-colors hover:bg-muted ${indent ? 'pl-7' : 'pl-2'} ${scope.kind === 'feed' && scope.url === sub.url ? 'bg-primary/10 text-primary' : ''} ${isDragged ? 'opacity-40' : ''}`}
			role="listitem"
			draggable="true"
			ondragstart={(e) => startFeedDrag(e, sub.url)}
			ondragend={resetDrag}
		>
		<button
			type="button"
			class="flex min-w-0 flex-1 items-center gap-2 text-left"
			onclick={() => selectScope({ kind: 'feed', url: sub.url })}
		>
			{#if sub.imageUrl}
				<img
					src={sub.imageUrl}
					alt=""
					class="size-4 shrink-0 rounded-sm object-cover"
					loading="lazy"
					onerror={hideBrokenImg}
				/>
			{:else}
				<Rss class="size-3.5 shrink-0 text-muted-foreground" />
			{/if}
			<span class="truncate text-sm">{sub.title}</span>
		</button>
		{#if unreadByFeed[sub.url]}
			<span class="shrink-0 text-xs tabular-nums text-muted-foreground"
				>{unreadByFeed[sub.url]}</span
			>
		{/if}
		<DropdownMenu.Root>
			<DropdownMenu.Trigger
				class="shrink-0 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 hover:text-foreground"
				aria-label="Feed options for {sub.title}"
			>
				<MoreHorizontal class="size-3.5" />
			</DropdownMenu.Trigger>
			<DropdownMenu.Content align="start" class="w-44">
				<DropdownMenu.Sub>
					<DropdownMenu.SubTrigger>Move to folder</DropdownMenu.SubTrigger>
					<DropdownMenu.SubContent>
						<DropdownMenu.Item onclick={() => reader.moveToFolder(sub.url, undefined)}>
							No folder
						</DropdownMenu.Item>
						{#each reader.folders as folder (folder.id)}
							<DropdownMenu.Item onclick={() => reader.moveToFolder(sub.url, folder.id)}>
								{folder.name}
							</DropdownMenu.Item>
						{/each}
					</DropdownMenu.SubContent>
				</DropdownMenu.Sub>
				{#if sub.siteUrl}
					<DropdownMenu.Item onclick={() => window.open(sub.siteUrl, '_blank')}>
						Open website
					</DropdownMenu.Item>
				{/if}
				<DropdownMenu.Separator />
				<DropdownMenu.Item variant="destructive" onclick={() => unsubscribe(sub.url)}>
					Unsubscribe
				</DropdownMenu.Item>
			</DropdownMenu.Content>
		</DropdownMenu.Root>
		</div>
		{#if isDropTarget && dropSide === 'below'}
			<div class="absolute -bottom-px right-0 left-0 z-10 h-0.5 rounded-full bg-primary"></div>
		{/if}
	</div>
{/snippet}

{#snippet sidebar()}
	<nav class="flex h-full flex-col">
		<!-- Add actions live up top, next to the rest of the page's controls. -->
		<div class="mb-2 flex shrink-0 gap-1 border-b pb-2">
			<Button variant="ghost" size="sm" class="flex-1 gap-1.5" onclick={() => (addOpen = true)}>
				<Plus class="size-3.5" /> Feed
			</Button>
			<Button
				variant="ghost"
				size="sm"
				class="flex-1 gap-1.5"
				onclick={() => (folderDialog = { open: true, name: '', editingId: null })}
			>
				<FolderPlus class="size-3.5" /> Folder
			</Button>
		</div>
		<div class="flex-1 space-y-0.5 overflow-y-auto">
			<button
				type="button"
				class={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted ${scope.kind === 'all' ? 'bg-primary/10 text-primary' : ''}`}
				onclick={() => selectScope({ kind: 'all' })}
			>
				<Inbox class="size-4 shrink-0" />
				<span class="flex-1 text-sm font-medium">All items</span>
				{#if unreadTotal}
					<span class="text-xs tabular-nums text-muted-foreground">{unreadTotal}</span>
				{/if}
			</button>

			{#each reader.folders as folder (folder.id)}
				{@const isFolderDragged = dragType === 'folder' && draggedId === folder.id}
				{@const isFolderDropTarget = dropTargetKind === 'folder' && dropTargetId === folder.id}
				{@const isHeaderDrop = dropTargetKind === 'folder-header' && dropTargetId === folder.id}
				<div
					class={`relative ${isFolderDragged ? 'opacity-40' : ''}`}
					role="group"
					ondragover={(e) => onFolderWrapperDragOver(e, folder.id)}
					ondragleave={onDragLeave}
					ondrop={onDrop}
				>
					{#if isFolderDropTarget && dropSide === 'above'}
						<div class="absolute -top-px right-0 left-0 z-10 h-0.5 rounded-full bg-primary"></div>
					{/if}
					<Collapsible.Root
						bind:open={() => openFolders[folder.id] ?? true, (v) => (openFolders[folder.id] = v)}
					>
					<div
						class={`group flex items-center gap-1 rounded-lg py-1.5 pr-1 pl-1 transition-colors hover:bg-muted ${scope.kind === 'folder' && scope.id === folder.id ? 'bg-primary/10 text-primary' : ''} ${isHeaderDrop ? 'bg-primary/10 ring-1 ring-primary/40' : ''}`}
						role="group"
						draggable="true"
						ondragstart={(e) => startFolderDrag(e, folder.id)}
						ondragend={resetDrag}
						ondragover={(e) => onFolderHeaderDragOver(e, folder.id)}
						ondragleave={onDragLeave}
						ondrop={onDrop}
					>
						<Collapsible.Trigger
							class="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground"
							aria-label="Toggle {folder.name}"
						>
							<ChevronRight
								class={`size-3.5 transition-transform ${(openFolders[folder.id] ?? true) ? 'rotate-90' : ''}`}
							/>
						</Collapsible.Trigger>
						<button
							type="button"
							class="flex min-w-0 flex-1 items-center gap-2 text-left"
							onclick={() => selectScope({ kind: 'folder', id: folder.id })}
						>
							<Folder class="size-4 shrink-0 text-muted-foreground" />
							<span class="truncate text-sm font-medium">{folder.name}</span>
						</button>
						{#if unreadOfFolder(folder.id)}
							<span class="shrink-0 text-xs tabular-nums text-muted-foreground"
								>{unreadOfFolder(folder.id)}</span
							>
						{/if}
						<DropdownMenu.Root>
							<DropdownMenu.Trigger
								class="shrink-0 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 hover:text-foreground"
								aria-label="Folder options for {folder.name}"
							>
								<MoreHorizontal class="size-3.5" />
							</DropdownMenu.Trigger>
							<DropdownMenu.Content align="start" class="w-44">
								<DropdownMenu.Item
									onclick={() =>
										(folderDialog = { open: true, name: folder.name, editingId: folder.id })}
								>
									Rename
								</DropdownMenu.Item>
								<DropdownMenu.Item variant="destructive" onclick={() => removeFolder(folder.id)}>
									Remove folder
								</DropdownMenu.Item>
							</DropdownMenu.Content>
						</DropdownMenu.Root>
					</div>
					<Collapsible.Content>
						{#each subsOfFolder(folder.id) as sub (sub.url)}
							{@render feedRow(sub, true)}
						{:else}
							<p class="py-1 pl-7 text-xs text-muted-foreground">No feeds yet</p>
						{/each}
					</Collapsible.Content>
					</Collapsible.Root>
					{#if isFolderDropTarget && dropSide === 'below'}
						<div class="absolute -bottom-px right-0 left-0 z-10 h-0.5 rounded-full bg-primary"></div>
					{/if}
				</div>
			{/each}

			{#each topLevelSubs as sub (sub.url)}
				{@render feedRow(sub, false)}
			{/each}

			{#if dragType === 'feed' && reader.subs.find((s) => s.url === draggedId)?.folderId}
				<!-- Mirror of syren's "uncategorize" zone: drop to pull out of its folder. -->
				<div
					class={`mt-1 rounded-lg border border-dashed px-2 py-2 text-center text-xs transition-colors ${dropTargetId === '__top__' ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground'}`}
					role="region"
					ondragover={onTopLevelZoneDragOver}
					ondragleave={onDragLeave}
					ondrop={onDrop}
				>
					Drop here to remove from folder
				</div>
			{/if}
		</div>

	</nav>
{/snippet}

<main class="mx-auto max-w-5xl px-5 py-10 pb-28">
	{#if view === 'guest'}
		<div class="flex min-h-[60vh] flex-col items-center justify-center text-center">
			<Rss class="size-8 text-muted-foreground" />
			<h1 class="mt-3 font-display text-2xl font-semibold tracking-tight">Your reader</h1>
			<p class="mt-2 max-w-sm text-sm text-muted-foreground">
				News and releases from the things you care about, inside Pendi.
			</p>
			<Button class="mt-6" href="/login">Log in</Button>
		</div>
	{:else if view === 'ready'}
		<!-- Header + tabs live in the same centered 2xl column as every other
		     page; only the subscribed two-pane area below uses the full width. -->
		<header class="mx-auto mb-6 max-w-2xl space-y-1">
			<h1 class="font-display text-3xl font-semibold tracking-tight">Reader</h1>
			<p class="text-sm text-muted-foreground">
				The things you follow, without opening five other apps. Your feeds follow your account.
			</p>
		</header>

		<Tabs.Root bind:value={tab.value} class="w-full">
			<Tabs.List class="mx-auto grid w-full max-w-2xl grid-cols-2">
				<Tabs.Trigger value="articles">
					Articles{#if unreadTotal}&nbsp;<span class="text-xs text-muted-foreground"
							>({unreadTotal})</span
						>{/if}
				</Tabs.Trigger>
				<Tabs.Trigger value="watchlist">Watchlist</Tabs.Trigger>
			</Tabs.List>

			<!-- ── Articles ─────────────────────────────────────────────────────── -->
			<Tabs.Content value="articles" class="pt-4">
				{#if reader.subs.length}
					<div class="flex gap-6">
						<!-- Folders + feeds sidebar (NNW-style); Sheet on mobile. -->
						<aside class="hidden w-60 shrink-0 md:block">
							{@render sidebar()}
						</aside>

						<section class="min-w-0 flex-1 space-y-4">
							<div class="flex items-center justify-between gap-2">
								<div class="flex min-w-0 items-center gap-2">
									<Button
										variant="ghost"
										size="icon"
										class="size-8 md:hidden"
										aria-label="Feeds and folders"
										onclick={() => (sidebarOpen = true)}
									>
										<PanelLeft class="size-4" />
									</Button>
									<h2 class="truncate font-medium">{scopeTitle}</h2>
								</div>
								<div class="flex shrink-0 items-center gap-2">
									<div class="mr-1 flex items-center gap-1.5">
										<Switch id="unread-only" bind:checked={unreadOnly} />
										<Label for="unread-only" class="text-xs text-muted-foreground">Unread</Label>
									</div>
									<Button
										variant="ghost"
										size="icon"
										class="size-8"
										aria-label="Refresh feeds"
										disabled={refreshing}
										onclick={refreshAll}
									>
										<RefreshCw class={`size-4 ${refreshing ? 'animate-spin' : ''}`} />
									</Button>
									<Button
										variant="ghost"
										size="icon"
										class="size-8"
										aria-label="Mark all read"
										title="Mark all read"
										onclick={markScopeRead}
									>
										<CheckCheck class="size-4" />
									</Button>
								</div>
							</div>

							{#if failedFeeds.length}
								<p class="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
									Couldn't refresh {failedFeeds.length === 1
										? (reader.subs.find((s) => s.url === failedFeeds[0])?.title ?? 'one feed')
										: `${failedFeeds.length} feeds`} just now.
								</p>
							{/if}

							{#if refreshing && !scopedItems.length}
								<div class="space-y-2.5">
									{#each Array(5) as _, i (i)}
										<div class="h-20 animate-pulse rounded-xl bg-muted"></div>
									{/each}
								</div>
							{:else if dayGroups.length}
								{#each dayGroups as group (group.label)}
									<div class="space-y-2">
										<p
											class="sticky top-0 z-10 bg-background/95 py-1 text-xs font-medium tracking-wide text-muted-foreground uppercase backdrop-blur"
										>
											{group.label}
										</p>
										<ul class="space-y-2">
											{#each group.items as item (item.feedId + item.guid)}
												<li>
													<button
														type="button"
														class="flex w-full items-start gap-3 rounded-xl border p-3.5 text-left transition-colors hover:border-primary/40 hover:bg-muted/40"
														onclick={() => openItem(item)}
													>
														<div class="min-w-0 flex-1">
															<div class="flex items-center gap-2 text-xs text-muted-foreground">
																{#if !item.read}
																	<span class="size-1.5 shrink-0 rounded-full bg-primary"></span>
																{/if}
																<span class="truncate">{item.feedTitle}</span>
																{#if item.publishedAt}
																	<span class="shrink-0">· {timeAgo(item.publishedAt)}</span>
																{/if}
															</div>
															<h3
																class={`mt-1 line-clamp-2 text-sm ${item.read ? 'font-normal text-muted-foreground' : 'font-medium'}`}
															>
																{item.title}
															</h3>
															{#if item.summary}
																<p
																	class="mt-1 line-clamp-2 text-xs leading-snug text-muted-foreground"
																>
																	{#if prefs.current.bionic}
																		<!-- eslint-disable-next-line svelte/no-at-html-tags — bionicText escapes everything -->
																		{@html bionicText(stripHtml(item.summary))}
																	{:else}
																		{stripHtml(item.summary)}
																	{/if}
																</p>
															{/if}
														</div>
														{#if item.imageUrl}
															<!-- NNW-style right-aligned preview thumbnail -->
															<img
																src={item.imageUrl}
																alt=""
																class="h-16 w-16 shrink-0 rounded-lg object-cover"
																loading="lazy"
																onerror={hideBrokenImg}
															/>
														{/if}
													</button>
												</li>
											{/each}
										</ul>
									</div>
								{/each}
							{:else}
								<p
									class="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground"
								>
									{unreadOnly ? "You're all caught up." : 'Nothing here yet — hit refresh.'}
								</p>
							{/if}
						</section>
					</div>
				{:else}
					<!-- Empty state: recommended feeds from your interests. -->
					<div class="mx-auto max-w-2xl space-y-4 rounded-xl border border-dashed p-6">
						<div class="text-center">
							<Sparkles class="mx-auto size-6 text-muted-foreground" />
							<p class="mt-2 font-medium">Build your reader</p>
							<p class="mt-1 text-sm text-muted-foreground">
								Based on your goals and hobbies, you might like these. Subscriptions live on this
								device — nothing is stored on the server.
							</p>
						</div>
						<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
							{#each recommendations as r (r.id)}
								<button
									type="button"
									class="group flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition-colors hover:border-primary/40 hover:bg-muted/40"
									onclick={() => subscribe(r.url)}
								>
									<span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
										<Rss class="size-4" />
									</span>
									<span class="min-w-0 flex-1">
										<span class="block truncate text-sm font-medium">{r.title}</span>
										{#if r.blurb}<span class="block truncate text-xs text-muted-foreground"
												>{r.blurb}</span
											>{/if}
									</span>
									<Plus class="size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
								</button>
							{/each}
						</div>
						<Button variant="outline" size="sm" class="gap-1.5" onclick={() => (addOpen = true)}>
							<Plus class="size-3.5" /> Add a feed by URL
						</Button>
					</div>
				{/if}
			</Tabs.Content>

			<!-- ── Watchlist ────────────────────────────────────────────────────── -->
			<!-- w-full matters: Tabs.Root is a flex column, and mx-auto alone would
			     shrink-wrap this pane to its content instead of the 2xl column. -->
			<Tabs.Content value="watchlist" class="mx-auto w-full max-w-2xl space-y-4 pt-4">
				<div class="flex gap-2">
					<Select.Root type="single" bind:value={mediaKind}>
						<Select.Trigger class="h-10 w-36 shrink-0">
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
							class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
						/>
						<Input
							class="h-10 pl-9"
							bind:value={mediaQuery}
							oninput={onMediaQuery}
							placeholder="Track something — Frieren, Dune, Baldur's Gate…"
						/>
					</div>
				</div>

				{#if mediaSearching}
					<p class="text-xs text-muted-foreground">Searching…</p>
				{:else if mediaQuery.trim().length >= 2 && mediaProviders && !mediaResults.length}
					<p class="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
						{#if mediaProviders.length === 0}
							This server can't search {KINDS.find((k) => k.v === mediaKind)?.l.toLowerCase()}s yet
							— it needs a provider key ({mediaKind === 'movie' || mediaKind === 'tv'
								? 'TMDB_API_KEY'
								: mediaKind === 'game'
									? 'TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET'
									: 'see .env.example'}).
						{:else}
							No matches for “{mediaQuery.trim()}” — try another spelling or kind.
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
											<span class="flex h-12 w-9 shrink-0 items-center justify-center rounded-md bg-muted">
												<CalendarClock class="size-4" />
											</span>
										{/if}
										<span class="min-w-0 flex-1">
											<span class="block truncate text-sm font-medium">{rel.title}</span>
											<span class="block text-xs text-muted-foreground">{rel.label}</span>
										</span>
										<span class="shrink-0 text-xs font-medium text-primary">{releaseDay(rel.releaseAt)}</span>
									</button>
								</li>
							{/each}
						</ul>
					</div>
				{/if}

				{#if tracking.length}
					<div class="space-y-2">
						<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Tracking</p>
						<ul class="grid grid-cols-1 gap-2 sm:grid-cols-2">
							{#each tracking as t (t.id)}
								{@const eps = episodeCount(t, null)}
								<li
									class="flex items-center gap-2.5 rounded-xl border p-2.5 transition-colors hover:border-primary/40 hover:bg-muted/40"
								>
									<button
										type="button"
										class="flex min-w-0 flex-1 items-center gap-2.5 text-left"
										onclick={() => openDetail(t)}
									>
										{#if t.imageUrl}
											<img src={t.imageUrl} alt="" class="h-12 w-9 shrink-0 rounded-md object-cover" loading="lazy" />
										{:else}
											<span class="flex h-12 w-9 shrink-0 items-center justify-center rounded-md bg-muted">
												<CalendarClock class="size-4" />
											</span>
										{/if}
										<span class="min-w-0 flex-1">
											<span class="block truncate text-sm font-medium">{t.title}</span>
											<span class="block text-xs text-muted-foreground capitalize">
												{t.kind}{#if eps}&nbsp;· {t.watchedEpisodes.length}/{eps}{/if}
											</span>
										</span>
									</button>
									<button
										type="button"
										class="shrink-0 text-muted-foreground transition-colors hover:text-destructive"
										aria-label="Stop tracking {t.title}"
										onclick={() => untrack(t)}
									>
										<X class="size-4" />
									</button>
								</li>
							{/each}
						</ul>
					</div>
				{/if}

				{#if backlogSeries.length}
					<!-- Catch-up shelf: every aired episode you haven't watched, per series. -->
					<div class="space-y-2">
						<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
							Backlog — out now, unwatched
						</p>
						<ul class="space-y-2">
							{#each backlogSeries as item (item.t.id)}
								{@const unit = unitOf(item.t.kind)}
								<li class="space-y-2 rounded-xl border p-2.5">
									<button
										type="button"
										class="flex w-full items-center gap-2.5 text-left"
										onclick={() => openDetail(item.t)}
									>
										{#if item.t.imageUrl}
											<img src={item.t.imageUrl} alt="" class="h-12 w-9 shrink-0 rounded-md object-cover" loading="lazy" />
										{:else}
											<span class="flex h-12 w-9 shrink-0 items-center justify-center rounded-md bg-muted">
												<CalendarClock class="size-4" />
											</span>
										{/if}
										<span class="min-w-0 flex-1">
											<span class="block truncate text-sm font-medium">{item.t.title}</span>
											<span class="block text-xs text-muted-foreground">
												{item.unwatched.length} to catch up · next {unit} {item.unwatched[0]}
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
												onclick={() => openDetail(item.t)}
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
							<ChevronRight class={`size-3.5 transition-transform ${completedOpen ? 'rotate-90' : ''}`} />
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
											onclick={() => openDetail(t)}
										>
											{#if t.imageUrl}
												<img src={t.imageUrl} alt="" class="h-12 w-9 shrink-0 rounded-md object-cover" loading="lazy" />
											{:else}
												<span class="flex h-12 w-9 shrink-0 items-center justify-center rounded-md bg-muted">
													<CheckCheck class="size-4" />
												</span>
											{/if}
											<span class="min-w-0 flex-1">
												<span class="block truncate text-sm font-medium">{t.title}</span>
												<span class="block text-xs text-muted-foreground capitalize">{t.kind} · finished</span>
											</span>
										</button>
										<button
											type="button"
											class="shrink-0 text-muted-foreground transition-colors hover:text-destructive"
											aria-label="Remove {t.title}"
											onclick={() => untrack(t)}
										>
											<X class="size-4" />
										</button>
									</li>
								{/each}
							</ul>
						</Collapsible.Content>
					</Collapsible.Root>
				{/if}

				{#if !tracked.length && !mediaResults.length}
					<p class="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
						Track shows, manga, games or books — new episodes and chapters get a slot on your
						timeline the day they drop. Webtoons & web serials work via their RSS feeds in
						Articles.
					</p>
				{/if}
			</Tabs.Content>
		</Tabs.Root>
	{/if}
</main>

<!-- Mobile sidebar -->
<Sheet.Root bind:open={sidebarOpen}>
	<Sheet.Content side="left" class="w-72 p-4 pt-10">
		{@render sidebar()}
	</Sheet.Content>
</Sheet.Root>

<!-- Add-feed dialog -->
<Dialog.Root bind:open={addOpen}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>Add a feed</Dialog.Title>
			<Dialog.Description>
				Paste any RSS/Atom URL — news sites, blogs, a RoyalRoad fiction, a Webtoon title, a Steam
				game's news feed.
			</Dialog.Description>
		</Dialog.Header>
		<form
			class="space-y-3"
			onsubmit={(e) => {
				e.preventDefault();
				if (addUrl.trim()) void subscribe(addUrl.trim(), addFolderId || undefined);
			}}
		>
			<Input bind:value={addUrl} placeholder="https://example.com/feed.xml" type="url" required />
			{#if reader.folders.length}
				<Select.Root type="single" bind:value={addFolderId}>
					<Select.Trigger class="w-full">
						{reader.folders.find((f) => f.id === addFolderId)?.name ?? 'No folder'}
					</Select.Trigger>
					<Select.Content>
						<Select.Item value="" label="No folder" />
						{#each reader.folders as folder (folder.id)}
							<Select.Item value={folder.id} label={folder.name} />
						{/each}
					</Select.Content>
				</Select.Root>
			{/if}
			{#if recommendations.length && reader.subs.length}
				<div class="max-h-44 space-y-1.5 overflow-y-auto">
					{#each recommendations.filter((r) => !reader.isSubscribed(r.url)).slice(0, 6) as r (r.id)}
						<button
							type="button"
							class="flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted"
							onclick={() => subscribe(r.url, addFolderId || undefined)}
						>
							<Rss class="size-3.5 shrink-0 text-muted-foreground" />
							<span class="truncate">{r.title}</span>
						</button>
					{/each}
				</div>
			{/if}
			<div class="flex justify-end gap-2">
				<Button type="button" variant="ghost" onclick={() => (addOpen = false)}>Cancel</Button>
				<Button type="submit" disabled={adding}>{adding ? 'Checking…' : 'Subscribe'}</Button>
			</div>
		</form>
	</Dialog.Content>
</Dialog.Root>

<!-- New/rename folder dialog -->
<Dialog.Root
	open={folderDialog.open}
	onOpenChange={(v) => (folderDialog = { ...folderDialog, open: v })}
>
	<Dialog.Content class="sm:max-w-sm">
		<Dialog.Header>
			<Dialog.Title>{folderDialog.editingId ? 'Rename folder' : 'New folder'}</Dialog.Title>
			<Dialog.Description>Group feeds the way you think about them.</Dialog.Description>
		</Dialog.Header>
		<form
			class="space-y-3"
			onsubmit={(e) => {
				e.preventDefault();
				saveFolder();
			}}
		>
			<Input bind:value={folderDialog.name} placeholder="Tech, Fiction, News…" required />
			<div class="flex justify-end gap-2">
				<Button
					type="button"
					variant="ghost"
					onclick={() => (folderDialog = { open: false, name: '', editingId: null })}
				>
					Cancel
				</Button>
				<Button type="submit">{folderDialog.editingId ? 'Rename' : 'Create'}</Button>
			</div>
		</form>
	</Dialog.Content>
</Dialog.Root>

<!-- Article view -->
<Dialog.Root open={reading !== null} onOpenChange={(v) => !v && (reading = null)}>
	<Dialog.Content class="max-h-[85vh] overflow-y-auto sm:max-w-xl">
		{#if reading}
			<Dialog.Header>
				<Dialog.Title class="pr-6 leading-snug">{reading.title}</Dialog.Title>
				<Dialog.Description>
					{reading.feedTitle}{reading.publishedAt ? ` · ${timeAgo(reading.publishedAt)} ago` : ''}
				</Dialog.Description>
			</Dialog.Header>
			{#if reading.videoUrl}
				<!-- Media enclosure per the RSS spec — podcast audio or a video file. -->
				{#if reading.videoType?.startsWith('audio/')}
					<audio controls preload="metadata" src={reading.videoUrl} class="w-full"></audio>
				{:else}
					<!-- svelte-ignore a11y_media_has_caption — feeds don't ship captions -->
					<video controls preload="metadata" src={reading.videoUrl} class="w-full rounded-lg"
					></video>
				{/if}
			{/if}
			<article
				class="prose-sm space-y-3 text-sm leading-relaxed [&_a]:underline [&_iframe]:aspect-video [&_iframe]:w-full [&_iframe]:rounded-lg [&_img]:rounded-lg [&_video]:w-full [&_video]:rounded-lg"
			>
				<!-- eslint-disable-next-line svelte/no-at-html-tags — sanitized server-side AND client-side -->
				{@html cleanForReading(reading.content || reading.summary)}
			</article>
			{#if reading.link}
				<div class="flex justify-end">
					<Button variant="outline" size="sm" class="gap-1.5" href={reading.link} target="_blank">
						<ExternalLink class="size-3.5" /> Open original
					</Button>
				</div>
			{/if}
		{/if}
	</Dialog.Content>
</Dialog.Root>

<!-- Media detail: metadata + per-episode progress -->
<Dialog.Root open={detail !== null} onOpenChange={(v) => !v && (detail = null)}>
	<Dialog.Content class="max-h-[85vh] overflow-y-auto sm:max-w-xl">
		{#if detail}
			{@const t = detail.tracked}
			{@const rich = detail.rich}
			{@const eps = episodeCount(t, rich)}
			{@const unit = unitOf(t.kind)}
			{@const watched = new Set(t.watchedEpisodes)}
			<Dialog.Header>
				<Dialog.Title class="pr-6 leading-snug">{rich?.title ?? t.title}</Dialog.Title>
				<Dialog.Description class="capitalize">
					{[
						t.kind,
						rich?.year,
						rich?.status,
						eps ? `${eps} ${unit === 'Ch' ? 'chapters' : 'episodes'}` : null,
						rich?.runtimeMin ? `${rich.runtimeMin} min` : null
					]
						.filter(Boolean)
						.join(' · ')}
				</Dialog.Description>
			</Dialog.Header>

			<div class="flex gap-4">
				{#if rich?.imageUrl ?? t.imageUrl}
					<img
						src={rich?.imageUrl ?? t.imageUrl}
						alt=""
						class="h-36 w-24 shrink-0 rounded-lg object-cover"
					/>
				{/if}
				<div class="min-w-0 flex-1 space-y-2">
					{#if rich?.genres?.length}
						<div class="flex flex-wrap gap-1.5">
							{#each rich.genres.slice(0, 6) as g (g)}
								<span class="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">{g}</span>
							{/each}
						</div>
					{/if}
					{#if detail.loading}
						<div class="h-16 animate-pulse rounded-lg bg-muted"></div>
					{:else if rich?.description}
						<p class="line-clamp-6 text-sm leading-relaxed whitespace-pre-line text-muted-foreground">
							{rich.description}
						</p>
					{:else}
						<p class="text-sm text-muted-foreground">No description available.</p>
					{/if}
				</div>
			</div>

			{#if eps}
				<div class="space-y-2">
					<div class="flex items-center justify-between">
						<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
							{unit === 'Ch' ? 'Chapters' : 'Episodes'} — tap to mark watched
						</p>
						<span class="text-xs tabular-nums text-muted-foreground">
							{t.watchedEpisodes.length}/{eps}
						</span>
					</div>
					<!-- Progress so far, at a glance. -->
					<div class="flex h-1.5 overflow-hidden rounded-full bg-muted">
						<div class="bg-primary" style="width:{(t.watchedEpisodes.length / eps) * 100}%"></div>
					</div>
					<div class="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto pt-1">
						{#each Array(eps) as _, idx (idx)}
							{@const n = idx + 1}
							<button
								type="button"
								disabled={progressBusy}
								aria-pressed={watched.has(n)}
								class={`min-w-9 rounded-md border px-2 py-1.5 text-xs tabular-nums transition-colors ${watched.has(n) ? 'border-primary/40 bg-primary/15 font-medium text-primary' : 'text-muted-foreground hover:bg-muted'}`}
								onclick={() => toggleEpisode(n)}
							>
								{n}
							</button>
						{/each}
					</div>
					<div class="flex justify-end gap-2 pt-1">
						{#if t.watchedEpisodes.length < eps}
							<Button
								variant="ghost"
								size="sm"
								disabled={progressBusy}
								onclick={() =>
									patchProgress({ watchedEpisodes: Array.from({ length: eps }, (_, k) => k + 1) })}
							>
								Mark all watched
							</Button>
						{:else}
							<Button
								variant="ghost"
								size="sm"
								disabled={progressBusy}
								onclick={() => patchProgress({ watchedEpisodes: [], completed: false })}
							>
								Reset progress
							</Button>
						{/if}
					</div>
				</div>
			{:else}
				<!-- No episode count (movies, games, books without data): one switch. -->
				<div class="flex items-center justify-between gap-4 rounded-lg border p-3">
					<div class="space-y-0.5">
						<Label for="media-completed" class="text-sm font-medium">
							{t.completedAt ? 'Completed' : 'Mark as completed'}
						</Label>
						<p class="text-xs text-muted-foreground">Finished items fold into Completed below.</p>
					</div>
					<Switch
						id="media-completed"
						checked={Boolean(t.completedAt)}
						disabled={progressBusy}
						onCheckedChange={(v) => patchProgress({ completed: v })}
					/>
				</div>
			{/if}

			<div class="flex items-center justify-between">
				{#if rich?.url ?? t.url}
					<Button
						variant="outline"
						size="sm"
						class="gap-1.5"
						href={rich?.url ?? t.url}
						target="_blank"
					>
						<ExternalLink class="size-3.5" /> Open on {t.provider}
					</Button>
				{:else}
					<span></span>
				{/if}
				<Button
					variant="ghost"
					size="sm"
					class="text-muted-foreground hover:text-destructive"
					onclick={() => {
						const gone = t;
						detail = null;
						void untrack(gone);
					}}
				>
					Stop tracking
				</Button>
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>
