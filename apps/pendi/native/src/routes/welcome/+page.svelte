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
	import { Server, Check, X, HardDrive, ArrowRight, ArrowLeft } from '@lucide/svelte';
	import { DEFAULT_API_URL } from '$lib/api';
	import { conn } from '$lib/conn.svelte';
	import { makeAuthClient } from '$lib/auth-client';
	import { nativeFetch } from '$lib/native-fetch';
	import { IS_MOBILE } from '$lib/platform';
	import { LOCAL_MODE_ENABLED } from '$lib/local-mode';
	import AccountForm from '@pendi/app-core/components/account-form';
	import WelcomeFrontDoor from '@pendi/app-core/components/welcome/welcome-front-door';
	import type { KitName } from '@pendi/ui/illustration-kit';
	import DiscordButton from '@pendi/app-core/components/auth/discord-button';
	import GoogleButton from '@pendi/app-core/components/auth/google-button';
	import GithubButton from '@pendi/app-core/components/auth/github-button';
	import AppleButton from '@pendi/app-core/components/auth/apple-button';
	import { auth, api } from '@pendi/app-core';
	import QrLinkPanel from '$lib/components/qr-link-panel.svelte';
	import { reconfigureApi } from '$lib/runtime';

	let signup = $state(false);
	let error = $state('');
	// The front door shows ONLY the demo + Get started / Log in (exactly like
	// web); the account card appears once the visitor picks a path. Anyone
	// resuming or mid-flow (local profile, custom server, inbox screen) skips
	// straight to their options.
	let accountOpen = $state(false);
	let discordBusy = $state(false);
	let googleBusy = $state(false);
	let githubBusy = $state(false);
	let appleBusy = $state(false);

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

	async function signInApple() {
		error = '';
		appleBusy = true;
		try {
			await auth.signInWithApple();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not start Apple sign-in.';
		} finally {
			appleBusy = false;
		}
	}

	// Only show the social buttons the server can actually complete.
	const showSocial = $derived(
		auth.socialProviders.google ||
			auth.socialProviders.discord ||
			auth.socialProviders.github ||
			auth.socialProviders.apple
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
				if ((err as { code?: string } | null)?.code === 'EMAIL_NOT_VERIFIED') {
					// Not a wrong password: the blocked sign-in re-sent the link.
					error = 'Please verify your email first. We just sent you a fresh link.';
					return;
				}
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

	// Verification-required signups (production default) return NO session: the
	// account exists and the link is on its way, so gate on the inbox screen -
	// never a thrown "Could not create account" for an account that WAS created.
	let verifyEmailAddr = $state('');
	let resending = $state(false);
	let resent = $state(false);
	async function onSignup(req: SignupRequest) {
		const authClient = makeAuthClient(activeApiUrl, await nativeFetch());
		const { data, error: err } = await authClient.signUp.email(req);
		if (err) throw new Error(err.message ?? 'Could not create account');
		if (!conn.token) {
			if (data?.user) {
				verifyEmailAddr = req.email;
				return;
			}
			throw new Error('Could not create account');
		}
		await conn.connectRemote(activeMode, activeApiUrl, conn.token);
		await reconfigureApi();
		await auth.completeOAuth(conn.token);
		await goto('/');
	}
	async function resendVerification() {
		resending = true;
		resent = false;
		try {
			const authClient = makeAuthClient(activeApiUrl, await nativeFetch());
			await authClient.sendVerificationEmail({ email: verifyEmailAddr, callbackURL: '/' });
			resent = true;
		} catch {
			error = "Couldn't send it just now. Please try again.";
		} finally {
			resending = false;
		}
	}

	// ── Resume a local profile ────────────────────────────────────────────────
	// A local profile already lives on this device (someone set one up, maybe
	// signed into a hosted account later, then logged out — logout keeps the
	// embedded db). Offer to walk straight back into it instead of re-running setup.
	const canResumeLocal = $derived(LOCAL_MODE_ENABLED && conn.loaded && conn.hasLocalProfile);
	async function resumeLocalProfile() {
		await conn.resumeLocal();
		await reconfigureApi();
		await goto('/');
	}

	// Which artwork the splash draws is a server setting. Native has more ways for
	// that call to go nowhere than web does — a custom server may not implement the
	// route, the host may simply be unreachable, and an on-device profile answers
	// with an empty config because it has no admin console to have set one — so
	// every one of them folds to the default kit rather than blocking the door.
	let kit = $state<KitName>('retro-warm');
	let kitLoading = $state(true);
	onMount(async () => {
		try {
			const brand = await Promise.race([
				api.getBrandConfig(),
				new Promise<null>((r) => setTimeout(() => r(null), 1200))
			]);
			if (brand?.welcomeKit) kit = brand.welcomeKit;
		} catch {
			// Default kit.
		} finally {
			kitLoading = false;
		}
	});

	// The hero owns the first screen; every non-fresh state jumps to the card.
	const heroVisible = $derived(!accountOpen && !canResumeLocal && !customOpen && !verifyEmailAddr);
	function backToIntro() {
		accountOpen = false;
		signup = false;
		customOpen = false;
		pingState = 'idle';
	}
</script>

{#if heroVisible}
	<!-- First open: the product before any form (the demo shows a real
	     engine-built day and the chat filling a library), exactly the web
	     front door. "Get started" opens the account card in signup, so the
	     walk stays demo → sign up → onboarding on native (the hosted profile
	     wizard needs an account); returning people take the login link. -->
	<WelcomeFrontDoor
		{kit}
		loading={kitLoading}
		class="pt-[calc(var(--safe-area-inset-top,env(safe-area-inset-top))+2.5rem)]"
		heroClass="pb-[calc(var(--safe-area-inset-bottom,env(safe-area-inset-bottom))+2.5rem)]"
	>
		{#snippet footer()}
			<Button
				size="lg"
				class="w-full"
				onclick={() => {
					signup = true;
					accountOpen = true;
				}}
			>
				Get started <ArrowRight class="ml-1 size-4" />
			</Button>
			<p class="text-sm text-muted-foreground">
				Already have an account?
				<button
					type="button"
					class="text-primary underline-offset-4 hover:underline"
					onclick={() => (accountOpen = true)}>Log in</button
				>
			</p>
		{/snippet}
	</WelcomeFrontDoor>
{:else}
	<main
		class="flex min-h-[100svh] flex-col px-5 pt-[calc(var(--safe-area-inset-top,env(safe-area-inset-top))+2.5rem)] pb-[calc(var(--safe-area-inset-bottom,env(safe-area-inset-bottom))+2.5rem)]"
	>
		<div class="mx-auto my-auto w-full max-w-4xl">
			<div
				class="relative mx-auto grid w-full gap-10 rounded-2xl border bg-card p-6 shadow-sm sm:p-8 {IS_MOBILE
					? 'max-w-sm'
					: 'max-w-fit lg:grid-cols-[minmax(20rem,24rem)_auto]'}"
			>
				<!-- Login / signup -->
				<div class="w-full max-w-sm">
					{#if !canResumeLocal && !verifyEmailAddr}
						<!-- The hero is one tap behind; without browser chrome the page
					     itself must offer the way back. -->
						<button
							type="button"
							class="mb-3 -ml-2 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
							onclick={backToIntro}
						>
							<ArrowLeft class="size-4" /> Back
						</button>
					{/if}
					<header class="mb-7 space-y-1.5">
						<p class="font-display text-lg font-semibold text-primary">Pendi</p>
						<h1 class="font-display text-2xl font-semibold tracking-tight">
							{signup ? 'Create your account' : canResumeLocal ? 'Welcome back.' : 'Welcome.'}
						</h1>
						<p class="text-sm text-muted-foreground">
							{#if customOpen}
								Signing in to your own server.
							{:else if signup}
								A few details and your days are yours to shape.
							{:else}
								Log in to shape your days.
							{/if}
						</p>
					</header>

					{#if canResumeLocal && !signup && !customOpen}
						<!-- Fast path back into the on-device profile (logout keeps the db). -->
						<button
							type="button"
							onclick={resumeLocalProfile}
							class="group mb-5 flex w-full items-center gap-3 rounded-xl border bg-muted/40 p-3.5 text-left transition-colors hover:bg-muted"
						>
							<span
								class="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"
							>
								<HardDrive class="size-4" />
							</span>
							<span class="min-w-0 flex-1">
								<span class="block truncate text-sm font-medium">
									Continue as {conn.localProfileName ?? 'your local profile'}
								</span>
								<span class="block text-xs text-muted-foreground">
									Your local profile on this device
								</span>
							</span>
							<ArrowRight
								class="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
							/>
						</button>
						<div class="mb-5 flex items-center gap-3 text-xs text-muted-foreground">
							<span class="h-px flex-1 bg-border"></span>
							or sign in
							<span class="h-px flex-1 bg-border"></span>
						</div>
					{/if}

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

					{#if verifyEmailAddr}
						<div class="space-y-3 text-left">
							<h2 class="font-display text-2xl font-semibold tracking-tight">Check your inbox</h2>
							<p class="text-muted-foreground">
								We sent a verification link to
								<span class="font-medium text-foreground">{verifyEmailAddr}</span>. Click it to
								verify your email, then log in here to continue.
							</p>
							<div class="flex flex-wrap items-center gap-3 pt-1">
								<Button
									type="button"
									onclick={() => {
										verifyEmailAddr = '';
										signup = false;
									}}>Go to log in</Button
								>
								<Button
									type="button"
									variant="ghost"
									onclick={resendVerification}
									disabled={resending}
								>
									{resending ? 'Sending…' : 'Resend email'}
								</Button>
							</div>
							{#if resent}
								<p class="text-sm text-muted-foreground">Sent. Check your inbox (and spam).</p>
							{/if}
						</div>
					{:else if signup}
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

							<!-- Phones get a crisp row of round provider logos; sm+ keeps the
						     stacked full-width "Continue with …" buttons. -->
							<div
								class="flex flex-wrap items-center justify-center gap-4 sm:flex-col sm:items-stretch sm:gap-3"
							>
								<!-- Apple first: its review guidelines ask that Sign in with Apple
							     is never less prominent than the other sign-in options. -->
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

						<p class="mt-5 text-sm text-muted-foreground">
							New to Pendi?
							<button
								type="button"
								class="text-primary underline-offset-4 hover:underline"
								onclick={() => (signup = true)}>Create an account</button
							>
						</p>
					{/if}

					{#if LOCAL_MODE_ENABLED && !signup && !canResumeLocal}
						<!-- Comfort without an account: everything on-device, no sign-up. -->
						<a
							href="/welcome/local"
							class="group mt-6 flex items-center gap-3 rounded-xl border border-dashed p-3.5 text-left transition-colors hover:border-solid hover:bg-muted"
						>
							<span
								class="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"
							>
								<HardDrive class="size-4" />
							</span>
							<span class="min-w-0 flex-1">
								<span class="block text-sm font-medium">Start local instead</span>
								<span class="block text-xs text-muted-foreground"
									>No account, on this device only.</span
								>
							</span>
							<ArrowRight
								class="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
							/>
						</a>
					{/if}

					<div class="mt-6 flex justify-center border-t pt-5">
						<button
							type="button"
							class="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground/80 transition-colors hover:bg-muted hover:text-foreground"
							onclick={() => {
								customOpen = !customOpen;
								pingState = 'idle';
							}}
						>
							<Server class="size-3" />
							{customOpen ? 'Use the official Pendi server' : 'Connect to a custom server'}
						</button>
					</div>
				</div>

				<!-- Desktop only: QR device link -->
				{#if !IS_MOBILE}
					<div class="hidden border-l pl-10 lg:flex lg:items-center">
						{#key activeApiUrl}
							<QrLinkPanel apiUrl={activeApiUrl} mode={activeMode} />
						{/key}
					</div>
				{/if}
			</div>
		</div>
	</main>
{/if}
