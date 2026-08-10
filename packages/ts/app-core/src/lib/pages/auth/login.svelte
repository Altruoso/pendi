<script lang="ts">
	import { Credentials } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { auth } from '$lib/auth.svelte.js';
	import { errorMessage } from '$lib/error-message.js';
	import { PROVIDER_ERROR } from '$lib/account-copy.js';
	import DiscordButton from '$lib/components/auth/discord-button.svelte';
	import GoogleButton from '$lib/components/auth/google-button.svelte';
	import GithubButton from '$lib/components/auth/github-button.svelte';
	import AppleButton from '$lib/components/auth/apple-button.svelte';

	let error = $state('');
	// Arriving from a successful password reset (/reset navigates here with
	// ?reset=1) — greet the save instead of a silent landing.
	const resetDone = $derived(page.url.searchParams.get('reset') === '1');
	// Arriving straight off the verification link (the email lands here with
	// ?verified=1) — very often on a different device than the one mid-setup.
	const justVerified = $derived(page.url.searchParams.get('verified') === '1');
	let discordBusy = $state(false);
	let googleBusy = $state(false);
	let githubBusy = $state(false);
	let appleBusy = $state(false);

	// Only show the social buttons the server can actually complete.
	const showSocial = $derived(
		auth.socialProviders.google ||
			auth.socialProviders.discord ||
			auth.socialProviders.github ||
			auth.socialProviders.apple
	);
	onMount(() => void auth.ensureSocialProviders());

	// Social providers are available only when the server has them configured; the
	// auth client exposes the methods regardless, so we just try and surface any
	// failure (PROVIDER_NOT_FOUND → a friendly "not available" message).
	//
	// These four catches read the reason through `errorMessage`, which the
	// email/password branch below deliberately does NOT: nothing has named an
	// account yet here. The flow fails while we are still asking the auth client
	// for a consent-screen URL, before any email is typed and before the provider
	// is contacted, so there is no "does this account exist" for a reason to give
	// away. What a raw `e.message` DID give away is machine text — a status
	// phrase, a route, a proxy's interstitial — and that is what stops here.
	async function signInDiscord() {
		error = '';
		discordBusy = true;
		try {
			// Web navigates the tab to Discord; native opens the system browser.
			await auth.signInWithDiscord();
		} catch (e) {
			error = errorMessage(e, PROVIDER_ERROR.signIn('Discord'));
		} finally {
			discordBusy = false;
		}
	}

	async function signInGoogle() {
		error = '';
		googleBusy = true;
		try {
			await auth.signInWithGoogle();
		} catch (e) {
			error = errorMessage(e, PROVIDER_ERROR.signIn('Google'));
		} finally {
			googleBusy = false;
		}
	}

	async function signInGithub() {
		error = '';
		githubBusy = true;
		try {
			await auth.signInWithGitHub();
		} catch (e) {
			error = errorMessage(e, PROVIDER_ERROR.signIn('GitHub'));
		} finally {
			githubBusy = false;
		}
	}

	async function signInApple() {
		error = '';
		appleBusy = true;
		try {
			await auth.signInWithApple();
		} catch (e) {
			error = errorMessage(e, PROVIDER_ERROR.signIn('Apple'));
		} finally {
			appleBusy = false;
		}
	}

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
						? 'Please verify your email. We just sent you a fresh link.'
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

	{#if resetDone}
		<p class="mb-4 rounded-lg border bg-muted/40 px-3 py-2 text-sm" role="status">
			Password saved. Log in with it now.
		</p>
	{/if}

	{#if justVerified}
		<!-- Landed here by opening the verification link. Often that's a PHONE,
		     while the setup being built sits on a laptop that is already picking
		     this up on its own. Say so: without it people log in here, find no
		     profile, and start a second empty onboarding whose finish would
		     overwrite the setup waiting on the other device. -->
		<p class="mb-4 rounded-lg border bg-muted/40 px-3 py-2 text-sm" role="status">
			Email verified. If you were setting Pendi up on another device, head back to it and it will
			carry on from here. Otherwise log in below.
		</p>
	{/if}

	<form method="POST" use:enhance class="space-y-4">
		<Form.Field {form} name="email">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Email</Form.Label>
					<Input
						{...props}
						type="email"
						autocomplete="email"
						inputmode="email"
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
					<Input
						{...props}
						type="password"
						autocomplete="current-password"
						bind:value={$formData.password}
					/>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>

		<Form.Field {form} name="rememberMe">
			<Form.Control>
				{#snippet children({ props })}
					<div class="flex items-center gap-2.5">
						<Checkbox {...props} bind:checked={$formData.rememberMe} />
						<Form.Label class="font-normal">Keep me signed in</Form.Label>
					</div>
				{/snippet}
			</Form.Control>
		</Form.Field>

		{#if error}
			<p class="text-sm text-destructive">{error}</p>
		{/if}

		<Form.Button disabled={$submitting} class="w-full">
			{$submitting ? 'Logging in…' : 'Log in'}
		</Form.Button>
	</form>

	{#if showSocial}
		<div class="my-6 flex items-center gap-3 text-xs text-muted-foreground">
			<span class="h-px flex-1 bg-border"></span>
			or
			<span class="h-px flex-1 bg-border"></span>
		</div>

		<!-- Phones get a crisp row of round provider logos; sm+ keeps the stacked
		     full-width "Continue with …" buttons. -->
		<div
			class="flex flex-wrap items-center justify-center gap-4 sm:flex-col sm:items-stretch sm:gap-3"
		>
			<!-- Apple first: its review guidelines ask that Sign in with Apple is
			     never less prominent than the other sign-in options. -->
			{#if auth.socialProviders.apple}
				<AppleButton iconOnMobile loading={appleBusy} onclick={signInApple} />
			{/if}
			{#if auth.socialProviders.google}
				<GoogleButton iconOnMobile loading={googleBusy} onclick={signInGoogle} />
			{/if}
			{#if auth.socialProviders.discord}
				<DiscordButton iconOnMobile loading={discordBusy} onclick={signInDiscord} />
			{/if}
			{#if auth.socialProviders.github}
				<GithubButton iconOnMobile loading={githubBusy} onclick={signInGithub} />
			{/if}
		</div>
	{/if}

	<p class="mt-6 text-center text-sm text-muted-foreground">
		New to Pendi? <a
			class="text-primary underline-offset-4 hover:underline"
			href={resolve('/onboarding')}>Start your first day</a
		>
	</p>
</main>
