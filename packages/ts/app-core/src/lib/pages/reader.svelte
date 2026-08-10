<script lang="ts" module>
	// The posts pane's scroll position, kept across navigations. SvelteKit's
	// history restore only covers window scroll, and on wide layouts the pane,
	// not the window, is the reader's scroller — without this, opening an
	// article's original link and coming back would snap the list to the top.
	// Module scope on purpose: it survives the component, not the app session.
	let savedPaneScroll = 0;
	// The identity that saved it (user id, or 'local' for on-device) — checked
	// before restoring, so one account's offset never leaks into another
	// account's first visit after an in-tab logout/login switch.
	let savedPaneScrollOwner: string | null = null;
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import { MediaQuery, SvelteSet } from 'svelte/reactivity';
	import { toast } from 'svelte-sonner';
	import {
		ADULT_AGE,
		relativeDayLabel,
		timeAgo as timeAgoOf,
		type FeedItem,
		type FeedRecommendation
	} from '@pendi/types';
	import { FolderForm, folderRequestOf, SubscribeForm, subscribeRequestOf } from './reader-form.js';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { dashboards } from '@pendi/widgets';
	import * as Form from '@pendi/ui/form';
	import * as Select from '@pendi/ui/select';
	import * as Sheet from '@pendi/ui/sheet';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import type { NativeSheetRow } from '$lib/native-nav.js';
	import * as Collapsible from '@pendi/ui/collapsible';
	import * as DropdownMenu from '@pendi/ui/dropdown-menu';
	import { Button } from '@pendi/ui/button';
	import ListRow from '@pendi/ui/list-row';
	import { Input } from '@pendi/ui/input';
	import { Switch } from '@pendi/ui/switch';
	import { Label } from '@pendi/ui/label';
	import {
		Plus,
		Rss,
		CheckCheck,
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
	import { errorMessage } from '$lib/error-message.js';
	import { auth, isLoggedInOrLocal } from '$lib/auth.svelte.js';
	import { loadProfile } from '$lib/profile.js';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { reader } from '$lib/reader-store.svelte.js';
	import { prefs } from '$lib/prefs.svelte.js';
	import { bionicText } from '$lib/bionic.js';
	import BackButton from '$lib/components/back-button.svelte';
	import FeedArticleSheet from '$lib/components/feed-article-sheet.svelte';

	let view = $state<'auth' | 'guest' | 'ready'>('auth');

	// On the wide sidebar layout (desktop/tablet dashboard + wide viewport) the
	// content area is full-bleed, so let the two-pane reader use it instead of
	// staying capped in a centered column. Mirrors the Today board's `boardWide`.
	// 48rem, not 768px: Tailwind's md: breakpoint is rem-based (it tracks the
	// browser's font size), and this query gates functional behavior — the
	// infinite-scroll observer root below — that must flip in lockstep with the
	// md: classes that make the pane scroll. A px query would open a window
	// under a raised default font size where the two disagree.
	const wideVp = new MediaQuery('(min-width: 48rem)');
	const boardWide = $derived(
		wideVp.current && (dashboards.active.type === 'desktop' || dashboards.active.type === 'tablet')
	);

	// Wide (md+, where the sidebar column shows) two-pane mode fits the viewport:
	// the page itself stops scrolling and each pane scrolls on its own, so the
	// feed sidebar stays put while the posts list moves. Only when the pane
	// layout actually renders — the guest/empty states keep normal page flow,
	// and narrow layouts keep the single-column page scroll unchanged.
	const paneFit = $derived(view === 'ready' && reader.subs.length > 0);

	// ── Articles state ─────────────────────────────────────────────────────────
	// Subscriptions/folders/read marks live in the local reader store; the API
	// only proxies the actual feed fetches. Items are session state.
	let itemsByFeed = $state<Record<string, FeedItem[]>>({});
	let refreshing = $state(false);
	// ── Infinite scroll (keyset pagination over publishedAt) ─────────────────────
	const PAGE_SIZE = 50;
	let loadingMore = $state(false);
	let hasMore = $state(true);
	let cursor: { publishedAt: string; guid: string } | undefined; // oldest item loaded
	let seen = new SvelteSet<string>(); // feedId\0guid — guards against any overlap
	// Feeds the server is currently failing to poll (carried on the feed record),
	// not "feeds with no loaded items" — paging means absence is normal now.
	const failedFeeds = $derived(reader.subs.filter((s) => s.lastError).map((s) => s.url));
	let recommendations = $state<FeedRecommendation[]>([]);
	let unreadOnly = $state(false);
	let scope = $state<
		{ kind: 'all' } | { kind: 'folder'; id: string } | { kind: 'feed'; url: string }
	>({ kind: 'all' });
	let openFolders = $state<Record<string, boolean>>({});
	let sidebarOpen = $state(false); // mobile sheet
	let reading = $state<FeedItem | null>(null);

	let addOpen = $state(false);
	let adding = $state(false);
	let folderDialog = $state<{ open: boolean; editingId: string | null }>({
		open: false,
		editingId: null
	});

	// ── The two web forms ──────────────────────────────────────────────────────
	// superform is the WEB-side harness and nothing more: it puts the refusal
	// under the field the person is typing in, instead of the browser's own
	// bubble that `required` / `type="url"` used to raise (which no other
	// authoring surface in Pendi shows). The RULES live in `subscribe` and
	// `saveFolder` below, because the iOS sheet submits its rows straight into
	// those with no DOM form in the path at all.
	//
	// Both surfaces validate through `reader-form.ts`, which is what makes the
	// SENTENCE shared as well as the rule: a web user typing "example" gets the
	// same written answer under the field that an iOS user gets in a toast,
	// rather than zod's "Invalid URL" on one side and Pendi's words on the other.
	const addForm = superForm(defaults({ url: '' }, zod4(SubscribeForm)), {
		SPA: true,
		resetForm: false,
		validators: zod4Client(SubscribeForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			await subscribe(f.data.url, f.data.folderId);
		}
	});
	const { form: addData, enhance: addEnhance } = addForm;

	const folderForm = superForm(defaults({ name: '' }, zod4(FolderForm)), {
		SPA: true,
		resetForm: false,
		validators: zod4Client(FolderForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			await saveFolder(f.data.name);
		}
	});
	const { form: folderData, enhance: folderEnhance, reset: folderReset } = folderForm;

	// ── Derived reader views ───────────────────────────────────────────────────

	const topLevelSubs = $derived(reader.subs.filter((s) => !s.folderId));
	const subsOfFolder = (folderId: string) => reader.subs.filter((s) => s.folderId === folderId);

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

	// Unread counts over the loaded items (cheap: they're already in memory) —
	// they light the scope chips so a glance says where the new posts are.
	const unreadByUrl = $derived.by(() => {
		const counts: Record<string, number> = {};
		for (const [url, items] of Object.entries(itemsByFeed)) {
			let n = 0;
			for (const i of items) if (!reader.isRead(i.feedId, i.guid)) n++;
			counts[url] = n;
		}
		return counts;
	});
	const unreadOf = (urls: string[]) => urls.reduce((n, u) => n + (unreadByUrl[u] ?? 0), 0);
	// The chip row earns its space only when there is a scope to switch to.
	const hasScopeChips = $derived(reader.folders.length > 0 || reader.subs.length > 1);

	// ── Fetching ───────────────────────────────────────────────────────────────

	/**
	 * Items live server-side; we page newest-first over `publishedAt`. `reset`
	 * starts a fresh stream (first open, refresh, new subscription); otherwise we
	 * append the next page. Pages merge into `itemsByFeed`, so every existing
	 * scope/day-group/unread-count derivation keeps working unchanged.
	 */
	async function loadItems(reset = false) {
		if (loadingMore) return;
		if (!reset && !hasMore) return;
		if (!reader.subs.length) {
			itemsByFeed = {};
			hasMore = false;
			return;
		}
		loadingMore = true;
		try {
			const before = reset ? undefined : cursor;
			let items: FeedItem[];
			try {
				items = await api.getFeedItems({ limit: PAGE_SIZE, before });
			} catch {
				// Transient fetch failure — don't treat it as the end of the
				// timeline; leave hasMore so the next scroll/observer hit retries.
				return;
			}
			if (reset) {
				itemsByFeed = {};
				seen = new SvelteSet();
				cursor = undefined;
				hasMore = true;
			}
			reader.seedRead(items);
			const urlByFeedId = new Map(reader.subs.map((s) => [s.feedId, s.url]));
			const next: Record<string, FeedItem[]> = { ...itemsByFeed };
			for (const item of items) {
				const key = `${item.feedId}\u0000${item.guid}`;
				if (seen.has(key)) continue;
				seen.add(key);
				const url = urlByFeedId.get(item.feedId);
				if (!url) continue;
				(next[url] ??= []).push(item);
			}
			itemsByFeed = next;
			// Advance the keyset cursor to the oldest item this page; stop when the
			// page is short or its tail item is undated (can't keyset past nulls).
			const last = items.at(-1);
			if (items.length < PAGE_SIZE || !last?.publishedAt) hasMore = false;
			else cursor = { publishedAt: last.publishedAt, guid: last.guid };
		} finally {
			loadingMore = false;
		}
	}

	// The posts pane element — the scroll container on md+ (viewport-fit panes),
	// handed to the sentinel observer as its root so the preload margin tracks
	// whichever container actually scrolls the list.
	let listPane = $state<HTMLElement | null>(null);

	// One-shot restore of the pane's position: wait for the first page of items
	// to render so the pane has the height to scroll back to, then hand control
	// to the user. Only for the identity that saved it — a stale offset from a
	// different account in the same SPA session is discarded, so a fresh login's
	// first visit starts at the top. The check runs here, not at init, because
	// auth.restore() hasn't settled yet when the component initializes; items
	// render only after it has (and the pane only renders signed-in or local,
	// so 'local' is on-device mode, never a hosted guest). On the narrow
	// layout the section doesn't scroll, so this is a no-op.
	const paneOwner = () => auth.user?.id ?? 'local';
	let paneRestorePending = true;
	$effect(() => {
		const el = listPane;
		if (!el || !paneRestorePending || !scopedItems.length) return;
		paneRestorePending = false;
		if (savedPaneScroll > 0 && savedPaneScrollOwner === paneOwner()) {
			el.scrollTop = savedPaneScroll;
		}
	});
	$effect(() => {
		const el = listPane;
		if (!el) return;
		const onScroll = () => {
			savedPaneScroll = el.scrollTop;
			savedPaneScrollOwner = paneOwner();
		};
		el.addEventListener('scroll', onScroll, { passive: true });
		return () => el.removeEventListener('scroll', onScroll);
	});

	/** Sentinel action: load the next page as the bottom of the list nears.
	 *  `rootEl` is the scroll container to observe against — the posts pane on
	 *  wide layouts, or null (the viewport) where the page itself scrolls. */
	function infiniteScroll(node: HTMLElement, rootEl: HTMLElement | null) {
		let io: IntersectionObserver | undefined;
		const observe = (root: HTMLElement | null) => {
			io?.disconnect();
			io = new IntersectionObserver(
				(entries) => {
					if (entries[0]?.isIntersecting) void loadItems();
				},
				{ root, rootMargin: '800px' }
			);
			io.observe(node);
		};
		observe(rootEl);
		return {
			update: observe,
			destroy: () => io?.disconnect()
		};
	}

	async function refreshAll() {
		if (!reader.subs.length || refreshing) return;
		refreshing = true;
		try {
			await api.refreshFeeds(); // server polls this account's feeds
		} catch {
			/* a failed poll still leaves the stored items below */
		}
		await loadItems(true);
		await reader.load(true); // pick up refreshed titles/art
		refreshing = false;
	}

	async function loadRecommendations() {
		recommendations = await api.getFeedRecommendations().catch(() => []);
	}

	// ── Subscriptions / folders ────────────────────────────────────────────────

	/**
	 * The one place a subscription is checked.
	 *
	 * It has to be HERE rather than on the web `<form>` below, because the iOS
	 * native sheet submits its rows through `onAddSubmit` with no DOM form
	 * anywhere in the path — validation living in the markup would be validation
	 * iOS never runs. The superform below is the web-side harness on top of this,
	 * so a person typing gets the message under the field; this is what every
	 * caller shares, the recommendation rows included.
	 *
	 * The wording comes from the same place the form's does, so the two surfaces
	 * cannot answer one mistake two different ways.
	 */
	async function subscribe(url: string, folderId?: string) {
		const checked = subscribeRequestOf({ url, folderId });
		if (!checked.ok) {
			toast.error(checked.issues[0]?.message ?? "Couldn't subscribe to that feed.");
			return;
		}
		if (reader.isSubscribed(checked.request.url)) {
			toast.info('Already subscribed to that feed.');
			return;
		}
		adding = true;
		try {
			const sub = await reader.subscribe(checked.request.url, checked.request.folderId);
			await loadItems(true);
			toast.success(`Subscribed to ${sub.title}.`);
			$addData.url = '';
			addOpen = false;
		} catch (err) {
			// `errorMessage` is what digs the server's own sentence out of a
			// `PendiApiError` — "…doesn't look like a working RSS/Atom feed" — and
			// refuses the machine text that used to arrive here through a
			// hand-rolled prefix-stripping regex.
			toast.error(errorMessage(err, "Couldn't subscribe to that feed."));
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

	/** Open the folder sheet for a new folder, or for renaming an existing one.
	 *  The name is seeded into the form, which is what both the web input and the
	 *  native rows read. */
	function openFolderDialog(folder?: { id: string; name: string }) {
		folderReset({ data: { name: folder?.name ?? '' } });
		folderDialog = { open: true, editingId: folder?.id ?? null };
	}

	/** The one place a folder name is checked — shared with the native rows for
	 *  the same reason {@link subscribe} is. A create and a rename send the same
	 *  single field, so they share the shape too. */
	async function saveFolder(name: string) {
		const checked = folderRequestOf({ name });
		if (!checked.ok) {
			toast.error(checked.issues[0]?.message ?? "Couldn't save that folder name.");
			return;
		}
		if (folderDialog.editingId) {
			reader.renameFolder(folderDialog.editingId, checked.request.name);
		} else {
			try {
				const folder = await reader.addFolder(checked.request.name);
				openFolders[folder.id] = true;
			} catch (e) {
				toast.error(errorMessage(e, "Couldn't create that folder."));
				return;
			}
		}
		folderDialog = { open: false, editingId: null };
	}

	function removeFolder(id: string) {
		if (scope.kind === 'folder' && scope.id === id) scope = { kind: 'all' };
		reader.removeFolder(id);
	}

	// ── Native form rows (iOS) — fields live natively until submit ───────────
	// These submit STRAIGHT into the shared functions above, with no `<form>` and
	// no superform in the path. That is exactly why the schemas are applied there
	// and not here: an empty or malformed value used to `return` at this boundary
	// and leave the sheet sitting open with nothing said.
	const addRows = $derived.by<NativeSheetRow[]>(() => {
		const rows: NativeSheetRow[] = [
			{ id: 'header', header: true, label: 'Add a feed', detail: 'Paste any RSS/Atom URL.' },
			{
				id: 'url',
				kind: 'textfield',
				label: 'Feed URL',
				placeholder: 'https://example.com/feed.xml',
				value: $addData.url
			}
		];
		if (reader.folders.length)
			rows.push({
				id: 'folder',
				kind: 'select',
				label: 'Folder',
				value: $addData.folderId ?? '',
				options: [
					{ value: '', label: 'No folder' },
					...reader.folders.map((f) => ({ value: f.id, label: f.name }))
				]
			});
		rows.push({ id: 'submit', kind: 'submit', label: 'Subscribe' });
		return rows;
	});
	function onAddSubmit(_id: string, values: Record<string, string>) {
		void subscribe(values.url ?? '', values.folder || undefined);
	}

	const folderRows = $derived.by<NativeSheetRow[]>(() => [
		{
			id: 'header',
			header: true,
			label: folderDialog.editingId ? 'Rename folder' : 'New folder',
			detail: 'Group feeds the way you think about them.'
		},
		{
			id: 'name',
			kind: 'textfield',
			label: 'Folder name',
			placeholder: 'Tech, Fiction, News…',
			value: $folderData.name
		},
		{ id: 'submit', kind: 'submit', label: folderDialog.editingId ? 'Rename' : 'Create' }
	]);
	function onFolderSubmit(_id: string, values: Record<string, string>) {
		void saveFolder(values.name ?? '');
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

	// ── Helpers ────────────────────────────────────────────────────────────────

	const stripHtml = (html: string): string => {
		const div = document.createElement('div');
		div.innerHTML = html;
		return (div.textContent ?? '').trim();
	};
	const timeAgo = (iso?: string): string => timeAgoOf(iso, Date.now());
	const dayLabel = (iso?: string): string => (iso ? relativeDayLabel(iso) : 'Earlier');
	const hideBrokenImg = (e: Event) =>
		((e.currentTarget as HTMLImageElement).style.display = 'none');

	onMount(async () => {
		// The show tracker moved to the Goals tab — honor old deep links.
		if (page.url.searchParams.get('tab') === 'watchlist') {
			void goto(resolve('/life?tab=you'), { replaceState: true });
			return;
		}
		await auth.restore();
		// Exempt on-device (no session, but the reader runs fully locally) — the
		// same treatment today.svelte gives; hosted signed-out still sees "guest".
		if (!isLoggedInOrLocal()) {
			view = 'guest';
			return;
		}
		// The Reader surfaces unfiltered external content — 18+ only. Under-18
		// accounts are redirected (the API also 403s these requests).
		const profile = await loadProfile().catch(() => null);
		if (profile && profile.age < ADULT_AGE) {
			void goto(resolve('/'), { replaceState: true });
			return;
		}
		view = 'ready';
		await reader.load().catch(() => {});
		await Promise.all([
			loadItems(true),
			reader.subs.length ? Promise.resolve() : loadRecommendations()
		]);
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

{#snippet sidebar(inPane: boolean)}
	<nav class="flex h-full flex-col">
		<!-- Add actions live up top, next to the rest of the page's controls —
		     outside the scroller, so managing feeds never needs a scroll. -->
		<div class="mb-2 flex shrink-0 gap-1 border-b pb-2">
			<Button variant="ghost" size="sm" class="flex-1 gap-1.5" onclick={() => (addOpen = true)}>
				<Plus class="size-3.5" /> Feed
			</Button>
			<Button variant="ghost" size="sm" class="flex-1 gap-1.5" onclick={() => openFolderDialog()}>
				<FolderPlus class="size-3.5" /> Folder
			</Button>
		</div>
		<!-- Both homes cap this list (the desktop pane by the pane row, the mobile
		     drawer by the Sheet), so it dissolves at the edges per the scrolling
		     rules — mask on the inner scroller; the wrappers own the background.
		     The top/bottom padding clears the fade zone so the resting first row
		     (the selected "All items" pill) and the last row stay fully opaque;
		     the pane's tail padding also clears the floating nav pill. -->
		<div
			class={`scroll-fade-y flex-1 space-y-0.5 overflow-y-auto pt-3 [--scroll-fade:0.75rem] ${inPane ? 'pb-[max(2rem,calc(var(--sysnav-inset-bottom,env(safe-area-inset-bottom))+1rem))]' : 'pb-3'}`}
		>
			<button
				type="button"
				class={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted ${scope.kind === 'all' ? 'bg-primary/10 text-primary' : ''}`}
				onclick={() => selectScope({ kind: 'all' })}
			>
				<Inbox class="size-4 shrink-0" />
				<span class="flex-1 text-sm font-medium">All items</span>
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
							<DropdownMenu.Root>
								<DropdownMenu.Trigger
									class="shrink-0 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 hover:text-foreground"
									aria-label="Folder options for {folder.name}"
								>
									<MoreHorizontal class="size-3.5" />
								</DropdownMenu.Trigger>
								<DropdownMenu.Content align="start" class="w-44">
									<DropdownMenu.Item onclick={() => openFolderDialog(folder)}>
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
						<div
							class="absolute -bottom-px right-0 left-0 z-10 h-0.5 rounded-full bg-primary"
						></div>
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

<!-- Two-pane mode (md+) caps the page at the viewport (dvh) and turns off page
     scroll: the chrome above stays, the pane row below fills what's left, and
     each pane scrolls independently. The bottom clearance that normally pads
     the page end moves INSIDE the scrolling panes (md:pb-0 here), so the last
     card still clears the floating nav pill where it exists. The height
     subtracts the top safe-area inset because the native shell's body already
     pads it (the Life chat pane's precedent), plus --app-chrome-top: the shells
     render their chrome (the verify banner) in flow above us, so without that
     term the pane row is exactly banner-height too tall and the page scrolls
     again. The var is 0 (or unset, hence the fallback) whenever no chrome shows,
     which is the old height to the pixel. A min height keeps very short windows
     on document scroll instead of crushing the panes to zero.
     Narrow layouts keep the single-column page scroll exactly as before. -->
<main
	class={`${boardWide ? 'max-w-none px-6' : 'mx-auto max-w-5xl px-5'} py-10 pb-[max(7rem,calc(var(--sysnav-inset-bottom,env(safe-area-inset-bottom))+2rem))] ${paneFit ? 'md:flex md:min-h-96 md:flex-col md:overflow-hidden md:pb-0 md:h-[calc(100dvh-var(--app-chrome-top,0px)-env(safe-area-inset-top))]' : ''}`}
>
	{#if view === 'guest'}
		<div class="flex min-h-[60vh] flex-col items-center justify-center text-center">
			<Rss class="size-8 text-muted-foreground" />
			<h1 class="mt-3 font-display text-2xl font-semibold tracking-tight">Your reader</h1>
			<p class="mt-2 max-w-sm text-sm text-muted-foreground">
				News from the things you care about, inside Pendi — your shows and games live in Goals.
			</p>
			<Button class="mt-6" href="/login">Log in</Button>
		</div>
	{:else if view === 'ready'}
		<!-- Header keeps a readable 2xl measure; it centers like every other page
		     in the narrow layout, but left-aligns with the two-pane area below when
		     the wide sidebar layout gives us the full width. -->
		<header class={boardWide ? 'mb-6 max-w-2xl md:shrink-0' : 'mx-auto mb-6 max-w-2xl md:shrink-0'}>
			<!-- Reached from the account menu, so give it a way back out. -->
			<BackButton fallback="/" text="Back" class="mb-2 -ml-2" />
			<div class="space-y-1">
				<h1 class="font-display text-3xl font-semibold tracking-tight">Reader</h1>
				<!-- In viewport-fit pane mode every line of chrome costs list height,
				     so the tagline yields there; it still greets the narrow layout
				     and the guest/empty states. -->
				<p class={`text-sm text-muted-foreground ${paneFit ? 'md:hidden' : ''}`}>
					The things you follow, without opening five other apps. Your feeds follow your account.
				</p>
			</div>
		</header>

		<div class={`pt-1 ${paneFit ? 'md:flex md:min-h-0 md:flex-1 md:flex-col' : ''}`}>
			{#if reader.subs.length}
				<div class="flex gap-6 md:min-h-0 md:flex-1">
					<!-- Folders + feeds sidebar (NNW-style); Sheet on mobile. On md+ it
					     is height-capped by the pane row and scrolls on its own, so it
					     stays put while the posts pane moves. -->
					<aside class="hidden w-60 shrink-0 md:block md:min-h-0">
						{@render sidebar(true)}
					</aside>

					<!-- On md+ this section IS the scroll container for the posts list
					     (the sticky scope header and day labels pin against it); its
					     tail padding keeps the last card clear of the nav pill. -->
					<section
						bind:this={listPane}
						class="min-w-0 flex-1 space-y-3 md:min-h-0 md:overflow-y-auto md:pb-[max(7rem,calc(var(--sysnav-inset-bottom,env(safe-area-inset-bottom))+2rem))]"
					>
						<!-- The scope title + controls stay pinned at the top; each day label
						     (Today / Yesterday / …) pins just beneath them so the current day
						     stays visible while its items scroll under it. Sticky is relative
						     to the nearest scroll container: the page on narrow layouts (the
						     -mx-5/px-5 dance bleeds the bg over the page padding, and top
						     padding clears the device notch on native), the posts pane on md+
						     (flush with the pane, no notch to clear mid-page, and a negative
						     margin would put a horizontal scrollbar on the pane). -->
						<div class="sticky top-0 z-30 -mx-5 md:mx-0">
							<div
								class="flex items-center justify-between gap-2 bg-background px-5 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 md:px-0 md:pt-2"
							>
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
							{#if hasScopeChips}
								<!-- Scope chips (phones, where the sidebar lives behind a drawer):
								     one swipe-and-tap switches All / a folder / a feed without
								     opening the sheet. Same scope state the drawer sets; the
								     drawer stays for managing feeds. A dot marks unread. -->
								{#snippet scopeChip(
									chipLabel: string,
									active: boolean,
									unread: number,
									pick: () => void,
									isFolder?: boolean
								)}
									<button
										type="button"
										class="flex min-h-11 shrink-0 items-center"
										aria-pressed={active}
										onclick={pick}
									>
										<span
											class={`flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium whitespace-nowrap transition-colors ${active ? 'border-primary/40 bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted'}`}
										>
											{#if isFolder}<Folder class="size-3 shrink-0" />{/if}
											<span class="max-w-40 truncate">{chipLabel}</span>
											{#if unread}
												<span class="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true"
												></span>
											{/if}
										</span>
									</button>
								{/snippet}
								<!-- Opaque wrapper carries the sticky background; the inner scroller
								     carries the mask (a mask on the bg-owning element would let the
								     content behind the sticky header bleed through the faded edges). -->
								<div class="bg-background md:hidden">
									<div
										class="scroll-fade-x flex gap-1 overflow-x-auto px-5 pb-1 [--scroll-fade:1rem] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
										role="group"
										aria-label="Reader scope"
									>
										{@render scopeChip(
											'All items',
											scope.kind === 'all',
											unreadOf(reader.subs.map((s) => s.url)),
											() => selectScope({ kind: 'all' })
										)}
										{#each reader.folders as folder (folder.id)}
											{@render scopeChip(
												folder.name,
												scope.kind === 'folder' && scope.id === folder.id,
												unreadOf(subsOfFolder(folder.id).map((s) => s.url)),
												() => selectScope({ kind: 'folder', id: folder.id }),
												true
											)}
										{/each}
										{#each reader.subs as sub (sub.url)}
											{@render scopeChip(
												sub.title,
												scope.kind === 'feed' && scope.url === sub.url,
												unreadByUrl[sub.url] ?? 0,
												() => selectScope({ kind: 'feed', url: sub.url })
											)}
										{/each}
									</div>
								</div>
							{/if}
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
								{#each Array(5), i (i)}
									<div class="h-20 animate-pulse rounded-xl bg-muted"></div>
								{/each}
							</div>
						{:else if dayGroups.length}
							{#each dayGroups as group (group.label)}
								<div class="space-y-2">
									<!-- The chip row (mobile-only, 3rem) sits inside the sticky
									     header, so day labels pin lower there. On md+ the labels
									     pin inside the posts pane, whose scope header is a flat
									     3rem (pt-2 + 2rem row + pb-2, no notch inset), so the
									     offset is a plain top-12 — and the -mx-1 bleed goes
									     (it would widen the pane's scroll area). -->
									<p
										class={`sticky z-20 -mx-1 bg-background/95 px-1 py-1 text-xs font-medium tracking-wide text-muted-foreground uppercase backdrop-blur md:mx-0 md:px-0 ${hasScopeChips ? 'top-[max(6rem,calc(env(safe-area-inset-top)+5.5rem))] md:top-12' : 'top-[max(3rem,calc(env(safe-area-inset-top)+2.5rem))] md:top-12'}`}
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

						<!-- Infinite scroll: the sentinel sits below the fold (rootMargin) and
						     pulls the next page in before it's reached. Rendered whenever more
						     pages remain — including under a sparse scope, so it keeps paging
						     the global timeline until the scope fills or the stream runs dry.
						     On md+ the pane (not the viewport) is the scroll container, so it
						     becomes the observer root; otherwise the pane's clip rect would
						     swallow the 800px preload margin. -->
						{#if hasMore}
							<div use:infiniteScroll={wideVp.current ? listPane : null} aria-hidden="true"></div>
							{#if loadingMore && scopedItems.length}
								<div class="flex justify-center py-4">
									<RefreshCw class="size-4 animate-spin text-muted-foreground" />
								</div>
							{/if}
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
							Based on your goals and hobbies, you might like these. Pick a few and their new posts
							gather here, on every device you use.
						</p>
					</div>
					<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
						{#each recommendations as r (r.id)}
							<ListRow
								onclick={() => subscribe(r.url)}
								title={r.title}
								subtitle={r.blurb}
								class="group gap-2.5 p-2.5 hover:border-primary/40 hover:bg-muted/40"
							>
								{#snippet leading()}
									<span class="flex size-9 items-center justify-center rounded-lg bg-muted">
										<Rss class="size-4" />
									</span>
								{/snippet}
								{#snippet trailing()}
									<Plus class="size-4 text-muted-foreground group-hover:text-primary" />
								{/snippet}
							</ListRow>
						{/each}
					</div>
					<Button variant="outline" size="sm" class="gap-1.5" onclick={() => (addOpen = true)}>
						<Plus class="size-3.5" /> Add a feed by URL
					</Button>
				</div>
			{/if}
		</div>
	{/if}
</main>

<!-- Mobile sidebar -->
<Sheet.Root bind:open={sidebarOpen}>
	<Sheet.Content
		side="left"
		showCloseButton={false}
		class="flex w-72 flex-col overflow-y-auto py-4 pr-4 pt-[max(2.5rem,calc(env(safe-area-inset-top)+1rem))] pb-[max(1rem,var(--safe-area-inset-bottom,env(safe-area-inset-bottom)))] pl-[max(1rem,env(safe-area-inset-left))]"
	>
		{@render sidebar(false)}
	</Sheet.Content>
</Sheet.Root>

<!-- Add-feed sheet (native rows on iOS, bottom sheet on mobile web, dialog on desktop) -->
<ResponsiveModal
	bind:open={addOpen}
	id="add-feed"
	rows={addRows}
	onSubmit={onAddSubmit}
	headed
	title="Add a feed"
	description="Paste any RSS/Atom URL — news sites, blogs, a RoyalRoad fiction, a Webtoon title, a Steam game's news feed."
	class="sm:max-w-md"
>
	<form method="POST" use:addEnhance class="space-y-3 px-2 pt-3">
		<Form.Field form={addForm} name="url">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label class="sr-only">Feed URL</Form.Label>
					<Input {...props} bind:value={$addData.url} placeholder="https://example.com/feed.xml" />
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>
		{#if reader.folders.length}
			<Select.Root
				type="single"
				bind:value={() => $addData.folderId ?? '', (v) => ($addData.folderId = v || undefined)}
			>
				<Select.Trigger class="w-full min-w-0">
					<span class="truncate"
						>{reader.folders.find((f) => f.id === $addData.folderId)?.name ?? 'No folder'}</span
					>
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
						onclick={() => subscribe(r.url, $addData.folderId)}
					>
						<Rss class="size-3.5 shrink-0 text-muted-foreground" />
						<span class="truncate">{r.title}</span>
					</button>
				{/each}
			</div>
		{/if}
		<div class="flex justify-end gap-2">
			<Button type="button" variant="ghost" onclick={() => (addOpen = false)}>Cancel</Button>
			<Form.Button disabled={adding}>{adding ? 'Checking…' : 'Subscribe'}</Form.Button>
		</div>
	</form>
</ResponsiveModal>

<!-- New/rename folder sheet -->
<ResponsiveModal
	open={folderDialog.open}
	onOpenChange={(v) => (folderDialog = { ...folderDialog, open: v })}
	id="folder"
	rows={folderRows}
	onSubmit={onFolderSubmit}
	headed
	title={folderDialog.editingId ? 'Rename folder' : 'New folder'}
	description="Group feeds the way you think about them."
	class="sm:max-w-sm"
>
	<form method="POST" use:folderEnhance class="space-y-3 px-2 pt-3">
		<Form.Field form={folderForm} name="name">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label class="sr-only">Folder name</Form.Label>
					<Input {...props} bind:value={$folderData.name} placeholder="Tech, Fiction, News…" />
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>
		<div class="flex justify-end gap-2">
			<Button
				type="button"
				variant="ghost"
				onclick={() => (folderDialog = { open: false, editingId: null })}
			>
				Cancel
			</Button>
			<Form.Button>{folderDialog.editingId ? 'Rename' : 'Create'}</Form.Button>
		</div>
	</form>
</ResponsiveModal>

<!-- Article view — the shared FeedArticleSheet, the same one the "This day" digest
     and the journal open. This page used to carry its own copy, which drifted: the
     copy never grew the hero-image branch, so feeds that ship their picture only as
     media:thumbnail/og:image (not inside the body HTML) read here without it. One
     component now, so the two surfaces can't disagree again. -->
<FeedArticleSheet bind:item={reading} />
