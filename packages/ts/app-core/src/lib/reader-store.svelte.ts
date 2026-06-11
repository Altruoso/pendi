// Client-local reader state — subscriptions, folders, and read marks live on
// the DEVICE, not the server (browser localStorage here; the native app will
// keep the same shape in its embedded SurrealDB). The API is just a stateless
// fetch/sanitize proxy (`GET /feeds/fetch?url=`).

export type ReaderFolder = { id: string; name: string };

export type ReaderSub = {
	url: string;
	title: string;
	siteUrl?: string;
	imageUrl?: string;
	folderId?: string;
	addedAt: string;
};

type ReaderState = {
	folders: ReaderFolder[];
	subs: ReaderSub[];
	/** feed url → item guid → read-at iso (capped per feed). */
	read: Record<string, Record<string, string>>;
};

const KEY = 'pendi_reader_v1';
const READ_CAP = 400; // per feed — old marks age out with the items themselves

function load(): ReaderState {
	if (typeof localStorage === 'undefined') return { folders: [], subs: [], read: {} };
	try {
		const raw = localStorage.getItem(KEY);
		if (!raw) return { folders: [], subs: [], read: {} };
		const p = JSON.parse(raw) as Partial<ReaderState>;
		return {
			folders: Array.isArray(p.folders) ? p.folders : [],
			subs: Array.isArray(p.subs) ? p.subs : [],
			read: p.read && typeof p.read === 'object' ? p.read : {}
		};
	} catch {
		return { folders: [], subs: [], read: {} };
	}
}

class ReaderStore {
	folders = $state<ReaderFolder[]>([]);
	subs = $state<ReaderSub[]>([]);
	read = $state<Record<string, Record<string, string>>>({});

	constructor() {
		const s = load();
		this.folders = s.folders;
		this.subs = s.subs;
		this.read = s.read;
	}

	private persist(): void {
		if (typeof localStorage === 'undefined') return;
		try {
			localStorage.setItem(
				KEY,
				JSON.stringify({ folders: this.folders, subs: this.subs, read: this.read })
			);
		} catch {
			/* storage full / private mode — reader still works for the session */
		}
	}

	// ── Subscriptions ──────────────────────────────────────────────────────────

	isSubscribed(url: string): boolean {
		return this.subs.some((s) => s.url === url);
	}

	subscribe(sub: Omit<ReaderSub, 'addedAt'>): void {
		if (this.isSubscribed(sub.url)) return;
		this.subs = [...this.subs, { ...sub, addedAt: new Date().toISOString() }];
		this.persist();
	}

	unsubscribe(url: string): void {
		this.subs = this.subs.filter((s) => s.url !== url);
		const { [url]: _gone, ...rest } = this.read;
		this.read = rest;
		this.persist();
	}

	/** Refresh title/site/image from the latest fetch (feeds rename themselves). */
	updateSubMeta(url: string, meta: { title?: string; siteUrl?: string; imageUrl?: string }): void {
		let changed = false;
		this.subs = this.subs.map((s) => {
			if (s.url !== url) return s;
			const next = {
				...s,
				title: meta.title ?? s.title,
				siteUrl: meta.siteUrl ?? s.siteUrl,
				imageUrl: meta.imageUrl ?? s.imageUrl
			};
			changed ||= next.title !== s.title || next.siteUrl !== s.siteUrl || next.imageUrl !== s.imageUrl;
			return next;
		});
		if (changed) this.persist();
	}

	moveToFolder(url: string, folderId: string | undefined): void {
		this.subs = this.subs.map((s) => (s.url === url ? { ...s, folderId } : s));
		this.persist();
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
		this.persist();
	}

	reorderFolders(ids: string[]): void {
		const byId = new Map(this.folders.map((f) => [f.id, f]));
		this.folders = ids.flatMap((id) => {
			const f = byId.get(id);
			return f ? [f] : [];
		});
		this.persist();
	}

	// ── Folders ────────────────────────────────────────────────────────────────

	addFolder(name: string): ReaderFolder {
		const folder = { id: crypto.randomUUID(), name: name.trim() };
		this.folders = [...this.folders, folder];
		this.persist();
		return folder;
	}

	renameFolder(id: string, name: string): void {
		this.folders = this.folders.map((f) => (f.id === id ? { ...f, name: name.trim() } : f));
		this.persist();
	}

	/** Feeds inside go back to the top level; read marks are untouched. */
	removeFolder(id: string): void {
		this.folders = this.folders.filter((f) => f.id !== id);
		this.subs = this.subs.map((s) => (s.folderId === id ? { ...s, folderId: undefined } : s));
		this.persist();
	}

	// ── Read marks ─────────────────────────────────────────────────────────────

	isRead(feedUrl: string, guid: string): boolean {
		return Boolean(this.read[feedUrl]?.[guid]);
	}

	markRead(feedUrl: string, guids: string[]): void {
		if (!guids.length) return;
		const now = new Date().toISOString();
		const forFeed = { ...(this.read[feedUrl] ?? {}) };
		for (const g of guids) forFeed[g] = now;
		// Cap: drop the oldest marks once we're well past anything a feed still serves.
		const entries = Object.entries(forFeed);
		const capped =
			entries.length > READ_CAP
				? Object.fromEntries(entries.sort((a, b) => b[1].localeCompare(a[1])).slice(0, READ_CAP))
				: forFeed;
		this.read = { ...this.read, [feedUrl]: capped };
		this.persist();
	}
}

export const reader = new ReaderStore();
