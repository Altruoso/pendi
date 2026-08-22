<script lang="ts">
	// For an account with no password (an OAuth signup), so email + password becomes
	// a second way in. Renders only when there is no `credential` account yet.
	import { onMount } from 'svelte';
	import { z } from 'zod';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { toast } from 'svelte-sonner';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { auth } from '$lib/auth.svelte.js';
	import { errorMessage } from '$lib/error-message.js';
	import { ACCOUNT_ERROR } from '$lib/account-copy.js';

	let loading = $state(true);
	// Assumed true until checked, so the form never flashes for password users.
	let hasPassword = $state(true);

	const SetPasswordForm = z
		.object({
			newPassword: z.string().min(8, 'At least 8 characters'),
			confirmPassword: z.string()
		})
		.refine((d) => d.newPassword === d.confirmPassword, {
			message: "Passwords don't match",
			path: ['confirmPassword']
		});

	const form = superForm(defaults(zod4(SetPasswordForm)), {
		SPA: true,
		resetForm: true,
		validators: zod4Client(SetPasswordForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			try {
				await auth.setPassword(f.data.newPassword);
				hasPassword = true;
				toast.success('Password set. You can now sign in with your email too.');
			} catch (e) {
				toast.error(errorMessage(e, ACCOUNT_ERROR.setPassword));
			}
		}
	});
	const { form: formData, enhance, submitting } = form;

	async function load() {
		loading = true;
		try {
			const accounts = await auth.listLinkedAccounts();
			hasPassword = accounts.some((a) => a.providerId === 'credential');
		} catch {
			// Never surface the form on an error: it would prompt for something that
			// may already exist.
			hasPassword = true;
		} finally {
			loading = false;
		}
	}

	onMount(load);
</script>

{#if !loading && !hasPassword}
	<section class="mt-10 space-y-3">
		<div class="space-y-1">
			<h2 class="font-medium">Set a password</h2>
			<p class="text-sm text-muted-foreground">
				You sign in with a connected account. Add a password to also sign in with your email ({auth
					.user?.email}).
			</p>
		</div>
		<form method="POST" use:enhance class="max-w-sm space-y-4 rounded-xl border p-4">
			<Form.Field {form} name="newPassword">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>New password</Form.Label>
						<Input
							{...props}
							type="password"
							autocomplete="new-password"
							bind:value={$formData.newPassword}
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

			<Form.Button disabled={$submitting}>
				{$submitting ? 'Saving…' : 'Set password'}
			</Form.Button>
		</form>
	</section>
{/if}
