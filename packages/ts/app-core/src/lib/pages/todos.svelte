<script lang="ts">
	import { onMount } from 'svelte';
	import { ListChecks } from '@lucide/svelte';
	import type { OnboardingProfile } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { auth } from '$lib/auth.svelte.js';
	import { loadProfile } from '$lib/profile.js';
	import PlateSection from '$lib/components/goals/plate-section.svelte';

	// The plate — errands, promises to yourself, and reminders. Reached from the
	// account sheet alongside Reminders and Reader (it's a utility surface, not
	// part of the aspirational Goals view).
	let view = $state<'auth' | 'guest' | 'ready'>('auth');
	let profile = $state<OnboardingProfile | null>(null);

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
			/* PlateSection handles a missing profile */
		}
	});
</script>

<main class="mx-auto max-w-2xl px-5 py-10 pb-28">
	{#if view === 'guest'}
		<div class="flex min-h-[60vh] flex-col items-center justify-center text-center">
			<ListChecks class="size-8 text-muted-foreground" />
			<h1 class="mt-3 font-display text-2xl font-semibold tracking-tight">Your plate</h1>
			<p class="mt-2 max-w-sm text-sm text-muted-foreground">
				The small promises and errands in between — your to-dos and reminders, in one place.
			</p>
			<Button class="mt-6" href="/login">Log in</Button>
		</div>
	{:else if view === 'ready'}
		<header class="mb-6 space-y-1">
			<h1 class="font-display text-3xl font-semibold tracking-tight">To-dos</h1>
			<p class="text-sm text-muted-foreground">Your plate — errands, promises, and reminders.</p>
		</header>
		{#if profile}
			<PlateSection {profile} />
		{:else}
			<div class="h-40 animate-pulse rounded-xl bg-muted"></div>
		{/if}
	{/if}
</main>
