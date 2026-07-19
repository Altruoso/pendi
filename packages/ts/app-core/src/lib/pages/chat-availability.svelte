<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { resolve } from '$app/paths';
	import { onLive } from '$lib/live.js';
	import { toast } from 'svelte-sonner';
	import type { AvailabilityWindow, Circle, FriendEdge } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { ChevronLeft, Clock, Eye } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';
	import { runtime } from '$lib/runtime.js';
	import AvailabilityWindowsEditor from '$lib/components/circles/availability-windows-editor.svelte';
	import VisibilityManager from '$lib/components/circles/visibility-manager.svelte';

	let view = $state<'auth' | 'guest' | 'server-only' | 'ready'>('auth');
	let openHours = $state<AvailabilityWindow[]>([]);
	let circles = $state<Circle[]>([]);
	let friends = $state<FriendEdge[]>([]);

	const accepted = $derived(friends.filter((f) => f.status === 'accepted'));
	const serverBacked = () => runtime.mode() === 'hosted' || runtime.mode() === 'self-hosted';

	async function load() {
		try {
			[openHours, circles, friends] = await Promise.all([
				api.getAvailabilityWindows(),
				api.getCircles(),
				api.getFriends()
			]);
		} catch {
			toast.error("Couldn't load your availability.");
		}
	}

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
		view = 'ready';
		await load();
	});

	// Live: keep the friend/circle lists (who I can grant visibility to, and the
	// per-friend share state) fresh when connections or circles change elsewhere.
	const liveUnsubs = [
		onLive('friends.changed', () => {
			if (auth.isLoggedIn && view === 'ready') void load();
		}),
		onLive('circle.changed', () => {
			if (auth.isLoggedIn && view === 'ready') void load();
		})
	];
	onDestroy(() => liveUnsubs.forEach((u) => u()));

	function onHoursSaved(w: AvailabilityWindow[]) {
		openHours = w;
		toast.success('Open hours saved.');
	}
</script>

<main class="mx-auto max-w-2xl px-5 pt-6 pb-28">
	<header class="mb-4 flex items-center gap-2">
		<a
			href={resolve('/social')}
			aria-label="Back to chats"
			class="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted"
		>
			<ChevronLeft class="size-5" />
		</a>
		<div>
			<h1 class="font-display text-lg font-semibold tracking-tight">My availability</h1>
			<p class="text-xs text-muted-foreground">When you're open, and who can see it.</p>
		</div>
	</header>

	{#if view === 'auth'}
		<div class="flex min-h-[40vh] items-center justify-center">
			<div class="size-8 animate-pulse rounded-full bg-muted"></div>
		</div>
	{:else if view === 'guest'}
		<div class="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-center">
			<p class="text-sm text-muted-foreground">Log in to set your availability.</p>
			<Button href="/login">Log in</Button>
		</div>
	{:else if view === 'server-only'}
		<div class="flex min-h-[40vh] flex-col items-center justify-center gap-2 text-center">
			<p class="text-sm font-medium">Availability sharing needs a Pendi server</p>
			<p class="max-w-xs text-xs text-muted-foreground">
				It's a hosted, multi-person feature — your on-device plans stay private here.
			</p>
		</div>
	{:else}
		<section class="space-y-3 rounded-xl border p-4">
			<div class="flex items-center gap-3">
				<Clock class="size-5 shrink-0 text-primary" />
				<div class="min-w-0">
					<p class="text-sm font-medium">When I'm open to hang out</p>
					<p class="text-xs text-muted-foreground">
						{openHours.length
							? `${openHours.length} window${openHours.length === 1 ? '' : 's'} set`
							: 'Open all waking hours — set windows to narrow it'}
					</p>
				</div>
			</div>
			<AvailabilityWindowsEditor windows={openHours} {circles} onSaved={onHoursSaved} />
		</section>

		<section class="mt-6 space-y-3 rounded-xl border p-4">
			<div class="flex items-center gap-3">
				<Eye class="size-5 shrink-0 text-primary" />
				<div class="min-w-0">
					<p class="text-sm font-medium">Who can see my free time</p>
					<p class="text-xs text-muted-foreground">
						Everyone, a circle, or specific people — always or until a date.
					</p>
				</div>
			</div>
			<VisibilityManager friends={accepted.map((f) => f.user)} onChanged={load} />
		</section>
	{/if}
</main>
