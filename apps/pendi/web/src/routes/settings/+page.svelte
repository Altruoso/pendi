<script lang="ts">
	import type { OnboardingProfile } from '@pendi/types';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import ProfileForm from '$lib/components/profile-form.svelte';
	import { auth } from '$lib/auth.svelte';
	import { loadProfile, saveProfile } from '$lib/profile';

	type View = 'loading' | 'guest' | 'ready';
	let view = $state<View>('loading');
	let profile = $state<OnboardingProfile | null>(null);

	onMount(async () => {
		await auth.restore();
		if (!auth.isLoggedIn) {
			view = 'guest';
			return;
		}
		try {
			profile = await loadProfile();
		} catch {
			toast.error("Couldn't reach Pendi. Check your connection.");
		}
		view = 'ready';
	});

	async function handle(updated: OnboardingProfile) {
		await saveProfile(updated);
		profile = updated;
		toast.success('Saved');
	}

	async function logout() {
		await auth.logout();
		void goto('/');
	}
</script>

<main class="mx-auto max-w-2xl px-5 py-12 pb-28">
	{#if view === 'guest'}
		<div class="rounded-xl border border-dashed p-8 text-center">
			<p class="font-medium">Please log in to manage your settings.</p>
			<Button class="mt-4" href="/login">Log in</Button>
		</div>
	{:else if view === 'loading'}
		<div class="space-y-4">
			<div class="h-9 animate-pulse rounded-md bg-muted"></div>
			<div class="h-9 animate-pulse rounded-md bg-muted"></div>
		</div>
	{:else}
		<header class="mb-8 flex items-start justify-between">
			<div class="space-y-1">
				<h1 class="font-display text-3xl font-semibold tracking-tight">Settings</h1>
				<p class="text-muted-foreground">
					Signed in as {auth.user?.email}.
				</p>
			</div>
			<Button variant="ghost" size="sm" onclick={logout}>Log out</Button>
		</header>
		<ProfileForm initial={profile} submitLabel="Save changes" onsubmit={handle} />
	{/if}
</main>
