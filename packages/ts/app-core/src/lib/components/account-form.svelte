<script lang="ts">
	import { SignupRequest } from '@pendi/types';
	import { z } from 'zod';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { auth } from '$lib/auth.svelte.js';
	import DiscordButton from '$lib/components/auth/discord-button.svelte';

	let {
		submitLabel = 'Create account',
		onsubmit
	}: {
		submitLabel?: string;
		onsubmit: (req: SignupRequest) => Promise<void>;
	} = $props();

	let error = $state('');
	let discordBusy = $state(false);

	// Sign-up via Discord is the same OAuth flow as sign-in — it creates the
	// account if one doesn't exist, then the callback routes new users here into
	// the profile steps (account step auto-skipped once signed in).
	async function signUpDiscord() {
		error = '';
		discordBusy = true;
		try {
			await auth.signInWithDiscord();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not start Discord sign-up.';
			discordBusy = false;
		}
	}

	// Form-only schema: a confirm-password field validated against `password`.
	// The extra field never leaves this component — we submit a SignupRequest.
	const SignupForm = SignupRequest.extend({
		confirmPassword: z.string()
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
				await onsubmit({ name: f.data.name, email: f.data.email, password: f.data.password });
			} catch (e) {
				error = e instanceof Error ? e.message : 'Something went wrong';
			}
		}
	});
	const { form: formData, enhance, submitting } = form;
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

	{#if error}
		<p class="text-sm text-destructive">{error}</p>
	{/if}

	<Form.Button disabled={$submitting} class="w-full">
		{$submitting ? 'Creating…' : submitLabel}
	</Form.Button>
</form>

<div class="my-6 flex items-center gap-3 text-xs text-muted-foreground">
	<span class="h-px flex-1 bg-border"></span>
	or
	<span class="h-px flex-1 bg-border"></span>
</div>

<DiscordButton label="Sign up with Discord" loading={discordBusy} onclick={signUpDiscord} />
