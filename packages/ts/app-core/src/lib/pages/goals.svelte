<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { OnboardingProfile, type Pursuit, type TrackedMedia } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import * as Tabs from '@pendi/ui/tabs';
	import { Button } from '@pendi/ui/button';
	import { Goal } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';
	import { loadProfile, saveProfile } from '$lib/profile.js';
	import { useSyncedTab } from '$lib/use-synced-tab.svelte.js';
	import BalanceSection from '$lib/components/goals/balance-section.svelte';
	import PursuitsSection from '$lib/components/goals/pursuits-section.svelte';
	import RhythmsSection from '$lib/components/goals/rhythms-section.svelte';
	import HobbiesSection from '$lib/components/goals/hobbies-section.svelte';
	import MediaListsSection from '$lib/components/goals/media-lists-section.svelte';
	import WorldSection from '$lib/components/goals/world-section.svelte';

	// The Life hub — your world, and what you're tending within it (the inversion
	// fix: goals live INSIDE your life, not your life inside your goals).
	//   • My life      — the standing shape: commitments + amenities (WorldSection),
	//                     the rhythms you come back to, and your media library.
	//   • What I'm tending — the things you work toward: pursuits + recurring practices.
	//   • Reflect      — how the cycles landed (quotas + balance), an observation lens.
	let view = $state<'auth' | 'guest' | 'ready'>('auth');
	let profile = $state<OnboardingProfile | null>(null);

	const tab = useSyncedTab(['mylife', 'tending', 'reflect'] as const, 'mylife');

	// One profile form shared by the tabs that edit it (My world: commitments +
	// amenities; Pursuits: recurring practices). A single source of truth so
	// saving from either tab persists the whole profile without clobbering the
	// other's edits. Seeded once the profile loads.
	const form = superForm(defaults(zod4(OnboardingProfile)), {
		SPA: true,
		resetForm: false,
		dataType: 'json',
		validators: zod4Client(OnboardingProfile)
	});
	const { form: formData } = form;
	let saving = $state(false);

	async function persistProfile() {
		saving = true;
		try {
			const r = await form.validateForm({ update: true });
			if (!r.valid) {
				toast.error('Please fix the highlighted fields.');
				return;
			}
			await saveProfile($formData);
			profile = { ...$formData };
			toast.success('Saved');
		} catch {
			toast.error("Couldn't save just now — try again.");
		} finally {
			saving = false;
		}
	}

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
			tab.value = 'tending';
			const pct =
				p.progress.total != null ? Math.round((p.progress.current / p.progress.total) * 100) : null;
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
			const loaded = await loadProfile();
			profile = loaded;
			// Seed the shared edit form with the real profile (the My world +
			// recurring-practices editors are gated on `profile` so they never
			// render the empty schema defaults).
			if (loaded) form.reset({ data: loaded });
		} catch {
			/* the sections handle a missing profile below */
		}
	});
</script>

<main class="mx-auto max-w-2xl px-5 py-10 pb-28">
	{#if view === 'guest'}
		<div class="flex min-h-[60vh] flex-col items-center justify-center text-center">
			<Goal class="size-8 text-muted-foreground" />
			<h1 class="mt-3 font-display text-2xl font-semibold tracking-tight">Your life</h1>
			<p class="mt-2 max-w-sm text-sm text-muted-foreground">
				The shape of your world — what you have, what you keep coming back to — and the pursuits and
				practices you're tending within it.
			</p>
			<Button class="mt-6" href="/login">Log in</Button>
		</div>
	{:else if view === 'ready'}
		<header class="mb-6 space-y-1">
			<h1 class="font-display text-3xl font-semibold tracking-tight">Life</h1>
			<p class="text-sm text-muted-foreground">Your world, and what you're tending within it.</p>
		</header>

		<Tabs.Root bind:value={tab.value} class="w-full">
			<Tabs.List class="grid w-full grid-cols-3">
				<Tabs.Trigger value="mylife">My life</Tabs.Trigger>
				<Tabs.Trigger value="tending">What I'm tending</Tabs.Trigger>
				<Tabs.Trigger value="reflect">Reflect</Tabs.Trigger>
			</Tabs.List>

			<!-- My life: the standing shape of your world — the fixed week + what you
			     have, the rhythms you come back to, and your media library. -->
			<Tabs.Content value="mylife" class="pt-4">
				{#if profile}
					<div class="space-y-10">
						<WorldSection {form} {saving} onsave={persistProfile} />
						<RhythmsSection {profile} />
						<MediaListsSection {pursuitMediaIds} onPromote={promoteFromList} />
					</div>
				{:else}
					<div class="h-40 animate-pulse rounded-xl bg-muted"></div>
				{/if}
			</Tabs.Content>

			<!-- What I'm tending: the things you work toward, nested inside your life. -->
			<Tabs.Content value="tending" class="pt-4">
				{#if profile}
					<div class="space-y-10">
						<PursuitsSection {profile} bind:pursuits bind:loaded={pursuitsLoaded} />
						<HobbiesSection {form} {saving} onsave={persistProfile} />
					</div>
				{:else}
					<div class="h-40 animate-pulse rounded-xl bg-muted"></div>
				{/if}
			</Tabs.Content>

			<!-- Reflect: how the cycles landed — observation, never a verdict. -->
			<Tabs.Content value="reflect" class="pt-4">
				{#if profile}
					<BalanceSection {profile} onProfileSaved={(p) => (profile = p)} />
				{:else}
					<div class="h-40 animate-pulse rounded-xl bg-muted"></div>
				{/if}
			</Tabs.Content>
		</Tabs.Root>
	{/if}
</main>
