<script lang="ts">
	import { ForgotPasswordRequest } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { resolve } from '$app/paths';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { auth } from '$lib/auth.svelte.js';

	let sent = $state(false);
	let error = $state('');

	const form = superForm(defaults(zod4(ForgotPasswordRequest)), {
		SPA: true,
		// Keep what the user typed — never snap back to the seed, even on a
		// failed save (superforms SPA resets to defaults otherwise).
		resetForm: false,
		validators: zod4Client(ForgotPasswordRequest),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			error = '';
			try {
				await auth.requestPasswordReset(f.data.email);
				sent = true;
			} catch {
				// Don't reveal whether the email exists — show the same gentle state.
				sent = true;
			}
		}
	});
	const { form: formData, enhance, submitting } = form;
</script>

<main class="mx-auto max-w-sm px-5 py-16">
	<header class="mb-8 space-y-1">
		<h1 class="font-display text-3xl font-semibold tracking-tight">Reset your password.</h1>
		<p class="text-muted-foreground">
			Enter your email and we'll send you a link to set a new one.
		</p>
	</header>

	{#if sent}
		<div class="rounded-xl border border-dashed p-6 text-center">
			<p class="font-medium">Check your inbox.</p>
			<p class="mt-1 text-sm text-muted-foreground">
				If an account exists for that email, a reset link is on its way.
			</p>
		</div>
		<p class="mt-6 text-center text-sm text-muted-foreground">
			<a class="text-primary underline-offset-4 hover:underline" href={resolve('/login')}
				>Back to log in</a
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
							autocomplete="email"
							inputmode="email"
							bind:value={$formData.email}
							placeholder="you@example.com"
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>

			{#if error}
				<p class="text-sm text-destructive">{error}</p>
			{/if}

			<Form.Button disabled={$submitting} class="w-full">
				{$submitting ? 'Sending…' : 'Send reset link'}
			</Form.Button>
		</form>

		<p class="mt-6 text-center text-sm text-muted-foreground">
			Remembered it? <a
				class="text-primary underline-offset-4 hover:underline"
				href={resolve('/login')}>Log in</a
			>
		</p>
	{/if}
</main>
