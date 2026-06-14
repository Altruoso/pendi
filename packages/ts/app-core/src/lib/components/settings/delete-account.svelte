<script lang="ts">
	import { z } from 'zod';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { toast } from 'svelte-sonner';
	import * as Dialog from '@pendi/ui/dialog';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Button } from '@pendi/ui/button';
	import { TriangleAlert } from '@lucide/svelte';
	import { auth } from '$lib/auth.svelte.js';

	let open = $state(false);

	const DeleteForm = z.object({
		password: z.string().min(1, 'Enter your password to confirm')
	});

	const form = superForm(defaults(zod4(DeleteForm)), {
		SPA: true,
		// Keep what the user typed — never snap back to the seed, even on a
		// failed save (superforms SPA resets to defaults otherwise).
		resetForm: false,
		validators: zod4Client(DeleteForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			try {
				await auth.deleteAccount(f.data.password);
				open = false;
				toast.success('Your account has been deleted.');
				await goto(resolve('/'));
			} catch (e) {
				toast.error(e instanceof Error ? e.message : 'Could not delete account');
			}
		}
	});
	const { form: formData, enhance, submitting } = form;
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
				Enter your password to confirm.
			</Dialog.Description>
		</Dialog.Header>

		<form method="POST" use:enhance class="space-y-4">
			<Form.Field {form} name="password">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Password</Form.Label>
						<Input
							{...props}
							type="password"
							autocomplete="current-password"
							bind:value={$formData.password}
							placeholder="Your password"
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>

			<div class="flex justify-end gap-2">
				<Button type="button" variant="ghost" onclick={() => (open = false)}>Cancel</Button>
				<Form.Button variant="destructive" disabled={$submitting}>
					{$submitting ? 'Deleting…' : 'Delete my account'}
				</Form.Button>
			</div>
		</form>
	</Dialog.Content>
</Dialog.Root>
