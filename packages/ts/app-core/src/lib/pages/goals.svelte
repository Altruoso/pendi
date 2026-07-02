<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { OnboardingProfile, type Pursuit, type TrackedMedia } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import * as Tabs from '@pendi/ui/tabs';
	import { Button } from '@pendi/ui/button';
	import { Check, Goal } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { auth, isLoggedInOrLocal } from '$lib/auth.svelte.js';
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

	// The Life tab autosaves. Every profile editor (commitments, amenities,
	// practices) writes into this one shared form; a debounced quiet save then
	// persists the whole profile after each change, so an add/edit just sticks with
	// no "Save" button to hunt for. `seededSnap` is the last-persisted shape: we
	// never save the initial seed or an unchanged form, and transient invalid
	// states are skipped silently (the fields surface their own inline errors).
	let autoState = $state<'idle' | 'saving' | 'saved'>('idle');
	let seededSnap: string | null = null;
	let inflight = false;
	let savedFlashTimer: ReturnType<typeof setTimeout> | undefined;

	async function autosave() {
		if (inflight) return;
		const r = await form.validateForm({ update: false });
		if (!r.valid) return;
		const data = $state.snapshot($formData) as OnboardingProfile;
		const snap = JSON.stringify(data);
		if (snap === seededSnap) return;
		inflight = true;
		autoState = 'saving';
		try {
			await saveProfile(data);
			profile = { ...data };
			seededSnap = snap;
			autoState = 'saved';
			clearTimeout(savedFlashTimer);
			savedFlashTimer = setTimeout(() => (autoState = 'idle'), 2000);
		} catch {
			autoState = 'idle';
			toast.error("Couldn't save just now. We'll keep trying.");
		} finally {
			inflight = false;
		}
	}

	// Debounced trigger: re-runs whenever the shared form changes; the 800ms window
	// coalesces a burst of edits (typing, toggles) into a single save. Gated on
	// `seededSnap` so it never fires for the initial profile seed.
	$effect(() => {
		const snap = JSON.stringify($state.snapshot($formData));
		if (seededSnap === null) return;
		if (snap === seededSnap) return;
		const t = setTimeout(() => void autosave(), 800);
		return () => clearTimeout(t);
	});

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
		// On-device has no session, but the Life tab (profile/world, pursuits,
		// rhythms) is fully local; server-bound sub-sections (watchlist, exam prep)
		// degrade on their own. So a local profile is "in", never a guest.
		if (!isLoggedInOrLocal()) {
			view = 'guest';
			return;
		}
		view = 'ready';
		try {
			const loaded = await loadProfile();
			profile = loaded;
			// Seed the shared edit form with the real profile (the My world +
			// recurring-practices editors are gated on `profile` so they never
			// render the empty schema defaults). Snapshot the seeded shape after the
			// reset settles so autosave treats it as the baseline, not a change.
			if (loaded) {
				form.reset({ data: loaded });
				await tick();
				seededSnap = JSON.stringify($state.snapshot($formData));
			}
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

			<!-- Quiet autosave feedback — the calm replacement for a Save button. -->
			<div class="mt-2 flex h-4 items-center justify-end" aria-live="polite">
				{#if tab.value !== 'reflect' && autoState !== 'idle'}
					<span class="flex items-center gap-1 text-xs text-muted-foreground">
						{#if autoState === 'saving'}
							Saving…
						{:else}
							<Check class="size-3" /> Saved
						{/if}
					</span>
				{/if}
			</div>

			<!-- My life: the standing shape of your world — the fixed week + what you
			     have, the rhythms you come back to, and your media library. -->
			<Tabs.Content value="mylife" class="pt-4">
				{#if profile}
					<div class="space-y-2">
						<WorldSection {form} />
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
					<div class="space-y-2">
						<PursuitsSection {profile} bind:pursuits bind:loaded={pursuitsLoaded} />
						<HobbiesSection {form} />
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
