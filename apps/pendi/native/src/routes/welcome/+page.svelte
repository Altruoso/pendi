<script lang="ts">
	// Onboarding hub. Mobile: a simple login against the official instance,
	// with a tiny corner button for custom servers. Desktop: the same, plus a
	// QR panel the logged-in phone can scan to log this machine in.
	import { Credentials, type SignupRequest } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Button } from '@pendi/ui/button';
	import { Label } from '@pendi/ui/label';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { Server, Check, X } from '@lucide/svelte';
	import { DEFAULT_API_URL } from '$lib/api';
	import { conn } from '$lib/conn.svelte';
	import { makeAuthClient } from '$lib/auth-client';
	import { nativeFetch } from '$lib/native-fetch';
	import { IS_MOBILE } from '$lib/platform';
	import AccountForm from '@pendi/app-core/components/account-form';
	import DiscordButton from '@pendi/app-core/components/auth/discord-button';
	import GoogleButton from '@pendi/app-core/components/auth/google-button';
	import GithubButton from '@pendi/app-core/components/auth/github-button';
	import { auth } from '@pendi/app-core';
	import QrLinkPanel from '$lib/components/qr-link-panel.svelte';
	import { reconfigureApi } from '$lib/runtime';

	let signup = $state(false);
	let error = $state('');
	let discordBusy = $state(false);
	let googleBusy = $state(false);
	let githubBusy = $state(false);

	// Social sign-in opens the system browser; the pendi:// deep link finishes it
	// (handled in the root layout), so there's nothing to await back here.
	async function signInDiscord() {
		error = '';
		discordBusy = true;
		try {
			await auth.signInWithDiscord();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not start Discord sign-in.';
		} finally {
			// Native opens the system browser and returns (the deep link finishes
			// sign-in), so clear here — otherwise the button stays disabled forever.
			discordBusy = false;
		}
	}

	async function signInGoogle() {
		error = '';
		googleBusy = true;
		try {
			await auth.signInWithGoogle();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not start Google sign-in.';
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
			error = e instanceof Error ? e.message : 'Could not start GitHub sign-in.';
		} finally {
			githubBusy = false;
		}
	}

	// Only show the social buttons the server can actually complete.
	const showSocial = $derived(
		auth.socialProviders.google || auth.socialProviders.discord || auth.socialProviders.github
	);
	onMount(() => void auth.ensureSocialProviders());

	// ── Custom server (the tiny corner button) ────────────────────────────────
	let customOpen = $state(conn.loaded && conn.mode === 'custom' && conn.apiUrl !== DEFAULT_API_URL);
	let customUrl = $state(conn.apiUrl && conn.apiUrl !== DEFAULT_API_URL ? conn.apiUrl : '');
	let pingState = $state<'idle' | 'checking' | 'ok' | 'fail'>('idle');

	const activeMode = $derived<'hosted' | 'custom'>(
		customOpen && customUrl.trim() ? 'custom' : 'hosted'
	);
	const activeApiUrl = $derived(
		activeMode === 'custom' ? customUrl.trim().replace(/\/+$/, '') : DEFAULT_API_URL
	);

	async function checkConnection() {
		pingState = 'checking';
		try {
			const { PendiClient } = await import('@pendi/client');
			const ok = await new PendiClient({
				baseUrl: activeApiUrl,
				mode: 'self-hosted',
				fetch: await nativeFetch()
			}).ping();
			pingState = ok ? 'ok' : 'fail';
		} catch {
			pingState = 'fail';
		}
	}

	// ── Email/password ────────────────────────────────────────────────────────
	const form = superForm(defaults(zod4(Credentials)), {
		SPA: true,
		validators: zod4Client(Credentials),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			error = '';
			try {
				const authClient = makeAuthClient(activeApiUrl, await nativeFetch());
				const { error: err } = await authClient.signIn.email(f.data);
				if (err || !conn.token) throw new Error(err?.message ?? 'login failed');
				await conn.connectRemote(activeMode, activeApiUrl, conn.token);
				await reconfigureApi();
				// Adopt the user into the shared app-core auth store, else the root
				// layout guard sees auth.isLoggedIn === false and bounces back to
				// /welcome (the OAuth deep-link path does the same via completeOAuth).
				await auth.completeOAuth(conn.token);
				await goto('/');
			} catch {
				error = 'That email and password don’t match.';
			}
		}
	});
	const { form: formData, enhance, submitting } = form;

	async function onSignup(req: SignupRequest) {
		const authClient = makeAuthClient(activeApiUrl, await nativeFetch());
		const { error: err } = await authClient.signUp.email(req);
		if (err || !conn.token) throw new Error(err?.message ?? 'Could not create account');
		await conn.connectRemote(activeMode, activeApiUrl, conn.token);
		await reconfigureApi();
		await auth.completeOAuth(conn.token);
		await goto('/');
	}
</script>

<main class="grid min-h-[calc(100svh-env(safe-area-inset-top))] place-items-center px-5 py-10">
	<div class="w-full max-w-4xl">
		<div
			class="relative mx-auto grid w-full gap-10 rounded-2xl border bg-card p-6 shadow-sm sm:p-8 {IS_MOBILE
				? 'max-w-sm'
				: 'max-w-fit lg:grid-cols-[minmax(20rem,24rem)_auto]'}"
		>
			<!-- Login / signup -->
			<div class="w-full max-w-sm">
				<header class="mb-6 space-y-1">
					<p class="font-display text-lg font-semibold text-primary">Pendi</p>
					<h1 class="font-display text-2xl font-semibold tracking-tight">
						{signup ? 'Create your account' : 'Welcome.'}
					</h1>
					<p class="text-sm text-muted-foreground">
						{#if customOpen}
							Signing in to your own server.
						{:else}
							Log in to shape your days.
						{/if}
					</p>
				</header>

				{#if customOpen}
					<div class="mb-5 space-y-1.5 rounded-xl border bg-muted/40 p-3">
						<Label for="api-url" class="text-xs">Custom API URL</Label>
						<div class="flex gap-2">
							<Input
								id="api-url"
								bind:value={customUrl}
								placeholder="https://pendi.my-server.dev"
								oninput={() => (pingState = 'idle')}
							/>
							<Button
								type="button"
								variant="outline"
								size="sm"
								class="shrink-0"
								disabled={!customUrl.trim() || pingState === 'checking'}
								onclick={checkConnection}
							>
								{#if pingState === 'checking'}…{:else if pingState === 'ok'}<Check
										class="size-4 text-primary"
									/>{:else if pingState === 'fail'}<X
										class="size-4 text-destructive"
									/>{:else}Check{/if}
							</Button>
						</div>
						{#if pingState === 'fail'}
							<p class="text-xs text-destructive">Couldn't reach that server.</p>
						{/if}
					</div>
				{/if}

				{#if signup}
					<AccountForm submitLabel="Create account" onsubmit={onSignup} />
					<p class="mt-5 text-sm text-muted-foreground">
						Already have an account?
						<button
							type="button"
							class="text-primary underline-offset-4 hover:underline"
							onclick={() => (signup = false)}>Log in</button
						>
					</p>
				{:else}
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
									<Form.Label>Password</Form.Label>
									<Input {...props} type="password" bind:value={$formData.password} />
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
						<div class="my-5 flex items-center gap-3 text-xs text-muted-foreground">
							<span class="h-px flex-1 bg-border"></span>
							or
							<span class="h-px flex-1 bg-border"></span>
						</div>

						<div class="space-y-3">
							{#if auth.socialProviders.google}
								<GoogleButton loading={googleBusy} onclick={signInGoogle} />
							{/if}
							{#if auth.socialProviders.discord}
								<DiscordButton loading={discordBusy} onclick={signInDiscord} />
							{/if}
							{#if auth.socialProviders.github}
								<GithubButton loading={githubBusy} onclick={signInGithub} />
							{/if}
						</div>
					{/if}

					<p class="mt-5 text-sm text-muted-foreground">
						New to Pendi?
						<button
							type="button"
							class="text-primary underline-offset-4 hover:underline"
							onclick={() => (signup = true)}>Create an account</button
						>
					</p>
				{/if}
			</div>

			<!-- Desktop only: QR device link -->
			{#if !IS_MOBILE}
				<div class="hidden border-l pl-10 lg:flex lg:items-center">
					{#key activeApiUrl}
						<QrLinkPanel apiUrl={activeApiUrl} mode={activeMode} />
					{/key}
				</div>
			{/if}

			<!-- The tiny corner button -->
			<button
				type="button"
				class="absolute right-3 bottom-3 inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
				onclick={() => {
					customOpen = !customOpen;
					pingState = 'idle';
				}}
				title={customOpen ? 'Use the official Pendi server' : 'Connect to a custom API'}
			>
				<Server class="size-3" />
				{customOpen ? 'Official server' : 'Custom server'}
			</button>
		</div>

		<p class="mt-6 text-center text-sm text-muted-foreground">
			Or <a class="text-primary underline-offset-4 hover:underline" href="/welcome/local"
				>start local instead</a
			>
			— no account, on this device only.
		</p>
	</div>
</main>
