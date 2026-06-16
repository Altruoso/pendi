<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { z } from 'zod';
	import * as Dialog from '@pendi/ui/dialog';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { adminApi } from '$lib/admin-client';
	import type { Row } from '$lib/types';

	let {
		open = $bindable(false),
		record = null,
		onSaved
	}: {
		open?: boolean;
		record?: Row | null;
		onSaved?: () => void;
	} = $props();

	const isEdit = $derived(Boolean(record));

	const schema = z.object({
		name: z.string().min(1, 'Name is required'),
		emoji: z.string().max(8).optional(),
		color: z.string().max(32).optional(),
		owner: z.string().min(1, 'Owner user id is required')
	});

	function initial() {
		return {
			name: String(record?.name ?? ''),
			emoji: String(record?.emoji ?? ''),
			color: String(record?.color ?? ''),
			owner: String(record?.owner ?? '')
		};
	}

	const form = superForm(defaults(initial(), zod4(schema)), {
		SPA: true,
		dataType: 'json',
		validators: zod4Client(schema),
		resetForm: false,
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			try {
				if (isEdit && record) {
					await adminApi.updateRecord('circle', record._key, {
						name: f.data.name,
						emoji: f.data.emoji || undefined,
						color: f.data.color || undefined
					});
				} else {
					await adminApi.createRecord('circle', {
						name: f.data.name,
						emoji: f.data.emoji || undefined,
						color: f.data.color || undefined,
						owner: f.data.owner,
						createdAt: new Date().toISOString()
					});
				}
				open = false;
				onSaved?.();
				toast.success(isEdit ? 'Circle updated' : 'Circle created');
			} catch (e) {
				toast.error((e as Error).message);
			}
		}
	});
	const { form: formData, enhance, submitting, reset } = form;

	$effect(() => {
		if (open) reset({ data: initial() });
	});
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>{isEdit ? 'Edit circle' : 'New circle'}</Dialog.Title>
			<Dialog.Description>
				{isEdit ? 'Update this circle.' : 'Create a circle on behalf of a user.'}
			</Dialog.Description>
		</Dialog.Header>

		<form method="POST" use:enhance class="space-y-4">
			<Form.Field {form} name="name">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Name</Form.Label>
						<Input {...props} bind:value={$formData.name} placeholder="Weekend crew" />
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>

			<div class="grid grid-cols-2 gap-3">
				<Form.Field {form} name="emoji">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>Emoji</Form.Label>
							<Input {...props} bind:value={$formData.emoji} placeholder="🎉" />
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
				<Form.Field {form} name="color">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>Color</Form.Label>
							<Input {...props} bind:value={$formData.color} placeholder="clementine" />
						{/snippet}
					</Form.Control>
					<Form.FieldErrors />
				</Form.Field>
			</div>

			{#if !isEdit}
				<Form.Field {form} name="owner">
					<Form.Control>
						{#snippet children({ props })}
							<Form.Label>Owner user id</Form.Label>
							<Input
								{...props}
								bind:value={$formData.owner}
								placeholder="user uuid"
								class="font-mono"
							/>
						{/snippet}
					</Form.Control>
					<Form.Description>The account that will own this circle.</Form.Description>
					<Form.FieldErrors />
				</Form.Field>
			{/if}

			<div class="flex justify-end gap-2">
				<Form.Button variant="ghost" type="button" onclick={() => (open = false)}
					>Cancel</Form.Button
				>
				<Form.Button disabled={$submitting}>
					{$submitting ? 'Saving…' : isEdit ? 'Save' : 'Create'}
				</Form.Button>
			</div>
		</form>
	</Dialog.Content>
</Dialog.Root>
