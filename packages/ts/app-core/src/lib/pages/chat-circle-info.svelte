<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { ChevronLeft } from '@lucide/svelte';
	import type { Circle } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';
	import { conversations } from '$lib/conversations.svelte.js';
	import CircleDetail from '$lib/components/circles/circle-detail.svelte';
	import CircleAvatar from '$lib/components/circles/circle-avatar.svelte';

	let { id }: { id: string } = $props();

	let view = $state<'auth' | 'guest' | 'missing' | 'ready'>('auth');
	let circle = $state<Circle | null>(null);

	const currentUserId = $derived(auth.user?.id ?? '');

	async function load() {
		const c = await api.getCircle(id).catch(() => null);
		if (!c) {
			view = 'missing';
			return;
		}
		circle = c;
		view = 'ready';
	}

	onMount(async () => {
		await auth.restore();
		if (!auth.isLoggedIn) {
			view = 'guest';
			return;
		}
		// Live: CircleDetail listens for circle.changed; keep the stream open.
		conversations.start();
		await load();
	});
</script>

<!-- Links to dynamic /social/c/[circleId] routes — this route-less package can't
     type-resolve route params, so opt the markup out of the resolve() rule. -->
<!-- eslint-disable svelte/no-navigation-without-resolve -->
<main class="mx-auto max-w-2xl px-5 pt-6 pb-28">
	<header class="mb-4 flex items-center gap-2">
		<a
			href={`/social/c/${id}`}
			aria-label="Back to conversation"
			class="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted"
		>
			<ChevronLeft class="size-5" />
		</a>
		<h1 class="flex min-w-0 items-center gap-2 font-display text-lg font-semibold tracking-tight">
			<CircleAvatar
				iconUrl={circle?.iconUrl}
				emoji={circle?.emoji}
				color={circle?.color}
				name={circle?.name}
				class="size-8 shrink-0"
				fallbackClass="text-base"
			/>
			<span class="truncate">{circle?.name ?? 'Circle'}</span>
		</h1>
	</header>

	{#if view === 'auth'}
		<div class="flex min-h-[40vh] items-center justify-center">
			<div class="size-8 animate-pulse rounded-full bg-muted"></div>
		</div>
	{:else if view === 'guest'}
		<div class="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-center">
			<p class="text-sm text-muted-foreground">Log in to see this circle.</p>
			<Button href="/login">Log in</Button>
		</div>
	{:else if view === 'missing'}
		<div class="flex min-h-[40vh] flex-col items-center justify-center gap-2 text-center">
			<p class="text-sm font-medium">Circle not found</p>
			<p class="text-xs text-muted-foreground">You may have left it, or it was deleted.</p>
			<Button class="mt-2" variant="outline" href="/social">Back to chats</Button>
		</div>
	{:else if circle}
		<CircleDetail
			{circle}
			{currentUserId}
			onChanged={load}
			onClose={() => goto(resolve('/social'))}
		/>
	{/if}
</main>
