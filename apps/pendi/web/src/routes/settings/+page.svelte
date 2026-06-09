<script lang="ts">
	import type { OnboardingProfile } from '@pendi/types';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import ProfileForm from '$lib/components/profile-form.svelte';
	import { loadProfile, saveProfile } from '$lib/profile';

	let profile = $state<OnboardingProfile | null>(null);
	let ready = $state(false);

	onMount(async () => {
		try {
			profile = await loadProfile();
		} catch {
			toast.error("Couldn't reach Pendi. Check your connection.");
			ready = true;
			return;
		}
		ready = true;
		if (!profile) await goto('/onboarding');
	});

	async function handle(updated: OnboardingProfile) {
		await saveProfile(updated);
		profile = updated;
		toast.success('Saved');
	}
</script>

<main class="mx-auto max-w-2xl px-5 py-12 pb-28">
	<header class="mb-8 space-y-1">
		<h1 class="font-display text-3xl font-semibold tracking-tight">Settings</h1>
		<p class="text-muted-foreground">Update what you have, where you are, and what you love.</p>
	</header>

	{#if !ready}
		<div class="space-y-4">
			<div class="h-9 animate-pulse rounded-md bg-muted"></div>
			<div class="h-9 animate-pulse rounded-md bg-muted"></div>
		</div>
	{:else if profile}
		<ProfileForm initial={profile} submitLabel="Save changes" onsubmit={handle} />
	{/if}
</main>
