<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import type { Message, PublicUser } from '@pendi/types';
	import { conversations, optimisticId } from '$lib/conversations.svelte.js';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';
	import { localDateStr } from '$lib/local-date.js';
	import MessageBubble from './message-bubble.svelte';
	import MessageComposer from './message-composer.svelte';
	import ReportDialog from '$lib/components/moderation/report-dialog.svelte';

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
		const out: { msg: Message; grouped: boolean }[] = [];
		let prev: Message | undefined;
		for (const m of messages) {
			const sameSender = !!prev && prev.sender.id === m.sender.id;
			const within =
				!!prev &&
				new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < GROUP_WINDOW_MS;
			out.push({ msg: m, grouped: sameSender && within });
			prev = m;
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

	// Reply-to-message: the bubble being replied to (null = composing normally).
	let replyingTo = $state<Message | null>(null);
	function startReply(m: Message) {
		// A not-yet-saved optimistic message has no server id to link to.
		if (m.id.startsWith('tmp-')) return;
		replyingTo = m;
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
		void conversations.openThread(id).then(() => {
			if (conversations.activeId === id) void tick().then(scrollToBottom);
		});
	});
	onDestroy(() => conversations.closeThread());

	// Auto-scroll on new messages while pinned to the bottom.
	let prevCount = 0;
	$effect(() => {
		const count = messages.length;
		if (count > prevCount && container && stickToBottom) requestAnimationFrame(scrollToBottom);
		prevCount = count;
	});

	// Stay pinned while content height grows (wrapping text, avatars decoding).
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

	async function send(text: string) {
		const clientMsgId = crypto.randomUUID();
		const replyTarget = replyingTo;
		const me: PublicUser = auth.user
			? { id: auth.user.id, name: auth.user.name, email: auth.user.email }
			: { id: meId, name: 'You', email: '' };
		const optimistic: Message = {
			id: optimisticId(clientMsgId),
			conversationId,
			scope: kind,
			sender: me,
			text,
			...(replyTarget
				? {
						replyTo: {
							id: replyTarget.id,
							senderName: replyTarget.sender.name,
							text: replyTarget.text.slice(0, 200)
						}
					}
				: {}),
			clientMsgId,
			createdAt: new Date().toISOString()
		};
		conversations.appendOptimistic(conversationId, optimistic);
		replyingTo = null;
		stickToBottom = true;
		void tick().then(scrollToBottom);
		try {
			const real =
				kind === 'dm'
					? await api.sendDirectMessage(targetId, text, clientMsgId, replyTarget?.id)
					: await api.sendCircleMessage(targetId, text, clientMsgId, replyTarget?.id);
			conversations.reconcile(conversationId, real);
		} catch {
			conversations.dropOptimistic(conversationId, clientMsgId);
			toast.error("Couldn't send that message.");
		}
	}
</script>

<div class="flex min-h-0 flex-1 flex-col">
	<div bind:this={container} class="flex-1 overflow-y-auto px-1" onscroll={handleScroll}>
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
				{#each rows as { msg, grouped }, i (msg.id)}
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
						{isOwn}
						{showSender}
						onreply={() => startReply(msg)}
						onjump={jumpToMessage}
						onreport={isOwn ? undefined : () => reportMessage(msg.id)}
					/>
				{/each}
			</div>
		{/if}
	</div>

	<MessageComposer
		onSend={send}
		replyingTo={replyingTo ? { senderName: replyingTo.sender.name, text: replyingTo.text } : null}
		onCancelReply={() => (replyingTo = null)}
	/>
</div>

<ReportDialog
	bind:open={reportOpen}
	kind="message"
	targetId={reportMessageId}
	conversation={conversationId}
	title="Report message"
/>
