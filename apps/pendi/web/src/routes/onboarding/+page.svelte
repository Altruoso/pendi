<script lang="ts">
	import type { OnboardingProfile, SignupRequest } from '@pendi/types';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { cn } from '@pendi/ui';
	import AccountForm from '$lib/components/account-form.svelte';
	import ProfileForm from '$lib/components/profile-form.svelte';
	import { auth } from '$lib/auth.svelte';
	import { saveProfile } from '$lib/profile';

	let step = $state(1);

	onMount(async () => {
		await auth.restore();
		// Already signed in (e.g. finishing setup) → skip straight to the profile step.
		if (auth.isLoggedIn) step = 2;
	});

	async function onAccount(req: SignupRequest) {
		await auth.signup(req); // throws (e.g. email taken) → surfaced by AccountForm
		step = 2;
	}
	async function onProfile(profile: OnboardingProfile) {
		await saveProfile(profile);
		await goto('/');
	}

	const steps = ['Account', 'Your days'];
</script>

<main class="mx-auto max-w-2xl px-5 py-12">
	<header class="mb-8 space-y-3">
		<div class="flex items-center gap-2">
			{#each steps as label, i (label)}
				{@const n = i + 1}
				<div class="flex items-center gap-2">
					<span
						class={cn(
							'flex size-6 items-center justify-center rounded-full text-xs font-medium',
							n <= step ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
						)}
					>
						{n}
					</span>
					<span class={cn('text-sm', n === step ? 'font-medium' : 'text-muted-foreground')}>
						{label}
					</span>
				</div>
				{#if i < steps.length - 1}
					<span class="h-px w-6 bg-border"></span>
				{/if}
			{/each}
		</div>

		{#if step === 1}
			<h1 class="font-display text-3xl font-semibold tracking-tight">Create your account</h1>
			<p class="text-muted-foreground">
				Pendi keeps your days in sync across sessions, so you'll need an account to start.
			</p>
		{:else}
			<h1 class="font-display text-3xl font-semibold tracking-tight">
				Let's get to know your days.
			</h1>
			<p class="text-muted-foreground">
				A few gentle questions so Pendi can shape a day that fits you. Change anything later.
			</p>
		{/if}
	</header>

	{#if step === 1}
		<AccountForm submitLabel="Create account & continue" onsubmit={onAccount} />
		<p class="mt-6 text-sm text-muted-foreground">
			Already have an account?
			<a class="text-primary underline-offset-4 hover:underline" href="/login">Log in</a>
		</p>
	{:else}
		<ProfileForm submitLabel="Finish setup" onsubmit={onProfile} />
	{/if}
</main>
