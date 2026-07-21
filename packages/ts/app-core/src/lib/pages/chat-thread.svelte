<script lang="ts">
	import { onMount } from 'svelte';
	import { Info } from '@lucide/svelte';
	import type { Circle, PublicUser } from '@pendi/types';
	import { dmConversationId, circleConversationId } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';
	import { runtime } from '$lib/runtime.js';
	import { conversations } from '$lib/conversations.svelte.js';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';
	import BackButton from '$lib/components/back-button.svelte';
	import CircleAvatar from '$lib/components/circles/circle-avatar.svelte';
	import MessageThread from '$lib/components/chat/message-thread.svelte';

	let { kind, id }: { kind: 'dm' | 'circle'; id: string } = $props();

	let view = $state<'auth' | 'guest' | 'server-only' | 'ready'>('auth');
	let peer = $state<PublicUser | null>(null);
	let circle = $state<Circle | null>(null);
	let conversationId = $state('');

	const serverBacked = () => runtime.mode() === 'hosted' || runtime.mode() === 'self-hosted';

	const title = $derived(kind === 'dm' ? (peer?.name ?? 'Chat') : (circle?.name ?? 'Circle'));
	// Dynamic info route built by hand (this route-less package can't type-resolve
	// params); the anchor opts out of svelte/no-navigation-without-resolve below.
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
<!-- Fixed-height pane: the composer clears the bottom system bar via its own
     safe-area padding (--safe-area-inset-bottom), so NO pb-28 here — that
     double-counted the inset and pushed the input ~7rem too high. It subtracts
     --app-chrome-top like every other viewport-fit surface. Today both shells
     hide their chrome on these immersive thread routes, so the var is unset and
     the fallback keeps the height identical; sharing the formula means the pane
     stays correct if the chrome ever rides above a thread. -->
<main
	class="mx-auto flex h-[calc(100dvh-1rem-var(--app-chrome-top,0px)-env(safe-area-inset-top))] max-w-2xl flex-col px-4 pt-6"
>
	<header class="mb-2 flex items-center gap-2 border-b pb-2">
		<!-- Real back: pops history when we arrived in-app (so hardware back
		     agrees), forward to the chat list only on a cold entry. -->
		<!-- A conversation always steps back to the social list, never a sibling. -->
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
			<div class="size-8 animate-pulse rounded-full bg-muted"></div>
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
