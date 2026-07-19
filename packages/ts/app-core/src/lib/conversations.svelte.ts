import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type {
	ConversationSummary,
	Message,
	MessageMedia,
	ReactionKind,
	ReactionSummary,
	SendAttachment
} from '@pendi/types';
import { api } from './api.js';
import { connectLive, onLive } from './live.js';

const PAGE = 30;
const TMP = 'tmp-';

/** A failed optimistic send, kept in memory so its bubble can offer retry/discard. */
export interface FailedSend {
	conversationId: string;
	kind: 'dm' | 'circle';
	/** The friend's userId (dm) or the circleId (circle) — the send target. */
	targetId: string;
	/** The exact request body — retried verbatim (clientMsgId makes it dedupe-safe). */
	body: { text: string; attachments: SendAttachment[]; replyToIds?: string[]; clientMsgId: string };
	/** The optimistic bubble's local previews — revoked on discard or send success. */
	previews: MessageMedia[];
}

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
	/** True once the first summaries fetch has settled (success OR failure), so the
	 *  list skeleton shows only during the genuine first load and never pulses
	 *  forever when a server-backed fetch keeps failing. */
	attempted = $state(false);

	/** The open thread (a `dm:`/`circle:` id), its messages, and pagination. */
	activeId = $state<string | null>(null);
	thread = $state<Message[]>([]);
	threadHasMore = $state(false);
	threadLoading = $state(false);

	#cache = new Map<string, Message[]>();
	/** Failed optimistic sends by clientMsgId — their bubbles offer retry/discard. */
	#failed = new SvelteMap<string, FailedSend>();
	/** clientMsgIds with a retry in flight (renders those bubbles as pending again). */
	#retrying = new SvelteSet<string>();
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
			// Edited / soft-deleted / embed-resolved — fetch that one message and
			// patch the open thread by id; refresh the list preview too.
			onLive('message.updated', (ev) => void this.#applyUpdate(ev.conversationId, ev.messageId)),
			// A reaction was added/removed — refetch that message's authoritative
			// grouped summary (no list refresh; reactions don't change the preview).
			onLive('message.reaction', (ev) => void this.#applyReaction(ev.conversationId, ev.messageId)),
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
		// NB: do NOT disconnectLive() here — the SSE stream is owned app-wide by the
		// shell layout (so it stays open on the contact/circle info pages, not just
		// while the chat list is mounted). This store only drops its own listeners.
	}

	// ── Conversation list ──────────────────────────────────────────────────────

	async refreshSummaries(): Promise<void> {
		try {
			this.summaries = await api.getConversations();
			this.loaded = true;
		} catch {
			// Standalone / no server — the page renders the AI row on its own.
		} finally {
			this.attempted = true;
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

	/** A message changed — refetch it and patch wherever it's loaded. */
	async #applyUpdate(conversationId: string, messageId: string): Promise<void> {
		this.#scheduleRefresh();
		if (!this.#cache.has(conversationId)) return; // not loaded — patched on reopen
		try {
			const msg = await api.getMessage(messageId);
			this.patchMessage(msg);
		} catch {
			/* deleted hard / no access — leave as is */
		}
	}

	// ── Per-message actions (optimistic patch from the API response) ────────────

	/** Edit a message and patch it in place. */
	async editMessage(messageId: string, text: string): Promise<void> {
		this.patchMessage(await api.editMessage(messageId, text));
	}

	/** Soft-delete a message; patch the masked tombstone in. */
	async deleteMessage(messageId: string): Promise<void> {
		await api.deleteMessage(messageId);
		try {
			this.patchMessage(await api.getMessage(messageId));
		} catch {
			/* fall back to the SSE event / next open */
		}
	}

	/** Remove link previews from a message and patch it in place. */
	async clearEmbeds(messageId: string): Promise<void> {
		this.patchMessage(await api.clearMessageEmbeds(messageId));
	}

	// ── Reactions ────────────────────────────────────────────────────────────────

	/** Toggle a reaction on a message, optimistically. The server's
	 *  `message.reaction` SSE event then reconciles to the authoritative summary. */
	async react(
		messageId: string,
		p: { value: string; kind: ReactionKind; imageUrl?: string; remove?: boolean }
	): Promise<void> {
		this.#patchReactions(messageId, p);
		try {
			if (p.remove) {
				await api.removeReaction(messageId, p.value);
			} else {
				// The server re-resolves a custom reaction's image from the shortcode
				// (`value`) against the library — never the client's optimistic url.
				await api.addReaction(messageId, { value: p.value, kind: p.kind });
			}
		} catch {
			// Revert to the server's truth on failure.
			try {
				this.#patchNoRefresh(await api.getMessage(messageId));
			} catch {
				/* deleted / no access */
			}
		}
	}

	/** Refetch one message's reactions on a live event (no list refresh). */
	async #applyReaction(conversationId: string, messageId: string): Promise<void> {
		if (!this.#cache.has(conversationId)) return;
		try {
			this.#patchNoRefresh(await api.getMessage(messageId));
		} catch {
			/* deleted hard / no access */
		}
	}

	/** Optimistically toggle the viewer's reaction on a cached message. */
	#patchReactions(
		messageId: string,
		p: { value: string; kind: ReactionKind; imageUrl?: string; remove?: boolean }
	): void {
		for (const [cid, msgs] of this.#cache) {
			const idx = msgs.findIndex((m) => m.id === messageId);
			if (idx < 0) continue;
			const updated = {
				...msgs[idx],
				reactions: this.#toggleReactions(msgs[idx].reactions ?? [], p)
			};
			this.#commit(
				cid,
				msgs.map((m, i) => (i === idx ? updated : m))
			);
			return;
		}
	}

	#toggleReactions(
		reactions: ReactionSummary[],
		p: { value: string; kind: ReactionKind; imageUrl?: string; remove?: boolean }
	): ReactionSummary[] {
		const out = reactions.map((r) => ({ ...r }));
		const i = out.findIndex((r) => r.value === p.value && r.kind === p.kind);
		if (p.remove) {
			if (i >= 0) {
				out[i].count = Math.max(0, out[i].count - 1);
				out[i].me = false;
				if (out[i].count === 0) out.splice(i, 1);
			}
			return out;
		}
		if (i >= 0) {
			if (!out[i].me) {
				out[i].count += 1;
				out[i].me = true;
			}
			return out;
		}
		out.push({
			value: p.value,
			kind: p.kind,
			count: 1,
			me: true,
			...(p.imageUrl ? { imageUrl: p.imageUrl } : {})
		});
		return out;
	}

	/** Like patchMessage but without scheduling a conversation-list refresh. */
	#patchNoRefresh(message: Message): void {
		const cached = this.#cache.get(message.conversationId);
		if (cached) {
			this.#commit(
				message.conversationId,
				cached.map((m) => (m.id === message.id ? message : m))
			);
		}
	}

	/** Replace a message by id wherever it's cached, and refresh the list. */
	patchMessage(message: Message): void {
		const cid = message.conversationId;
		const cached = this.#cache.get(cid);
		if (cached) {
			this.#commit(
				cid,
				cached.map((m) => (m.id === message.id ? message : m))
			);
		}
		this.#scheduleRefresh();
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
			// Failed optimistic sends live only on this client — carry their bubbles
			// over when the fresh first page replaces the cache.
			const kept = (this.#cache.get(conversationId) ?? []).filter(
				(m) => m.clientMsgId && this.#failed.has(m.clientMsgId)
			);
			this.#commit(conversationId, kept.length ? this.#merge(page.messages, kept) : page.messages);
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

	/** Replace the optimistic temp with the server's authoritative message.
	 *  Targets the conversation's CACHE (not just the open thread) so switching
	 *  away mid-send doesn't strand the temp. */
	reconcile(conversationId: string, real: Message): void {
		const base =
			this.#cache.get(conversationId) ?? (conversationId === this.activeId ? this.thread : []);
		this.#commit(conversationId, this.#merge(base, [real]));
	}

	/** Drop a failed optimistic message by its clientMsgId. */
	dropOptimistic(conversationId: string, clientMsgId: string): void {
		const base = this.#cache.get(conversationId);
		if (!base) return;
		this.#commit(
			conversationId,
			base.filter((m) => m.clientMsgId !== clientMsgId)
		);
	}

	// ── Failed sends (kept in memory so the typed message is never lost) ────────

	/** Flip an optimistic send to failed — its bubble stays, offering retry/discard. */
	markFailed(entry: FailedSend): void {
		this.#failed.set(entry.body.clientMsgId, entry);
	}

	isFailed(clientMsgId?: string): boolean {
		return !!clientMsgId && this.#failed.has(clientMsgId);
	}

	isRetrying(clientMsgId?: string): boolean {
		return !!clientMsgId && this.#retrying.has(clientMsgId);
	}

	/** Re-send a failed message verbatim. The original clientMsgId rides along, so
	 *  the server dedupes if the first attempt actually landed. Throws on failure
	 *  (the entry stays failed for another try). */
	async retrySend(clientMsgId: string): Promise<void> {
		const f = this.#failed.get(clientMsgId);
		if (!f || this.#retrying.has(clientMsgId)) return;
		this.#retrying.add(clientMsgId);
		try {
			const real =
				f.kind === 'dm'
					? await api.sendDirectMessage(f.targetId, f.body)
					: await api.sendCircleMessage(f.targetId, f.body);
			this.#failed.delete(clientMsgId);
			this.reconcile(f.conversationId, real);
			this.#revokePreviews(f.previews);
		} finally {
			this.#retrying.delete(clientMsgId);
		}
	}

	/** Let a failed send go for good (drops the bubble, frees its preview URLs). */
	discardFailed(clientMsgId?: string): void {
		if (!clientMsgId) return;
		const f = this.#failed.get(clientMsgId);
		if (!f) return;
		this.#failed.delete(clientMsgId);
		this.dropOptimistic(f.conversationId, clientMsgId);
		this.#revokePreviews(f.previews);
	}

	#revokePreviews(previews: MessageMedia[]): void {
		for (const p of previews) {
			if (p.url.startsWith('blob:')) URL.revokeObjectURL(p.url);
		}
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
		// If a "failed" send's confirmed counterpart shows up via any path (the
		// first attempt actually landed server-side), settle the failed entry.
		if (this.#failed.size) {
			for (const m of messages) {
				if (m.id.startsWith(TMP) || !m.clientMsgId) continue;
				const f = this.#failed.get(m.clientMsgId);
				if (!f) continue;
				this.#failed.delete(m.clientMsgId);
				this.#revokePreviews(f.previews);
			}
		}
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
