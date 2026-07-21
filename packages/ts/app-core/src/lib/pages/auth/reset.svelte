<script lang="ts">
	import { ResetPasswordForm } from '@pendi/types';
	import { z } from 'zod';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Button } from '@pendi/ui/button';
	import { auth } from '$lib/auth.svelte.js';

	// Better Auth redirects the email link here as /reset?token=… (or ?error=… if
	// the link is invalid/expired).
	const token = $derived(page.url.searchParams.get('token') ?? '');
	const linkError = $derived(page.url.searchParams.get('error'));

	let error = $state('');

	// Form-only schema: confirm-password validated against the new password.
	const ResetForm = ResetPasswordForm.extend({
		confirmPassword: z.string()
	}).refine((d) => d.password === d.confirmPassword, {
		message: "Passwords don't match",
		path: ['confirmPassword']
	});

	const form = superForm(defaults(zod4(ResetForm)), {
		SPA: true,
		// Keep what the user typed — never snap back to the seed, even on a
		// failed save (superforms SPA resets to defaults otherwise).
		resetForm: false,
		validators: zod4Client(ResetForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			error = '';
			try {
				await auth.resetPassword(f.data.password, token);
				// ?reset=1 → the login screen greets the save ("Password saved. Log
				// in with it now.") instead of landing there without a word.
				// eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve() is in the literal
				await goto(`${resolve('/login')}?reset=1`);
			} catch {
				error = 'That reset link is invalid or has expired. Request a new one.';
			}
		}
	});
	const { form: formData, enhance, submitting } = form;
</script>

<main class="mx-auto max-w-sm px-5 py-16">
	<header class="mb-8 space-y-1">
		<h1 class="font-display text-3xl font-semibold tracking-tight">Set a new password.</h1>
		<p class="text-muted-foreground">Choose something you'll remember.</p>
	</header>

	{#if linkError || !token}
		<div class="rounded-xl border border-dashed p-6 text-center">
			<p class="font-medium">This reset link isn't valid.</p>
			<p class="mt-1 text-sm text-muted-foreground">
				It may have expired or already been used. Request a fresh one.
			</p>
			<Button class="mt-4" href="/forgot-password">Request a new link</Button>
		</div>
	{:else}
		<form method="POST" use:enhance class="space-y-4">
			<Form.Field {form} name="password">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>New password</Form.Label>
						<Input
							{...props}
							type="password"
							autocomplete="new-password"
							bind:value={$formData.password}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>

			<Form.Field {form} name="confirmPassword">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Confirm new password</Form.Label>
						<Input
							{...props}
							type="password"
							autocomplete="new-password"
							bind:value={$formData.confirmPassword}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>

			{#if error}
				<p class="text-sm text-destructive">{error}</p>
			{/if}

			<Form.Button disabled={$submitting} class="w-full">
				{$submitting ? 'Saving…' : 'Save new password'}
			</Form.Button>
		</form>
	{/if}
</main>
