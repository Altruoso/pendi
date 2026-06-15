<script lang="ts">
	import { Credentials } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { auth } from '$lib/auth.svelte.js';

	let error = $state('');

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
				// 401/403 = the credentials were rejected; anything else (404, 5xx,
				// or a thrown fetch error with no status) means we couldn't reach the
				// API — don't blame the user's password for a server problem.
				const status = (e as { status?: number }).status;
				error =
					status === 401 || status === 403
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

	<p class="mt-6 text-center text-sm text-muted-foreground">
		New to Pendi? <a
			class="text-primary underline-offset-4 hover:underline"
			href={resolve('/onboarding')}>Create an account</a
		>
	</p>
</main>
