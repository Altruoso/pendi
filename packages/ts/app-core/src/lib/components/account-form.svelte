<script lang="ts">
	import { SignupRequest } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';

	let {
		submitLabel = 'Create account',
		onsubmit
	}: {
		submitLabel?: string;
		onsubmit: (req: SignupRequest) => Promise<void>;
	} = $props();

	let error = $state('');

	const form = superForm(defaults(zod4(SignupRequest)), {
		SPA: true,
		// Keep what the user typed — never snap back to the seed, even on a
		// failed save (superforms SPA resets to defaults otherwise).
		resetForm: false,
		validators: zod4Client(SignupRequest),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			error = '';
			try {
				await onsubmit(f.data);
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
					bind:value={$formData.password}
					placeholder="At least 8 characters"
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
