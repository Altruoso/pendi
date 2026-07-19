<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import {
		mediaPreviewLabel,
		MAX_REPLIES,
		type Message,
		type MessageMedia,
		type PublicUser,
		type SendAttachment
	} from '@pendi/types';
	import { ChevronDown } from '@lucide/svelte';
	import { conversations, optimisticId } from '$lib/conversations.svelte.js';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';
	import { localDateStr } from '$lib/local-date.js';
	import MessageBubble from './message-bubble.svelte';
	import MessageComposer from './message-composer.svelte';
	import ReportDialog from '$lib/components/moderation/report-dialog.svelte';
	import { setActiveMessageRow } from './active-message-row.svelte.js';
	import { emojiCatalog } from '$lib/emoji-catalog.svelte.js';

	// Warm the viewer's own catalog for the composer's picker + autocomplete.
	// Bubbles resolve each message's SENDER catalog on demand (the store de-dupes).
	$effect(() => {
		emojiCatalog.self();
	});

	let {
		conversationId,
		kind,
		targetId
	}: {
		conversationId: string;
		kind: 'dm' | 'circle';
		/** The friend's userId (dm) or the circleId (circle) — the send target. */
		targetId: string;
	} = $props();

	const showSender = $derived(kind === 'circle');
	const meId = $derived(auth.user?.id ?? '');
	const messages = $derived(conversations.thread);

	// Per-message reporting (other people's messages only).
	let reportOpen = $state(false);
	let reportMessageId = $state('');
	function reportMessage(id: string) {
		reportMessageId = id;
		reportOpen = true;
	}

	let container = $state<HTMLElement | null>(null);
	let inner = $state<HTMLElement | null>(null);
	let stickToBottom = $state(true);
	let loadingOlder = $state(false);
	const STICK_SLOP_PX = 60;

	const GROUP_WINDOW_MS = 5 * 60 * 1000;
	const rows = $derived.by(() => {
		const out: { msg: Message; grouped: boolean; lastInGroup: boolean }[] = [];
		let prev: Message | undefined;
		for (const m of messages) {
			const sameSender = !!prev && prev.sender.id === m.sender.id;
			const within =
				!!prev &&
				new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < GROUP_WINDOW_MS;
			// A reply breaks grouping so its quotes are readable.
			const hasReply = (m.replyTos?.length ?? 0) > 0;
			// `grouped` = continues the previous message's bubble run.
			out.push({ msg: m, grouped: sameSender && within && !hasReply, lastInGroup: false });
			prev = m;
		}
		// The clock sits on the last message of each 5-minute run. Walk backwards
		// and anchor it on the last NON-deleted message of the group: a deleted
		// message renders a tombstone with no time line, so a trailing deletion
		// must fall through to the previous bubble or the whole run loses its time.
		let anchored = false;
		for (let i = out.length - 1; i >= 0; i--) {
			if (i === out.length - 1 || !out[i + 1].grouped) anchored = false; // new run, from its end
			if (!anchored && !out[i].msg.deleted) {
				out[i].lastInGroup = true;
				anchored = true;
			}
		}
		return out;
	});

	const dayKey = (iso: string) => localDateStr(new Date(iso));
	const dayLabel = (iso: string) => {
		const d = new Date(iso);
		if (dayKey(iso) === localDateStr()) return 'Today';
		return d.toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' });
	};

	function scrollToBottom() {
		if (container) container.scrollTop = container.scrollHeight;
	}

	/** Short text for a reply quote (media-aware). */
	function quoteText(m: Message, max = 200): string {
		const base = m.text || (m.attachments?.[0] ? mediaPreviewLabel(m.attachments[0].kind) : '');
		return base.slice(0, max);
	}

	// Multi-reply: the messages being replied to (empty = composing normally).
	let replyingTo = $state<Message[]>([]);
	function startReply(m: Message) {
		if (m.id.startsWith('tmp-') || m.deleted) return; // no server id / nothing to quote
		if (replyingTo.some((r) => r.id === m.id)) return;
		if (replyingTo.length >= MAX_REPLIES) {
			toast.error(`You can reply to at most ${MAX_REPLIES} messages at once.`);
			return;
		}
		replyingTo = [...replyingTo, m];
	}
	function removeReply(id: string) {
		replyingTo = replyingTo.filter((r) => r.id !== id);
	}

	function jumpToMessage(id: string) {
		const el = container?.querySelector(`[data-mid="${CSS.escape(id)}"]`);
		if (!(el instanceof HTMLElement)) return;
		el.scrollIntoView({ behavior: 'smooth', block: 'center' });
		el.classList.add('ring-2', 'ring-primary/50');
		setTimeout(() => el.classList.remove('ring-2', 'ring-primary/50'), 1200);
	}

	// Open (and switch) the thread. Re-runs whenever conversationId changes.
	$effect(() => {
		const id = conversationId;
		stickToBottom = true;
		replyingTo = [];
		setActiveMessageRow(null); // collapse any open mobile action row on switch
		void conversations.openThread(id).then(() => {
			if (conversations.activeId === id) void tick().then(scrollToBottom);
		});
	});
	onDestroy(() => conversations.closeThread());

	// Auto-scroll on new messages while pinned to the bottom; while scrolled up,
	// count the messages that land at the tail into the jump-to-latest pill.
	// (A prepend from loadOlder grows the count without changing the tail id, so
	// it never inflates the pill.)
	let unseenCount = $state(0);
	let farFromBottom = $state(false);
	let prevCount = 0;
	let prevLastId = '';
	$effect(() => {
		const count = messages.length;
		const lastId = messages[messages.length - 1]?.id ?? '';
		if (count > prevCount && container) {
			if (stickToBottom) requestAnimationFrame(scrollToBottom);
			else if (lastId && lastId !== prevLastId) unseenCount += count - prevCount;
		}
		prevCount = count;
		prevLastId = lastId;
	});

	// Back at the bottom (by scrolling or by jumping) — nothing is unseen anymore.
	$effect(() => {
		if (stickToBottom) unseenCount = 0;
	});

	const showJumpPill = $derived(!stickToBottom && (unseenCount > 0 || farFromBottom));
	function jumpToLatest() {
		if (!container) return;
		unseenCount = 0;
		stickToBottom = true;
		container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
	}

	// Stay pinned while content height grows (wrapping text, media decoding).
	$effect(() => {
		if (!inner || !container) return;
		const ro = new ResizeObserver(() => {
			if (stickToBottom) scrollToBottom();
		});
		ro.observe(inner);
		return () => ro.disconnect();
	});

	async function handleScroll() {
		if (!container) return;
		const dist = container.scrollHeight - container.scrollTop - container.clientHeight;
		stickToBottom = dist <= STICK_SLOP_PX;
		farFromBottom = dist > 240;
		if (loadingOlder || !conversations.threadHasMore) return;
		if (container.scrollTop < 100) {
			loadingOlder = true;
			const prevHeight = container.scrollHeight;
			const added = await conversations.loadOlder();
			if (added > 0) {
				await tick();
				if (container) container.scrollTop = container.scrollHeight - prevHeight;
			}
			loadingOlder = false;
		}
	}

	async function send({
		text,
		attachments,
		previews
	}: {
		text: string;
		attachments: SendAttachment[];
		previews: MessageMedia[];
	}) {
		const clientMsgId = crypto.randomUUID();
		const replyTargets = replyingTo;
		const replyToIds = replyTargets.map((m) => m.id);
		const me: PublicUser = auth.user
			? { id: auth.user.id, name: auth.user.name, email: auth.user.email }
			: { id: meId, name: 'You', email: '' };
		const optimistic: Message = {
			id: optimisticId(clientMsgId),
			conversationId,
			scope: kind,
			sender: me,
			text,
			attachments: previews,
			replyTos: replyTargets.map((rt) => ({
				id: rt.id,
				senderName: rt.sender.name,
				text: quoteText(rt)
			})),
			embeds: [],
			reactions: [],
			clientMsgId,
			createdAt: new Date().toISOString()
		};
		conversations.appendOptimistic(conversationId, optimistic);
		replyingTo = [];
		stickToBottom = true;
		void tick().then(scrollToBottom);
		const body = {
			text,
			attachments,
			...(replyToIds.length ? { replyToIds } : {}),
			clientMsgId
		};
		try {
			const real =
				kind === 'dm'
					? await api.sendDirectMessage(targetId, body)
					: await api.sendCircleMessage(targetId, body);
			conversations.reconcile(conversationId, real);
			// The optimistic bubble has been replaced — free the local object URLs
			// the previews held.
			for (const p of previews) {
				if (p.url.startsWith('blob:')) URL.revokeObjectURL(p.url);
			}
		} catch {
			// Keep the bubble (and the typed message) — flip it to a retryable
			// failed state. The store frees the preview URLs on retry or discard.
			conversations.markFailed({ conversationId, kind, targetId, body, previews });
			toast.error("That message didn't send. It's kept here so you can try again.");
		}
	}

	async function retryFailed(clientMsgId?: string) {
		if (!clientMsgId) return;
		try {
			await conversations.retrySend(clientMsgId);
		} catch {
			toast.error("Still couldn't send it. It'll wait here for another try.");
		}
	}

	async function editMessage(id: string, text: string) {
		try {
			await conversations.editMessage(id, text);
		} catch {
			toast.error("Couldn't edit that message.");
		}
	}
	async function deleteMessage(id: string) {
		try {
			await conversations.deleteMessage(id);
		} catch {
			toast.error("Couldn't delete that message.");
		}
	}
	async function clearEmbeds(id: string) {
		try {
			await conversations.clearEmbeds(id);
		} catch {
			toast.error("Couldn't remove the link preview.");
		}
	}
</script>

<div class="flex min-h-0 flex-1 flex-col">
	<div
		bind:this={container}
		class="scrollbar-subtle scroll-fade-y flex-1 overflow-y-auto px-1 [--scroll-fade:0.75rem]"
		onscroll={handleScroll}
	>
		{#if loadingOlder}
			<p class="py-2 text-center text-xs text-muted-foreground">Loading earlier…</p>
		{/if}
		{#if messages.length === 0 && !conversations.threadLoading}
			<div class="flex h-full flex-col items-center justify-center gap-2 text-center">
				<p class="text-sm font-medium">Say hi 🧡</p>
				<p class="max-w-xs text-xs text-muted-foreground">
					This is the start of your conversation.
				</p>
			</div>
		{:else}
			<div bind:this={inner} class="flex min-h-full flex-col justify-end pb-2">
				{#each rows as { msg, grouped, lastInGroup }, i (msg.id)}
					{@const prevDay = i > 0 ? dayKey(rows[i - 1].msg.createdAt) : null}
					{#if dayKey(msg.createdAt) !== prevDay}
						<div class="my-3 flex items-center justify-center">
							<span
								class="rounded-full bg-muted px-2.5 py-0.5 text-[10px] font-medium text-muted-foreground"
							>
								{dayLabel(msg.createdAt)}
							</span>
						</div>
					{/if}
					{@const isOwn = msg.sender.id === meId}
					<MessageBubble
						message={msg}
						{grouped}
						{lastInGroup}
						{isOwn}
						{showSender}
						failed={conversations.isFailed(msg.clientMsgId)}
						retrying={conversations.isRetrying(msg.clientMsgId)}
						onretry={() => retryFailed(msg.clientMsgId)}
						ondiscard={() => conversations.discardFailed(msg.clientMsgId)}
						onreply={() => startReply(msg)}
						onedit={isOwn ? (text) => editMessage(msg.id, text) : undefined}
						ondelete={isOwn ? () => deleteMessage(msg.id) : undefined}
						onclearembeds={isOwn ? () => clearEmbeds(msg.id) : undefined}
						onjump={jumpToMessage}
						onreport={isOwn ? undefined : () => reportMessage(msg.id)}
						onreact={(p) => conversations.react(msg.id, p)}
					/>
				{/each}
			</div>
		{/if}
	</div>

	{#if showJumpPill}
		<!-- Zero-height anchor so the pill floats just above the composer,
		     whatever height the composer currently has. -->
		<div class="pointer-events-none relative z-10 h-0">
			<div class="absolute inset-x-0 bottom-2 flex justify-center">
				<button
					type="button"
					onclick={jumpToLatest}
					class="animate-in fade-in slide-in-from-bottom-1 pointer-events-auto flex h-10 min-w-10 items-center justify-center gap-1 rounded-full border bg-card px-3 text-xs font-medium shadow-md transition-colors hover:bg-muted"
					aria-label={unseenCount > 0
						? `${unseenCount} new ${unseenCount === 1 ? 'message' : 'messages'}, jump to latest`
						: 'Jump to latest'}
				>
					{#if unseenCount > 0}
						<span class="tabular-nums">{unseenCount} new</span>
					{/if}
					<ChevronDown class="size-4" />
				</button>
			</div>
		</div>
	{/if}

	<MessageComposer
		onSend={send}
		replyingTo={replyingTo.map((r) => ({
			id: r.id,
			senderName: r.sender.name,
			text: quoteText(r, 80)
		}))}
		onCancelReply={removeReply}
	/>
</div>

<ReportDialog
	bind:open={reportOpen}
	kind="message"
	targetId={reportMessageId}
	conversation={conversationId}
	title="Report message"
/>
