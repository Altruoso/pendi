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
	import DiscordButton from '$lib/components/auth/discord-button.svelte';
	import GoogleButton from '$lib/components/auth/google-button.svelte';

	let {
		submitLabel = 'Create account',
		onsubmit
	}: {
		submitLabel?: string;
		onsubmit: (req: SignupRequest) => Promise<void>;
	} = $props();

	let error = $state('');
	let discordBusy = $state(false);
	let googleBusy = $state(false);

	// Only show the social buttons the server can actually complete.
	const showSocial = $derived(auth.socialProviders.google || auth.socialProviders.discord);
	onMount(() => void auth.ensureSocialProviders());

	// Social sign-up is the same OAuth flow as sign-in — it creates the account if
	// one doesn't exist, then the callback routes new users here into the profile
	// steps (account step auto-skipped once signed in).
	async function signUpDiscord() {
		if (!canSocial) return;
		error = '';
		discordBusy = true;
		try {
			// Persist consent before the OAuth redirect reloads the app.
			setPendingConsent(consentNow());
			await auth.signInWithDiscord();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not start Discord sign-up.';
		} finally {
			// Native opens the system browser and returns without navigating away,
			// so clear here or the button would stay disabled forever.
			discordBusy = false;
		}
	}

	async function signUpGoogle() {
		if (!canSocial) return;
		error = '';
		googleBusy = true;
		try {
			setPendingConsent(consentNow());
			await auth.signInWithGoogle();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not start Google sign-up.';
		} finally {
			googleBusy = false;
		}
	}

	// Form-only schema: confirm-password plus the age + legal consent the user
	// must affirm to create an account. These extra fields never leave this
	// component — we submit a SignupRequest plus a separate Consent record.
	const SignupForm = SignupRequest.extend({
		confirmPassword: z.string(),
		over16: z
			.boolean()
			.refine((v) => v === true, { message: 'You must be 16 or older to use Pendi.' }),
		acceptedLegal: z.boolean().refine((v) => v === true, {
			message: 'Please accept the Privacy Policy and Terms of Service.'
		})
	}).refine((d) => d.password === d.confirmPassword, {
		message: "Passwords don't match",
		path: ['confirmPassword']
	});

	const form = superForm(defaults(zod4(SignupForm)), {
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
				error = e instanceof Error ? e.message : 'Something went wrong';
			}
		}
	});
	const { form: formData, enhance, submitting } = form;

	// Social sign-up also creates an account, so it must clear the same bar as
	// email: both boxes ticked before the OAuth buttons do anything.
	const canSocial = $derived($formData.over16 === true && $formData.acceptedLegal === true);
</script>

<form method="POST" use:enhance class="space-y-4">
	<Form.Field {form} name="name">
		<Form.Control>
			{#snippet children({ props })}
				<Form.Label>Your name</Form.Label>
				<Input {...props} bind:value={$formData.name} placeholder="Your name" />
			{/snippet}
		</Form.Control>
		<Form.FieldErrors />
	</Form.Field>

	<Form.Field {form} name="email">
		<Form.Control>
			{#snippet children({ props })}
				<Form.Label>Email</Form.Label>
				<Input {...props} type="email" bind:value={$formData.email} placeholder="you@example.com" />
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
	     for the social buttons below. Pendi is 16+ (see Privacy Policy §10). -->
	<Form.Field {form} name="over16">
		<Form.Control>
			{#snippet children({ props })}
				<div class="flex items-start gap-2.5">
					<Checkbox {...props} bind:checked={$formData.over16} class="mt-0.5" />
					<Form.Label class="font-normal">I am 16 or older.</Form.Label>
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
					<Form.Label class="font-normal">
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
		{#if auth.socialProviders.google}
			<GoogleButton
				label="Sign up with Google"
				loading={googleBusy}
				disabled={!canSocial}
				onclick={signUpGoogle}
			/>
		{/if}
		{#if auth.socialProviders.discord}
			<DiscordButton
				label="Sign up with Discord"
				loading={discordBusy}
				disabled={!canSocial}
				onclick={signUpDiscord}
			/>
		{/if}
	</div>
	{#if !canSocial}
		<p class="mt-3 text-xs text-muted-foreground">
			Confirm your age and accept the Privacy Policy and Terms above to continue with Google or
			Discord.
		</p>
	{/if}
{/if}
