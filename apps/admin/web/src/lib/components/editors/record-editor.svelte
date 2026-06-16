<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { z } from 'zod';
	import * as Dialog from '@pendi/ui/dialog';
	import * as Form from '@pendi/ui/form';
	import { Textarea } from '@pendi/ui/textarea';
	import { adminApi } from '$lib/admin-client';
	import { prettyJson } from '$lib/format';
	import type { Row } from '$lib/types';

	let {
		open = $bindable(false),
		table,
		record = null,
		onSaved
	}: {
		open?: boolean;
		table: string;
		record?: Row | null;
		onSaved?: () => void;
	} = $props();

	const isEdit = $derived(Boolean(record));

	const schema = z.object({
		json: z.string().refine((s) => {
			try {
				const v = JSON.parse(s);
				return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
			} catch {
				return false;
			}
		}, 'Enter a valid JSON object')
	});

	function initialJson(): string {
		if (!record) return '{\n  \n}';
		const clone: Row = { ...record };
		delete clone.id;
		delete clone._key;
		return prettyJson(clone);
	}

	const form = superForm(defaults({ json: initialJson() }, zod4(schema)), {
		SPA: true,
		dataType: 'json',
		validators: zod4Client(schema),
		resetForm: false,
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			const body = JSON.parse(f.data.json) as Record<string, unknown>;
			try {
				if (isEdit && record) await adminApi.updateRecord(table, record._key, body);
				else await adminApi.createRecord(table, body);
				open = false;
				onSaved?.();
				toast.success(isEdit ? 'Record updated' : 'Record created');
			} catch (e) {
				toast.error((e as Error).message);
			}
		}
	});
	const { form: formData, enhance, submitting, reset } = form;

	$effect(() => {
		if (open) reset({ data: { json: initialJson() } });
	});
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-2xl">
		<Dialog.Header>
			<Dialog.Title>{isEdit ? 'Edit' : 'New'} <span class="font-mono">{table}</span></Dialog.Title>
			<Dialog.Description>
				{isEdit
					? 'Edit fields as JSON. Provided keys are merged into the record.'
					: 'Create a record from a JSON object.'}
			</Dialog.Description>
		</Dialog.Header>

		<form method="POST" use:enhance class="space-y-4">
			<Form.Field {form} name="json">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Record JSON</Form.Label>
						<Textarea
							{...props}
							bind:value={$formData.json}
							rows={16}
							spellcheck={false}
							class="font-mono text-xs"
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>

			<div class="flex justify-end gap-2">
				<Form.Button variant="ghost" type="button" onclick={() => (open = false)}
					>Cancel</Form.Button
				>
				<Form.Button disabled={$submitting}>
					{$submitting ? 'Saving…' : isEdit ? 'Save changes' : 'Create'}
				</Form.Button>
			</div>
		</form>
	</Dialog.Content>
</Dialog.Root>
