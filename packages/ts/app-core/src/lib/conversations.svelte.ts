import { SvelteMap } from 'svelte/reactivity';
import type { ConversationSummary, Message } from '@pendi/types';
import { api } from './api.js';
import { connectLive, disconnectLive, onLive } from './live.js';

const PAGE = 30;
const TMP = 'tmp-';

/**
 * The unified chat state: the conversation list (summaries) plus the currently
 * open thread's messages. Mirrors syren's per-channel message store — a cache
 * cleared on switch, optimistic send with id/clientMsgId dedup, and live append
 * — but over Pendi's aggregate SSE channel (`live.ts`) and warm, simpler model
 * (no reactions/replies/edits in v1).
 *
 * Server-only: on standalone/on-device `connectLive()` is a no-op and
 * `getConversations()` returns [] — the list page synthesizes the pinned AI row
 * itself, and human threads are unreachable.
 */
class Conversations {
	/** The conversation list — AI pinned first, then DMs + circles by activity. */
	summaries = $state<ConversationSummary[]>([]);
	loaded = $state(false);

	/** The open thread (a `dm:`/`circle:` id), its messages, and pagination. */
	activeId = $state<string | null>(null);
	thread = $state<Message[]>([]);
	threadHasMore = $state(false);
	threadLoading = $state(false);

	#cache = new Map<string, Message[]>();
	#started = false;
	#unsubs: (() => void)[] = [];
	#refreshTimer: ReturnType<typeof setTimeout> | null = null;

	/** Wire live updates (idempotent). No-op transport on standalone. */
	start(): void {
		if (this.#started) return;
		this.#started = true;
		connectLive();
		this.#unsubs.push(
			onLive('message.created', (ev) => this.#onMessage(ev.conversationId)),
			// SSE has no replay: on every (re)connect, resync the list + open thread
			// so messages sent while disconnected aren't lost to pure live-append.
			onLive('ready', () => this.#onReady()),
			onLive('friends.changed', () => this.#scheduleRefresh()),
			onLive('circle.changed', () => this.#scheduleRefresh()),
			onLive('circle.removed', () => this.#scheduleRefresh())
		);
	}

	stop(): void {
		for (const u of this.#unsubs) u();
		this.#unsubs = [];
		this.#started = false;
		if (this.#refreshTimer) clearTimeout(this.#refreshTimer);
		this.#refreshTimer = null;
		disconnectLive();
	}

	// ── Conversation list ──────────────────────────────────────────────────────

	async refreshSummaries(): Promise<void> {
		try {
			this.summaries = await api.getConversations();
			this.loaded = true;
		} catch {
			// Standalone / no server — the page renders the AI row on its own.
		}
	}

	#scheduleRefresh(): void {
		if (this.#refreshTimer) clearTimeout(this.#refreshTimer);
		this.#refreshTimer = setTimeout(() => {
			this.#refreshTimer = null;
			void this.refreshSummaries();
		}, 150);
	}

	#onMessage(conversationId: string): void {
		// Coarse, like the rest of the realtime model: refetch the list (unread,
		// preview, ordering, brand-new conversations all come back correct).
		this.#scheduleRefresh();
		// If the affected thread is open, pull its authoritative tail.
		if (conversationId === this.activeId) void this.#refreshTail(conversationId);
	}

	#onReady(): void {
		void this.refreshSummaries();
		if (this.activeId) void this.#refreshTail(this.activeId);
	}

	// ── Thread ─────────────────────────────────────────────────────────────────

	/** Open a thread: show any cache instantly, then fetch a fresh first page. */
	async openThread(conversationId: string): Promise<void> {
		this.activeId = conversationId;
		this.thread = this.#cache.get(conversationId) ?? [];
		this.threadHasMore = true;
		this.threadLoading = true;
		try {
			const page = await api.getMessages(conversationId, undefined, PAGE);
			if (this.activeId !== conversationId) return; // switched away mid-fetch
			this.#commit(conversationId, page.messages);
			this.threadHasMore = page.hasMore;
			void this.markRead(conversationId);
		} catch {
			// Leave whatever cache we had; the thread view shows its empty state.
		} finally {
			if (this.activeId === conversationId) this.threadLoading = false;
		}
	}

	closeThread(): void {
		this.activeId = null;
		this.thread = [];
	}

	/** Prepend an older page (scroll-up). Returns how many were added. */
	async loadOlder(): Promise<number> {
		const id = this.activeId;
		if (!id || !this.threadHasMore || this.thread.length === 0) return 0;
		const before = this.thread[0].createdAt;
		const page = await api.getMessages(id, before, PAGE);
		if (this.activeId !== id) return 0;
		this.threadHasMore = page.hasMore;
		if (!page.messages.length) return 0;
		this.#commit(id, this.#merge(page.messages, this.thread));
		return page.messages.length;
	}

	/** Optimistically show a just-sent message (temp id) before the POST returns. */
	appendOptimistic(conversationId: string, msg: Message): void {
		if (conversationId !== this.activeId) return;
		this.#commit(conversationId, [...this.thread, msg]);
	}

	/** Replace the optimistic temp with the server's authoritative message. */
	reconcile(conversationId: string, real: Message): void {
		if (conversationId !== this.activeId) return;
		this.#commit(conversationId, this.#merge(this.thread, [real]));
	}

	/** Drop a failed optimistic message by its clientMsgId. */
	dropOptimistic(conversationId: string, clientMsgId: string): void {
		if (conversationId !== this.activeId) return;
		this.#commit(
			conversationId,
			this.thread.filter((m) => m.clientMsgId !== clientMsgId)
		);
	}

	async markRead(conversationId: string): Promise<void> {
		try {
			await api.markConversationRead(conversationId);
		} catch {
			/* best-effort */
		}
		this.summaries = this.summaries.map((s) =>
			s.conversationId === conversationId ? { ...s, unread: 0 } : s
		);
	}

	// ── internals ──────────────────────────────────────────────────────────────

	async #refreshTail(conversationId: string): Promise<void> {
		try {
			const page = await api.getMessages(conversationId, undefined, PAGE);
			if (this.activeId !== conversationId) return;
			this.#commit(conversationId, this.#merge(this.thread, page.messages));
			void this.markRead(conversationId);
		} catch {
			/* transient — the next event or open retries */
		}
	}

	#commit(conversationId: string, messages: Message[]): void {
		this.#cache.set(conversationId, messages);
		if (this.activeId === conversationId) this.thread = messages;
	}

	/** Union two batches by id, reconciling optimistic temps via clientMsgId. */
	#merge(a: Message[], b: Message[]): Message[] {
		const confirmedClientIds = new Set(
			[...a, ...b].filter((m) => !m.id.startsWith(TMP) && m.clientMsgId).map((m) => m.clientMsgId)
		);
		const byId = new SvelteMap<string, Message>();
		for (const m of [...a, ...b]) {
			// Skip an optimistic temp once its real counterpart is present.
			if (m.id.startsWith(TMP) && m.clientMsgId && confirmedClientIds.has(m.clientMsgId)) {
				continue;
			}
			byId.set(m.id, m);
		}
		return [...byId.values()].sort(
			(x, y) => x.createdAt.localeCompare(y.createdAt) || x.id.localeCompare(y.id)
		);
	}
}

export const conversations = new Conversations();

/** A stable temp id for an optimistic message, paired with its clientMsgId. */
export function optimisticId(clientMsgId: string): string {
	return `${TMP}${clientMsgId}`;
}
