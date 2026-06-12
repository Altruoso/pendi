<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import type { OnboardingProfile, Pursuit, TrackedMedia } from '@pendi/types';
	import * as Tabs from '@pendi/ui/tabs';
	import { Button } from '@pendi/ui/button';
	import { Goal } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';
	import { loadProfile } from '$lib/profile.js';
	import { useSyncedTab } from '$lib/use-synced-tab.svelte.js';
	import BalanceSection from '$lib/components/goals/balance-section.svelte';
	import PursuitsSection from '$lib/components/goals/pursuits-section.svelte';
	import MediaListsSection from '$lib/components/goals/media-lists-section.svelte';
	import PlateSection from '$lib/components/goals/plate-section.svelte';

	// The Goals hub: what you're tending. Balance (quotas + how the cycles
	// landed), Pursuits (finite quests with pace), Lists (the tracker, moved
	// here from Reader), and the plate (to-dos & reminders). Hobbies — the
	// recurring practices that seed the schedule — stay in Settings.
	let view = $state<'auth' | 'guest' | 'ready'>('auth');
	let profile = $state<OnboardingProfile | null>(null);

	const tab = useSyncedTab(['balance', 'pursuits', 'lists', 'todos'] as const, 'balance');

	// Pursuits live here so Lists can show the "pursuit" tag and promote into it.
	let pursuits = $state<Pursuit[]>([]);
	let pursuitsLoaded = $state(false);
	const pursuitMediaIds = $derived(
		new Set(pursuits.map((p) => p.mediaId).filter((v): v is string => v != null))
	);

	async function promoteFromList(t: TrackedMedia) {
		try {
			const p = await api.promoteMediaToPursuit({ mediaId: t.id });
			pursuits = pursuits.some((x) => x.id === p.id)
				? pursuits.map((x) => (x.id === p.id ? p : x))
				: [...pursuits, p];
			tab.value = 'pursuits';
			const pct =
				p.progress.total != null
					? Math.round((p.progress.current / p.progress.total) * 100)
					: null;
			toast.success(
				pct
					? `"${p.title}" is a pursuit — already ${pct}% there.`
					: `"${p.title}" is a pursuit now. Give it a finish line when you know it.`
			);
		} catch {
			toast.error("Couldn't make that a pursuit.");
		}
	}

	onMount(async () => {
		await auth.restore();
		if (!auth.isLoggedIn) {
			view = 'guest';
			return;
		}
		view = 'ready';
		try {
			profile = await loadProfile();
		} catch {
			/* the sections handle a missing profile below */
		}
	});
</script>

<main class="mx-auto max-w-2xl px-5 py-10 pb-28">
	{#if view === 'guest'}
		<div class="flex min-h-[60vh] flex-col items-center justify-center text-center">
			<Goal class="size-8 text-muted-foreground" />
			<h1 class="mt-3 font-display text-2xl font-semibold tracking-tight">Your goals</h1>
			<p class="mt-2 max-w-sm text-sm text-muted-foreground">
				Pursuits with a finish line, time that adds up to the life you want, and the small
				promises in between.
			</p>
			<Button class="mt-6" href="/login">Log in</Button>
		</div>
	{:else if view === 'ready'}
		<header class="mb-6 space-y-1">
			<h1 class="font-display text-3xl font-semibold tracking-tight">Goals</h1>
			<p class="text-sm text-muted-foreground">What you're tending.</p>
		</header>

		<Tabs.Root bind:value={tab.value} class="w-full">
			<Tabs.List class="grid w-full grid-cols-4">
				<Tabs.Trigger value="balance">Balance</Tabs.Trigger>
				<Tabs.Trigger value="pursuits">Pursuits</Tabs.Trigger>
				<Tabs.Trigger value="lists">Lists</Tabs.Trigger>
				<Tabs.Trigger value="todos">To-dos</Tabs.Trigger>
			</Tabs.List>

			<Tabs.Content value="balance" class="pt-4">
				{#if profile}
					<BalanceSection {profile} onProfileSaved={(p) => (profile = p)} />
				{:else}
					<div class="h-40 animate-pulse rounded-xl bg-muted"></div>
				{/if}
			</Tabs.Content>

			<Tabs.Content value="pursuits" class="pt-4">
				{#if profile}
					<PursuitsSection {profile} bind:pursuits bind:loaded={pursuitsLoaded} />
				{:else}
					<div class="h-40 animate-pulse rounded-xl bg-muted"></div>
				{/if}
			</Tabs.Content>

			<Tabs.Content value="lists" class="pt-4">
				<MediaListsSection {pursuitMediaIds} onPromote={promoteFromList} />
			</Tabs.Content>

			<Tabs.Content value="todos" class="pt-4">
				{#if profile}
					<PlateSection {profile} />
				{:else}
					<div class="h-40 animate-pulse rounded-xl bg-muted"></div>
				{/if}
			</Tabs.Content>
		</Tabs.Root>
	{/if}
</main>
