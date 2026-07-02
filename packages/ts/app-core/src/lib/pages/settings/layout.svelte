<script lang="ts">
	import type { OnboardingProfile } from '@pendi/types';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import { ChevronLeft } from '@lucide/svelte';
	import { auth, isLoggedInOrLocal } from '$lib/auth.svelte.js';
	import { runtime } from '$lib/runtime.js';
	import { loadProfile, saveProfile } from '$lib/profile.js';
	import { setSettingsCtx } from '$lib/components/settings/context.js';

	let { children } = $props();

	type View = 'loading' | 'guest' | 'ready';
	let view = $state<View>('loading');
	let profile = $state<OnboardingProfile | null>(null);

	onMount(async () => {
		await auth.restore();
		// On-device profiles have no account session but settings (profile, device
		// lock, on-device keys) all work locally — server-bound subpages self-degrade.
		if (!isLoggedInOrLocal()) {
			view = 'guest';
			return;
		}
		try {
			profile = await loadProfile();
			view = 'ready';
		} catch {
			toast.error(
				runtime.mode() === 'on-device'
					? "Couldn't open your on-device data."
					: "Couldn't reach Pendi. Check your connection."
			);
			view = 'ready';
		}
	});

	async function save(updated: OnboardingProfile) {
		await saveProfile(updated);
		profile = updated;
		toast.success('Saved');
	}

	setSettingsCtx({
		get profile() {
			return profile!;
		},
		save
	});

	const isHub = $derived(page.url.pathname.replace(/\/$/, '') === '/settings');
</script>

<main
	class="mx-auto max-w-2xl px-5 py-12 pb-[max(7rem,calc(var(--sysnav-inset-bottom,env(safe-area-inset-bottom))+2rem))]"
>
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
	{:else if profile}
		{#if !isHub}
			<Button
				variant="ghost"
				size="sm"
				class="mb-4 -ml-2"
				onclick={() => goto(resolve('/settings'))}
			>
				<ChevronLeft class="mr-1 size-4" /> Settings
			</Button>
		{/if}
		{@render children()}
	{:else}
		<div class="rounded-xl border border-dashed p-8 text-center">
			<p class="font-medium">We couldn't load your profile.</p>
			<Button class="mt-4" onclick={() => location.reload()}>Try again</Button>
		</div>
	{/if}
</main>
