<script lang="ts">
	import type { OnboardingProfile } from '@pendi/types';
	import { goto } from '$app/navigation';
	import ProfileForm from '$lib/components/profile-form.svelte';
	import { saveProfile } from '$lib/profile';

	async function handle(profile: OnboardingProfile) {
		await saveProfile(profile);
		await goto('/');
	}
</script>

<main class="mx-auto max-w-2xl px-5 py-12">
	<header class="mb-8 space-y-2">
		<p class="text-sm text-muted-foreground">Welcome to Pendi.</p>
		<h1 class="font-display text-3xl font-semibold tracking-tight">Let's get to know your days.</h1>
		<p class="text-muted-foreground">
			A few gentle questions so Pendi can shape a day that fits you. Nothing here is fixed — you can
			change it any time.
		</p>
	</header>

	<ProfileForm submitLabel="Start my first day" onsubmit={handle} />
</main>
