<script lang="ts">
	import { Credentials } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { auth } from '$lib/auth.svelte.js';
	import DiscordButton from '$lib/components/auth/discord-button.svelte';

	let error = $state('');
	let discordBusy = $state(false);

	// Discord is available only when the server has it configured; the auth client
	// exposes the method regardless, so we just try and surface any failure.
	async function signInDiscord() {
		error = '';
		discordBusy = true;
		try {
			// Web navigates the tab to Discord; native opens the system browser.
			await auth.signInWithDiscord();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not start Discord sign-in.';
			discordBusy = false;
		}
	}

	// A failed OAuth round-trip bounces back here with ?error=discord.
	const oauthError = $derived(
		page.url.searchParams.get('error') === 'discord'
			? 'Discord sign-in didn’t finish. Try again, or use your email and password.'
			: ''
	);

	const form = superForm(defaults(zod4(Credentials)), {
		SPA: true,
		// Keep what the user typed — never snap back to the seed, even on a
		// failed save (superforms SPA resets to defaults otherwise).
		resetForm: false,
		validators: zod4Client(Credentials),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			error = '';
			try {
				await auth.login(f.data);
				await goto(resolve('/'));
			} catch (e) {
				const { status, code } = e as { status?: number; code?: string };
				// Distinguish: unverified email → verify prompt; rejected credentials
				// (401/403) → password message; anything else (404, 5xx, or a thrown
				// fetch error with no status) → server unreachable.
				error =
					code === 'EMAIL_NOT_VERIFIED'
						? 'Please verify your email — we just sent you a fresh link.'
						: status === 401 || status === 403
							? 'That email and password don’t match.'
							: 'Couldn’t reach the server. Check your connection and try again.';
			}
		}
	});
	const { form: formData, enhance, submitting } = form;
</script>

<main class="mx-auto max-w-sm px-5 py-16">
	<header class="mb-8 space-y-1">
		<h1 class="font-display text-3xl font-semibold tracking-tight">Welcome back.</h1>
		<p class="text-muted-foreground">Log in to pick up your day.</p>
	</header>

	<form method="POST" use:enhance class="space-y-4">
		<Form.Field {form} name="email">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Email</Form.Label>
					<Input
						{...props}
						type="email"
						bind:value={$formData.email}
						placeholder="you@example.com"
					/>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>

		<Form.Field {form} name="password">
			<Form.Control>
				{#snippet children({ props })}
					<div class="flex items-center justify-between">
						<Form.Label>Password</Form.Label>
						<a
							class="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
							href={resolve('/forgot-password')}>Forgot password?</a
						>
					</div>
					<Input {...props} type="password" bind:value={$formData.password} />
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>

		{#if error}
			<p class="text-sm text-destructive">{error}</p>
		{/if}

		<Form.Button disabled={$submitting} class="w-full">
			{$submitting ? 'Logging in…' : 'Log in'}
		</Form.Button>
	</form>

	<div class="my-6 flex items-center gap-3 text-xs text-muted-foreground">
		<span class="h-px flex-1 bg-border"></span>
		or
		<span class="h-px flex-1 bg-border"></span>
	</div>

	<DiscordButton loading={discordBusy} onclick={signInDiscord} />

	{#if oauthError}
		<p class="mt-3 text-center text-sm text-destructive">{oauthError}</p>
	{/if}

	<p class="mt-6 text-center text-sm text-muted-foreground">
		New to Pendi? <a
			class="text-primary underline-offset-4 hover:underline"
			href={resolve('/onboarding')}>Create an account</a
		>
	</p>
</main>
