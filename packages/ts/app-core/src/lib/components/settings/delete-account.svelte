<script lang="ts">
	import { z } from 'zod';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { toast } from 'svelte-sonner';
	import { DELETE_ACCOUNT_PHRASE } from '@pendi/types';
	import * as Dialog from '@pendi/ui/dialog';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Button } from '@pendi/ui/button';
	import { TriangleAlert } from '@lucide/svelte';
	import { auth } from '$lib/auth.svelte.js';

	let open = $state(false);
	let loading = $state(true);
	// Assume the account has a password until we've checked, so the typed-phrase
	// path never flashes for a password user (mirrors set-password.svelte).
	let hasPassword = $state(true);

	onMount(async () => {
		try {
			const accounts = await auth.listLinkedAccounts();
			hasPassword = accounts.some((a) => a.providerId === 'credential');
		} catch {
			// On error, keep the safe default (password path) rather than offering
			// the weaker typed-phrase path to someone who actually has a password.
			hasPassword = true;
		} finally {
			loading = false;
		}
	});

	async function finishDeleted() {
		open = false;
		toast.success('Your account has been deleted.');
		await goto(resolve('/'));
	}

	// ── Password path: accounts with a `credential` (email/password) ───────────
	const PasswordForm = z.object({
		password: z.string().min(1, 'Enter your password to confirm')
	});
	const pwForm = superForm(defaults(zod4(PasswordForm)), {
		SPA: true,
		// Keep what the user typed — never snap back to the seed, even on a
		// failed save (superforms SPA resets to defaults otherwise).
		resetForm: false,
		validators: zod4Client(PasswordForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			try {
				await auth.deleteAccount(f.data.password);
				await finishDeleted();
			} catch (e) {
				toast.error(e instanceof Error ? e.message : 'Could not delete account');
			}
		}
	});
	const { form: pwData, enhance: pwEnhance, submitting: pwSubmitting } = pwForm;

	// ── Typed-phrase path: OAuth-only accounts with no password ────────────────
	const ConfirmForm = z.object({
		confirmation: z.string().refine((v) => v.trim().toLowerCase() === DELETE_ACCOUNT_PHRASE, {
			message: `Type "${DELETE_ACCOUNT_PHRASE}" to confirm.`
		})
	});
	const confirmForm = superForm(defaults(zod4(ConfirmForm)), {
		SPA: true,
		resetForm: false,
		validators: zod4Client(ConfirmForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			try {
				await auth.deleteAccountWithConfirmation(f.data.confirmation);
				await finishDeleted();
			} catch (e) {
				toast.error(e instanceof Error ? e.message : 'Could not delete account');
			}
		}
	});
	const { form: confirmData, enhance: confirmEnhance, submitting: confirmSubmitting } = confirmForm;
</script>

<div class="mt-10 space-y-3 rounded-xl border border-destructive/40 p-4">
	<div class="space-y-1">
		<h2 class="flex items-center gap-2 font-medium text-destructive">
			<TriangleAlert class="size-4" /> Delete account
		</h2>
		<p class="text-sm text-muted-foreground">
			Permanently delete your account and everything in it — profile, schedule, day adjustments and
			photo. This can't be undone.
		</p>
	</div>
	<Button type="button" variant="destructive" size="sm" onclick={() => (open = true)}>
		Delete account
	</Button>
</div>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>Delete your account?</Dialog.Title>
			<Dialog.Description>
				This permanently erases your profile, schedule, day adjustments and photo. There's no undo.
				{#if !loading && !hasPassword}
					Type <span class="font-medium text-foreground">{DELETE_ACCOUNT_PHRASE}</span> to confirm.
				{:else}
					Enter your password to confirm.
				{/if}
			</Dialog.Description>
		</Dialog.Header>

		{#if loading}
			<p class="text-sm text-muted-foreground">One moment…</p>
		{:else if hasPassword}
			<form method="POST" use:pwEnhance class="space-y-4">
				<Form.Field form={pwForm} name="password">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>Password</Form.Label>
							<Input
								{...props}
								type="password"
								autocomplete="current-password"
								bind:value={$pwData.password}
								placeholder="Your password"
							/>
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>

				<div class="flex justify-end gap-2">
					<Button type="button" variant="ghost" onclick={() => (open = false)}>Cancel</Button>
					<Form.Button variant="destructive" disabled={$pwSubmitting}>
						{$pwSubmitting ? 'Deleting…' : 'Delete my account'}
					</Form.Button>
				</div>
			</form>
		{:else}
			<form method="POST" use:confirmEnhance class="space-y-4">
				<Form.Field form={confirmForm} name="confirmation">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>Type <span class="font-mono">{DELETE_ACCOUNT_PHRASE}</span></Form.Label>
							<Input
								{...props}
								autocomplete="off"
								bind:value={$confirmData.confirmation}
								placeholder={DELETE_ACCOUNT_PHRASE}
							/>
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>

				<div class="flex justify-end gap-2">
					<Button type="button" variant="ghost" onclick={() => (open = false)}>Cancel</Button>
					<Form.Button variant="destructive" disabled={$confirmSubmitting}>
						{$confirmSubmitting ? 'Deleting…' : 'Delete my account'}
					</Form.Button>
				</div>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>
