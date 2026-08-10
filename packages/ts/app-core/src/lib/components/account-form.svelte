<script lang="ts">
	import { SignupRequest } from '@pendi/types';
	import { z } from 'zod';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { auth } from '$lib/auth.svelte.js';
	import { consentNow, setPendingConsent } from '$lib/consent.js';
	import { errorMessage } from '$lib/error-message.js';
	import { ACCOUNT_ERROR, PROVIDER_ERROR } from '$lib/account-copy.js';
	import DiscordButton from '$lib/components/auth/discord-button.svelte';
	import GoogleButton from '$lib/components/auth/google-button.svelte';
	import GithubButton from '$lib/components/auth/github-button.svelte';
	import AppleButton from '$lib/components/auth/apple-button.svelte';

	let {
		submitLabel = 'Create account',
		onsubmit,
		name = ''
	}: {
		submitLabel?: string;
		onsubmit: (req: SignupRequest) => Promise<void>;
		/** A name already collected elsewhere (the build-first wizard's act 1) —
		 *  seeds the signup and hides the name field, so known data is never
		 *  re-asked. Empty = show the field as before. */
		name?: string;
	} = $props();

	const prefilledName = $derived(name.trim());

	let error = $state('');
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

	// Social sign-up is the same OAuth flow as sign-in — it creates the account if
	// one doesn't exist, then the callback routes new users here into the profile
	// steps (account step auto-skipped once signed in).
	//
	// Social sign-up also creates an account, so it must clear the same age +
	// legal bar as email. We enforce that with validation, not a disabled button:
	// the buttons stay live, and clicking without consent surfaces the checkbox
	// errors (a greyed-out button reads as broken — see onboarding-no-extra-steps).
	//
	// Every catch below reads the reason through `errorMessage`, so wire text — a
	// status phrase, a route, a proxy's interstitial — never reaches the inline
	// slot under the form, where it would SIT rather than pass. The four social
	// ones fail before the provider is contacted and before an email exists, so
	// they can disclose nothing about any account; the email one is discussed at
	// its own catch.
	async function consentGiven(): Promise<boolean> {
		const [age, legal] = await Promise.all([
			form.validate('over13'),
			form.validate('acceptedLegal')
		]);
		return !(age?.length || legal?.length);
	}

	async function signUpDiscord() {
		if (!(await consentGiven())) return;
		error = '';
		discordBusy = true;
		try {
			// Persist consent before the OAuth redirect reloads the app.
			setPendingConsent(consentNow());
			await auth.signInWithDiscord();
		} catch (e) {
			error = errorMessage(e, PROVIDER_ERROR.signUp('Discord'));
		} finally {
			// Native opens the system browser and returns without navigating away,
			// so clear here or the button would stay disabled forever.
			discordBusy = false;
		}
	}

	async function signUpGoogle() {
		if (!(await consentGiven())) return;
		error = '';
		googleBusy = true;
		try {
			setPendingConsent(consentNow());
			await auth.signInWithGoogle();
		} catch (e) {
			error = errorMessage(e, PROVIDER_ERROR.signUp('Google'));
		} finally {
			googleBusy = false;
		}
	}

	async function signUpGithub() {
		if (!(await consentGiven())) return;
		error = '';
		githubBusy = true;
		try {
			setPendingConsent(consentNow());
			await auth.signInWithGitHub();
		} catch (e) {
			error = errorMessage(e, PROVIDER_ERROR.signUp('GitHub'));
		} finally {
			githubBusy = false;
		}
	}

	async function signUpApple() {
		if (!(await consentGiven())) return;
		error = '';
		appleBusy = true;
		try {
			setPendingConsent(consentNow());
			await auth.signInWithApple();
		} catch (e) {
			error = errorMessage(e, PROVIDER_ERROR.signUp('Apple'));
		} finally {
			appleBusy = false;
		}
	}

	// Form-only schema: confirm-password plus the age + legal consent the user
	// must affirm to create an account. These extra fields never leave this
	// component — we submit a SignupRequest plus a separate Consent record.
	const SignupForm = SignupRequest.extend({
		confirmPassword: z.string(),
		over13: z
			.boolean()
			.refine((v) => v === true, { message: 'You must be 13 or older to use Pendi.' }),
		acceptedLegal: z.boolean().refine((v) => v === true, {
			message: 'Please accept the Privacy Policy and Terms of Service.'
		})
	}).refine((d) => d.password === d.confirmPassword, {
		message: "Passwords don't match",
		path: ['confirmPassword']
	});

	const form = superForm(defaults({ name: name.trim() }, zod4(SignupForm)), {
		SPA: true,
		// Keep what the user typed — never snap back to the seed, even on a
		// failed save (superforms SPA resets to defaults otherwise).
		resetForm: false,
		validators: zod4Client(SignupForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			error = '';
			try {
				setPendingConsent(consentNow());
				await onsubmit({ name: f.data.name, email: f.data.email, password: f.data.password });
			} catch (e) {
				// This slot used to read "Something went wrong", which is the register
				// this whole change exists to replace: it names nothing, offers nothing,
				// and is indistinguishable from a crash.
				//
				// A signup form is the one auth surface where a real reason may name the
				// account — but the reason shown is now Pendi's, not the library's:
				// `signupReason` (auth-error.ts) turns USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL
				// into "That email already has a Pendi account — log in instead.", because
				// "Use another email." sends a returning owner to a second account instead of
				// to the one holding their data. Same fact, opposite advice; the disclosure is
				// unchanged, so it still passes.
				//
				// And it is conditional. Better Auth's sign-up route gates on
				// `shouldReturnGenericDuplicateResponse = requireEmailVerification ||
				// autoSignIn === false`; Pendi never sets `autoSignIn`, so it reduces to the
				// first — which auth.module.ts turns ON in production. There a duplicate
				// address takes the anti-enumeration path (a synthetic user, 200, no error),
				// this catch never runs, and nothing is disclosed. The sentence above is what
				// a non-production deploy shows, where the library throws 422 instead.
				error = errorMessage(e, ACCOUNT_ERROR.createAccount);
			}
		}
	});
	const { form: formData, enhance, submitting } = form;
</script>

<form method="POST" use:enhance class="space-y-4">
	{#if !prefilledName}
		<Form.Field {form} name="name">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Your name</Form.Label>
					<Input
						{...props}
						autocomplete="name"
						autocapitalize="words"
						bind:value={$formData.name}
						placeholder="Your name"
					/>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>
	{/if}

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
				<Form.Label>Password</Form.Label>
				<Input
					{...props}
					type="password"
					autocomplete="new-password"
					bind:value={$formData.password}
					placeholder="At least 8 characters"
				/>
			{/snippet}
		</Form.Control>
		<Form.FieldErrors />
	</Form.Field>

	<Form.Field {form} name="confirmPassword">
		<Form.Control>
			{#snippet children({ props })}
				<Form.Label>Confirm password</Form.Label>
				<Input
					{...props}
					type="password"
					autocomplete="new-password"
					bind:value={$formData.confirmPassword}
					placeholder="Re-enter your password"
				/>
			{/snippet}
		</Form.Control>
		<Form.FieldErrors />
	</Form.Field>

	<!-- Age + legal consent: required to create an account, and a prerequisite
	     for the social buttons below. Pendi is 13+ (see Privacy Policy §10). -->
	<Form.Field {form} name="over13">
		<Form.Control>
			{#snippet children({ props })}
				<div class="flex items-start gap-2.5">
					<Checkbox {...props} bind:checked={$formData.over13} class="mt-0.5" />
					<Form.Label class="font-normal">I am 13 or older.</Form.Label>
				</div>
			{/snippet}
		</Form.Control>
		<Form.FieldErrors />
	</Form.Field>

	<Form.Field {form} name="acceptedLegal">
		<Form.Control>
			{#snippet children({ props })}
				<div class="flex items-start gap-2.5">
					<Checkbox {...props} bind:checked={$formData.acceptedLegal} class="mt-0.5" />
					<!-- `inline` overrides Label's default `flex`, which would otherwise
					     break this sentence-with-links into misaligned columns. -->
					<Form.Label class="inline font-normal leading-snug">
						I agree to the
						<a
							href={resolve('/privacy')}
							target="_blank"
							rel="noreferrer"
							class="text-primary underline underline-offset-4">Privacy Policy</a
						>
						and
						<a
							href={resolve('/terms')}
							target="_blank"
							rel="noreferrer"
							class="text-primary underline underline-offset-4">Terms of Service</a
						>.
					</Form.Label>
				</div>
			{/snippet}
		</Form.Control>
		<Form.FieldErrors />
	</Form.Field>

	{#if error}
		<p class="text-sm text-destructive">{error}</p>
	{/if}

	<Form.Button disabled={$submitting} class="w-full">
		{$submitting ? 'Creating…' : submitLabel}
	</Form.Button>
</form>

{#if showSocial}
	<div class="my-6 flex items-center gap-3 text-xs text-muted-foreground">
		<span class="h-px flex-1 bg-border"></span>
		or
		<span class="h-px flex-1 bg-border"></span>
	</div>

	<div class="space-y-3">
		<!-- Apple first: its review guidelines ask that Sign in with Apple is
		     never less prominent than the other sign-in options. -->
		{#if auth.socialProviders.apple}
			<AppleButton label="Sign up with Apple" loading={appleBusy} onclick={signUpApple} />
		{/if}
		{#if auth.socialProviders.google}
			<GoogleButton label="Sign up with Google" loading={googleBusy} onclick={signUpGoogle} />
		{/if}
		{#if auth.socialProviders.discord}
			<DiscordButton label="Sign up with Discord" loading={discordBusy} onclick={signUpDiscord} />
		{/if}
		{#if auth.socialProviders.github}
			<GithubButton label="Sign up with GitHub" loading={githubBusy} onclick={signUpGithub} />
		{/if}
	</div>
{/if}
