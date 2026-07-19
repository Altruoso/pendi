<script lang="ts">
	import { ListChecks } from '@lucide/svelte';
	import type { OnboardingProfile } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { auth, isLoggedInOrLocal } from '$lib/auth.svelte.js';
	import { loadProfile } from '$lib/profile.js';
	import BackButton from '$lib/components/back-button.svelte';
	import PlateSection from '$lib/components/goals/plate-section.svelte';

	// The plate — errands, promises to yourself, and reminders. Reached from the
	// account sheet alongside Reminders and Reader (it's a utility surface, not
	// part of the aspirational Goals view).
	//
	// The whole load is one promise: restore the session, then (if signed in) pull
	// the profile. A missing profile is non-fatal — folded to null so PlateSection
	// shows its own skeleton — so this never rejects and needs no {:catch}.
	type Plate = { kind: 'guest' } | { kind: 'ready'; profile: OnboardingProfile | null };
	async function loadPlate(): Promise<Plate> {
		try {
			await auth.restore();
		} catch {
			/* offline — fall through; an unrestored session reads as guest */
		}
		// On-device has no session (isLoggedIn is false) but todos/reminders run
		// fully locally, so treat a local profile as "in" — never a guest state.
		if (!isLoggedInOrLocal()) return { kind: 'guest' };
		return { kind: 'ready', profile: await loadProfile().catch(() => null) };
	}
	const plate = loadPlate();
</script>

<main class="mx-auto max-w-2xl px-5 py-10 pb-28">
	{#await plate then state}
		{#if state.kind === 'guest'}
			<div class="flex min-h-[60vh] flex-col items-center justify-center text-center">
				<ListChecks class="size-8 text-muted-foreground" />
				<h1 class="mt-3 font-display text-2xl font-semibold tracking-tight">Your plate</h1>
				<p class="mt-2 max-w-sm text-sm text-muted-foreground">
					The small promises and errands in between — your to-dos and reminders, in one place.
				</p>
				<Button class="mt-6" href="/login">Log in</Button>
			</div>
		{:else}
			<header class="mb-6">
				<!-- Reached from the account menu, so give it a way back out. -->
				<BackButton fallback="/" text="Back" class="mb-2 -ml-2" />
				<div class="space-y-1">
					<h1 class="font-display text-3xl font-semibold tracking-tight">To-dos</h1>
					<p class="text-sm text-muted-foreground">
						Your plate — errands, promises, and reminders.
					</p>
				</div>
			</header>
			{#if state.profile}
				<PlateSection profile={state.profile} />
			{:else}
				<div class="h-40 animate-pulse rounded-xl bg-muted"></div>
			{/if}
		{/if}
	{/await}
</main>
