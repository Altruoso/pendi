<script lang="ts">
	import { CreateCircleRequest, type Circle } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { api } from '$lib/api.js';
	import MemberPicker from './member-picker.svelte';

	let { onCreated }: { onCreated: (c: Circle) => void } = $props();

	let emails = $state<string[]>([]);
	let error = $state('');

	const form = superForm(defaults(zod4(CreateCircleRequest)), {
		SPA: true,
		resetForm: false,
		validators: zod4Client(CreateCircleRequest),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			error = '';
			try {
				const circle = await api.createCircle({
					name: f.data.name,
					...(f.data.emoji ? { emoji: f.data.emoji } : {}),
					...(emails.length ? { inviteEmails: emails } : {})
				});
				emails = [];
				onCreated(circle);
			} catch (e) {
				error = e instanceof Error ? e.message : 'Could not create that circle';
			}
		}
	});
	const { form: formData, enhance, submitting } = form;
</script>

<form method="POST" use:enhance class="space-y-4">
	<div class="flex gap-2">
		<Form.Field {form} name="emoji" class="w-16">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Emoji</Form.Label>
					<Input
						{...props}
						bind:value={$formData.emoji}
						placeholder="👥"
						maxlength={8}
						class="text-center"
					/>
				{/snippet}
			</Form.Control>
		</Form.Field>
		<Form.Field {form} name="name" class="flex-1">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Circle name</Form.Label>
					<Input {...props} bind:value={$formData.name} placeholder="Climbing Crew" />
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>
	</div>

	<div class="space-y-1.5">
		<span class="text-sm font-medium"
			>Invite people <span class="text-muted-foreground">(optional)</span></span
		>
		<MemberPicker bind:value={emails} />
		<p class="text-xs text-muted-foreground">
			Pick friends you've already added, or type any email — we'll invite anyone, even if they're
			not on Pendi yet.
		</p>
	</div>

	{#if error}<p class="text-sm text-destructive">{error}</p>{/if}

	<Form.Button disabled={$submitting} class="w-full">
		{$submitting ? 'Creating…' : 'Create circle'}
	</Form.Button>
</form>
