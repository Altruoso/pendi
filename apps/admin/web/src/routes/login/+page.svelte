<script lang="ts">
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { z } from 'zod';
	import { onMount } from 'svelte';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Button } from '@pendi/ui/button';
	import { ShieldCheck } from '@lucide/svelte';
	import { goto } from '$app/navigation';
	import { auth } from '$lib/auth.svelte';
	import GoogleButton from '$lib/components/google-button.svelte';

	// Only show the Google button when the backend actually has it configured.
	onMount(() => void auth.ensureProviders());

	const schema = z.object({
		email: z.string().email('Enter a valid email'),
		password: z.string().min(1, 'Password is required')
	});

	let formError = $state<string | null>(null);
	let googleBusy = $state(false);

	// Google sign-in navigates the tab to Google on success (nothing to await);
	// the allowlist still gates admin access on the return trip.
	async function signInGoogle() {
		formError = null;
		googleBusy = true;
		try {
			await auth.signInWithGoogle();
		} catch (e) {
			formError = e instanceof Error ? e.message : 'Could not start Google sign-in.';
			googleBusy = false;
		}
	}

	const form = superForm(defaults(zod4(schema)), {
		SPA: true,
		dataType: 'json',
		validators: zod4Client(schema),
		resetForm: false,
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			formError = null;
			try {
				await auth.login(f.data.email, f.data.password);
				await goto('/');
			} catch (e) {
				const err = e as Error & { code?: string };
				formError =
					err.code === 'EMAIL_NOT_VERIFIED'
						? 'Verify your email before signing in.'
						: err.message || 'Sign in failed';
			}
		}
	});
	const { form: formData, enhance, submitting } = form;
</script>

<div class="flex min-h-screen items-center justify-center p-4">
	<div class="w-full max-w-sm rounded-2xl bg-card p-6 ring-1 ring-border">
		<div class="mb-5 flex items-center gap-2">
			<ShieldCheck class="size-6 text-primary" />
			<div>
				<h1 class="font-semibold">Pendi Admin</h1>
				<p class="text-xs text-muted-foreground">Sign in with your Pendi account.</p>
			</div>
		</div>

		<form method="POST" use:enhance class="space-y-4">
			<Form.Field {form} name="email">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Email</Form.Label>
						<Input {...props} type="email" autocomplete="email" bind:value={$formData.email} />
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
							autocomplete="current-password"
							bind:value={$formData.password}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>

			{#if formError}<p class="text-sm text-destructive">{formError}</p>{/if}

			<Button type="submit" class="w-full" disabled={$submitting}>
				{$submitting ? 'Signing in…' : 'Sign in'}
			</Button>
		</form>

		{#if auth.googleAvailable}
			<div class="my-5 flex items-center gap-3 text-xs text-muted-foreground">
				<span class="h-px flex-1 bg-border"></span>
				or
				<span class="h-px flex-1 bg-border"></span>
			</div>

			<GoogleButton loading={googleBusy} onclick={signInGoogle} />
		{/if}

		<p class="mt-4 text-xs text-muted-foreground">
			Access is limited to allowlisted admin accounts.
		</p>
	</div>
</div>
