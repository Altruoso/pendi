<script lang="ts">
	import { onMount } from 'svelte';
	import { Info } from '@lucide/svelte';
	import type { Circle, PublicUser } from '@pendi/types';
	import { dmConversationId, circleConversationId } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import Loader from '@pendi/ui/loader';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';
	import { runtime } from '$lib/runtime.js';
	import { conversations } from '$lib/conversations.svelte.js';
	import { goBack, trackBackHistory } from '$lib/back-nav.js';
	import { swipeBack } from '$lib/swipe-back.js';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';
	import BackButton from '$lib/components/back-button.svelte';
	import CircleAvatar from '$lib/components/circles/circle-avatar.svelte';
	import MessageThread from '$lib/components/chat/message-thread.svelte';

	let { kind, id }: { kind: 'dm' | 'circle'; id: string } = $props();

	trackBackHistory();

	let view = $state<'auth' | 'guest' | 'server-only' | 'ready'>('auth');
	let peer = $state<PublicUser | null>(null);
	let circle = $state<Circle | null>(null);
	let conversationId = $state('');

	const serverBacked = () => runtime.mode() === 'hosted' || runtime.mode() === 'self-hosted';

	const title = $derived(kind === 'dm' ? (peer?.name ?? 'Chat') : (circle?.name ?? 'Circle'));
	// Built by hand because this route-less package cannot type-resolve params;
	// the anchor opts out of `svelte/no-navigation-without-resolve` below.
	const infoHref = $derived(kind === 'dm' ? `/social/f/${id}/info` : `/social/c/${id}/info`);

	onMount(async () => {
		await auth.restore();
		if (!auth.isLoggedIn) {
			view = 'guest';
			return;
		}
		if (!serverBacked()) {
			view = 'server-only';
			return;
		}
		conversations.start();
		if (kind === 'dm') {
			conversationId = dmConversationId(auth.user?.id ?? '', id);
			const fromList = conversations.summaries.find(
				(s) => s.kind === 'dm' && s.peer?.id === id
			)?.peer;
			if (fromList) peer = fromList;
			else {
				const edge = (await api.getFriends().catch(() => [])).find((f) => f.user.id === id);
				peer = edge?.user ?? { id, name: 'Friend', email: '' };
			}
		} else {
			conversationId = circleConversationId(id);
			circle = await api.getCircle(id).catch(() => null);
		}
		view = 'ready';
	});
</script>

<!-- Links to dynamic /social/{f,c}/[id]/info routes — this route-less package
     can't type-resolve route params, so opt the markup out of the rule. -->
<!-- eslint-disable svelte/no-navigation-without-resolve -->
<!-- Fixed-height pane. The composer clears the bottom system bar with its own
     safe-area padding, so NO bottom padding here: that double-counts the inset
     and lifts the input several rem too high. `--app-chrome-top` is subtracted
     unconditionally, as on every viewport-fit surface — both shells hide their
     chrome on these immersive routes today, so the var is unset and the fallback
     is identical, and the pane stays right if that ever changes. -->
<main
	use:swipeBack={{ onBack: () => goBack('/social', true) }}
	class="mx-auto flex h-[calc(100dvh-1rem-var(--app-chrome-top,0px)-env(safe-area-inset-top))] max-w-2xl flex-col px-4 pt-6"
>
	<header class="mb-2 flex items-center gap-2 border-b pb-2">
		<!-- A conversation always steps back to the social list, never a sibling —
		     the same destination the rightward swipe on this pane commits to. -->
		<BackButton fallback="/social" label="Back to chats" hierarchical class="-ml-1" />
		{#if view === 'ready'}
			<a
				href={infoHref}
				class="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1 transition-colors hover:bg-muted"
			>
				{#if kind === 'dm' && peer}
					<AvatarChip user={peer} class="size-9" />
				{:else}
					<CircleAvatar
						iconUrl={circle?.iconUrl}
						emoji={circle?.emoji}
						color={circle?.color}
						name={circle?.name}
						class="size-9 shrink-0"
					/>
				{/if}
				<div class="min-w-0 flex-1">
					<p class="truncate text-sm font-semibold">{title}</p>
					<p class="truncate text-xs text-muted-foreground">
						{kind === 'circle' && circle
							? `${circle.members.length} ${circle.members.length === 1 ? 'member' : 'members'}`
							: 'Tap for info'}
					</p>
				</div>
				<Info class="size-4 shrink-0 text-muted-foreground" />
			</a>
		{:else}
			<h1 class="font-display text-lg font-semibold">{title}</h1>
		{/if}
	</header>

	{#if view === 'auth'}
		<div class="flex flex-1 items-center justify-center">
			<Loader />
		</div>
	{:else if view === 'guest'}
		<div class="flex flex-1 flex-col items-center justify-center gap-3 text-center">
			<p class="text-sm text-muted-foreground">Log in to see your conversations.</p>
			<Button href="/login">Log in</Button>
		</div>
	{:else if view === 'server-only'}
		<div class="flex flex-1 flex-col items-center justify-center gap-2 text-center">
			<p class="text-sm font-medium">Messaging needs a Pendi server</p>
			<p class="max-w-xs text-xs text-muted-foreground">
				Friends &amp; circles live on a hosted Pendi account. Pendi the assistant is still here for
				you.
			</p>
		</div>
	{:else}
		<MessageThread {conversationId} {kind} targetId={id} />
	{/if}
</main>
