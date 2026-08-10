<script lang="ts">
	import { onDestroy } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { type Circle } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Button } from '@pendi/ui/button';
	import { Upload, Trash2 } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { errorMessage } from '$lib/error-message.js';
	import { SOCIAL_FALLBACK } from '$lib/social-copy.js';
	// The request schema itself, plus the emoji field's own words — see
	// `circle-form.ts` for why that one field could not take the shared sentence.
	import { CreateCircleForm } from './circle-form.js';
	import MemberPicker from './member-picker.svelte';
	import CircleAvatar from './circle-avatar.svelte';

	let { onCreated }: { onCreated: (c: Circle) => void } = $props();

	let emails = $state<string[]>([]);
	let error = $state('');

	// Optional photo: held client-side and uploaded right after the circle is
	// created (the circle id doesn't exist until then). The emoji stays the
	// fallback shown until a photo lands.
	let iconInput = $state<HTMLInputElement | null>(null);
	let iconFile = $state<File | null>(null);
	let iconPreview = $state<string | null>(null);

	function revokePreview() {
		if (iconPreview) URL.revokeObjectURL(iconPreview);
	}
	onDestroy(revokePreview);

	function onIconSelected(e: Event) {
		const file = (e.target as HTMLInputElement).files?.[0];
		if (!file) return;
		revokePreview();
		iconFile = file;
		iconPreview = URL.createObjectURL(file);
	}

	function clearIcon() {
		revokePreview();
		iconFile = null;
		iconPreview = null;
		if (iconInput) iconInput.value = '';
	}

	const form = superForm(defaults(zod4(CreateCircleForm)), {
		SPA: true,
		resetForm: false,
		validators: zod4Client(CreateCircleForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			error = '';
			try {
				let circle = await api.createCircle({
					name: f.data.name,
					...(f.data.emoji ? { emoji: f.data.emoji } : {}),
					...(emails.length ? { inviteEmails: emails } : {})
				});
				// The circle exists now; attach the photo if one was picked. A failed
				// upload shouldn't lose the circle — surface it and let them retry from
				// the circle's settings.
				if (iconFile) {
					try {
						circle = await api.uploadCircleIcon(circle.id, iconFile);
					} catch (e) {
						// The dialog closes on onCreated, so a toast outlives it — the photo
						// can still be added later from the circle's settings.
						//
						// The headline carries the half that is easy to lose: the circle
						// exists. Putting the reason in the description means the API's own
						// "Image must be 2 MB or smaller" still gets read, without it
						// replacing the news that nothing else was lost.
						toast.error("Circle made — the photo didn't upload", {
							description: errorMessage(e, SOCIAL_FALLBACK.circlePhotoLater)
						});
					}
				}
				emails = [];
				clearIcon();
				onCreated(circle);
			} catch (e) {
				error = errorMessage(e, SOCIAL_FALLBACK.circleCreate);
			}
		}
	});
	const { form: formData, enhance, submitting } = form;
</script>

<form method="POST" use:enhance class="space-y-4">
	<div class="flex items-center gap-4">
		<CircleAvatar
			iconUrl={iconPreview}
			emoji={$formData.emoji}
			name={$formData.name}
			class="size-16"
			fallbackClass="text-2xl"
		/>
		<div class="space-y-1.5">
			<input
				bind:this={iconInput}
				type="file"
				accept="image/png,image/jpeg,image/webp,image/gif"
				class="hidden"
				onchange={onIconSelected}
			/>
			<div class="flex gap-2">
				<Button type="button" variant="outline" size="sm" onclick={() => iconInput?.click()}>
					<Upload class="size-4" />
					{iconPreview ? 'Change photo' : 'Add a photo'}
				</Button>
				{#if iconPreview}
					<Button
						type="button"
						variant="ghost"
						size="sm"
						class="text-destructive"
						onclick={clearIcon}
					>
						<Trash2 class="size-4" /> Remove
					</Button>
				{/if}
			</div>
			<p class="text-xs text-muted-foreground">Optional · PNG, JPG, WebP or GIF, up to 2 MB.</p>
		</div>
	</div>

	<!-- `items-start` so a wrapped error under one field never stretches the other
	     field's input to match it. -->
	<div class="flex items-start gap-2">
		<!-- No `maxlength`: the ceiling is 8 UTF-16 units, which is not a shape a
		     person can see. A pasted 👨‍👩‍👧‍👦 is 11 of them, and a hard stop would have
		     kept the first 8 — handing back 👨‍👩‍👧, a family with a child missing, and
		     saying nothing. `circle-form.ts` refuses it out loud instead, in words
		     that name the emoji rather than the count nobody can see.
		     The width moved from the field to the input so the refusal has somewhere
		     to be read: a sentence wrapped inside a 4rem column is a column of
		     single words, and `shrink-0` keeps the box 4rem until there is one. -->
		<Form.Field {form} name="emoji" class="shrink-0">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Emoji</Form.Label>
					<Input
						{...props}
						bind:value={$formData.emoji}
						placeholder="👥"
						class="w-16 text-center"
					/>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors class="w-32" />
		</Form.Field>
		<Form.Field {form} name="name" class="min-w-0 flex-1">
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
