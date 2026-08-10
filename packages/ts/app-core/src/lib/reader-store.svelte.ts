// Server-backed reader state — subscriptions, folders, and read marks live on
// the ACCOUNT (the api), so the reader follows the user across devices. The
// store keeps an optimistic in-memory mirror with the same interface the
// reader page has always used; every mutation syncs to the server.
import { SvelteSet } from 'svelte/reactivity';
import { toast } from 'svelte-sonner';
import type { FeedItem, FeedSubscription } from '@pendi/types';
import { api } from './api.js';

export type ReaderFolder = { id: string; name: string };

export type ReaderSub = {
	/** Server feed id — what the api speaks. */
	feedId: string;
	url: string;
	title: string;
	siteUrl?: string;
	imageUrl?: string;
	folderId?: string;
	addedAt: string;
	/** Last poll error, if the feed is currently failing to refresh. */
	lastError?: string;
};

function toSub(s: FeedSubscription): ReaderSub {
	return {
		feedId: s.feed.id,
		url: s.feed.url,
		title: s.feed.title,
		siteUrl: s.feed.siteUrl,
		imageUrl: s.feed.imageUrl,
		folderId: s.folderId,
		addedAt: s.addedAt,
		lastError: s.feed.lastError
	};
}

/** Background sync that surfaces failures without blocking the optimistic UI. */
function sync(p: Promise<unknown>): void {
	void p.catch(() => toast.error("Couldn't sync that reader change."));
}

class ReaderStore {
	folders = $state<ReaderFolder[]>([]);
	subs = $state<ReaderSub[]>([]);
	loaded = $state(false);
	/** Read marks mirror — guids are global (per the server's ingest dedupe). */
	#read = $state<Set<string>>(new Set());

	/** Pull the account's reader organization. Call once per page open. */
	async load(force = false): Promise<void> {
		if (this.loaded && !force) return;
		const state = await api.getReaderState();
		this.folders = state.folders.map((f) => ({ id: f.id, name: f.name }));
		this.subs = state.subs.map(toSub);
		this.loaded = true;
	}

	// ── Subscriptions ──────────────────────────────────────────────────────────

	isSubscribed(url: string): boolean {
		return this.subs.some((s) => s.url === url);
	}

	private byUrl(url: string): ReaderSub | undefined {
		return this.subs.find((s) => s.url === url);
	}

	/** Server-validating subscribe: registers the feed and ingests its items. */
	async subscribe(url: string, folderId?: string): Promise<ReaderSub> {
		const created = toSub(await api.subscribeFeed({ url, folderId }));
		if (!this.isSubscribed(created.url)) this.subs = [...this.subs, created];
		return created;
	}

	unsubscribe(url: string): void {
		const sub = this.byUrl(url);
		this.subs = this.subs.filter((s) => s.url !== url);
		if (sub) sync(api.unsubscribeFeed(sub.feedId));
	}

	moveToFolder(url: string, folderId: string | undefined): void {
		const sub = this.byUrl(url);
		this.subs = this.subs.map((s) => (s.url === url ? { ...s, folderId } : s));
		if (sub) sync(api.updateSubscription(sub.feedId, { folderId: folderId ?? null }));
	}

	/**
	 * Drag-and-drop: set `urls` as the complete, ordered membership of a group
	 * (a folder, or the top level when undefined). Rendering only depends on
	 * relative order within a group, so the group is re-appended to the flat
	 * array — other groups keep their internal order.
	 */
	reorderSubs(urls: string[], folderId: string | undefined): void {
		const byUrl = new Map(this.subs.map((s) => [s.url, s]));
		const moved = urls.flatMap((u) => {
			const s = byUrl.get(u);
			return s ? [{ ...s, folderId }] : [];
		});
		const movedSet = new Set(urls);
		this.subs = [...this.subs.filter((s) => !movedSet.has(s.url)), ...moved];
		sync(
			api.reorderSubscriptions(
				folderId ?? null,
				moved.map((s) => s.feedId)
			)
		);
	}

	reorderFolders(ids: string[]): void {
		const byId = new Map(this.folders.map((f) => [f.id, f]));
		this.folders = ids.flatMap((id) => {
			const f = byId.get(id);
			return f ? [f] : [];
		});
		sync(api.reorderFolders(ids));
	}

	// ── Folders ────────────────────────────────────────────────────────────────

	async addFolder(name: string): Promise<ReaderFolder> {
		const created = await api.createFolder({ name: name.trim() });
		const folder = { id: created.id, name: created.name };
		this.folders = [...this.folders, folder];
		return folder;
	}

	renameFolder(id: string, name: string): void {
		this.folders = this.folders.map((f) => (f.id === id ? { ...f, name: name.trim() } : f));
		sync(api.renameFolder(id, { name: name.trim() }));
	}

	/** Feeds inside go back to the top level; read marks are untouched. */
	removeFolder(id: string): void {
		this.folders = this.folders.filter((f) => f.id !== id);
		this.subs = this.subs.map((s) => (s.folderId === id ? { ...s, folderId: undefined } : s));
		sync(api.deleteFolder(id));
	}

	// ── Read marks ─────────────────────────────────────────────────────────────

	/** Seed the mirror from server-flagged items (read flags ride GET /items). */
	seedRead(items: Pick<FeedItem, 'guid' | 'read'>[]): void {
		const next = new SvelteSet(this.#read);
		for (const i of items) if (i.read) next.add(i.guid);
		this.#read = next;
	}

	isRead(_feedUrl: string, guid: string): boolean {
		return this.#read.has(guid);
	}

	markRead(_feedUrl: string, guids: string[]): void {
		if (!guids.length) return;
		const next = new SvelteSet(this.#read);
		const fresh = guids.filter((g) => !next.has(g));
		if (!fresh.length) return;
		for (const g of fresh) next.add(g);
		this.#read = next;
		sync(api.markFeedItemsRead(fresh));
	}
}

export const reader = new ReaderStore();
