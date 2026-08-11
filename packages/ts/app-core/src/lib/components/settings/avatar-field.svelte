<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import * as Avatar from '@pendi/ui/avatar';
	import Loader from '@pendi/ui/loader';
	import { Button } from '@pendi/ui/button';
	import { Label } from '@pendi/ui/label';
	import { Upload, Trash2 } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { uploadAvatar, fetchAvatarUrl, deleteAvatar } from '$lib/avatar.js';
	import { errorMessage } from '$lib/error-message.js';
	import { ACCOUNT_ERROR } from '$lib/account-copy.js';
	import { avatarSignal } from '$lib/avatar-signal.svelte.js';

	let { name = '' }: { name?: string } = $props();

	let fileInput = $state<HTMLInputElement | null>(null);
	let url = $state<string | null>(null);
	let busy = $state(false);

	const initials = $derived(
		name
			.trim()
			.split(/\s+/)
			.map((s) => s[0])
			.filter(Boolean)
			.slice(0, 2)
			.join('')
			.toUpperCase() || '🙂'
	);

	const revoke = () => {
		if (url) URL.revokeObjectURL(url);
	};

	onMount(async () => {
		try {
			url = await fetchAvatarUrl();
		} catch {
			/* leave the fallback showing */
		}
	});
	onDestroy(revoke);

	async function onSelected(e: Event) {
		const file = (e.target as HTMLInputElement).files?.[0];
		if (!file) return;
		busy = true;
		try {
			await uploadAvatar(file);
			revoke();
			url = URL.createObjectURL(file);
			avatarSignal.bump(); // refresh the bottom-nav avatar (web + native)
			toast.success('Photo updated');
		} catch (err) {
			toast.error(errorMessage(err, ACCOUNT_ERROR.savePhoto));
		} finally {
			busy = false;
			if (fileInput) fileInput.value = '';
		}
	}

	async function remove() {
		busy = true;
		try {
			await deleteAvatar();
			revoke();
			url = null;
			avatarSignal.bump(); // refresh the bottom-nav avatar (web + native)
			toast.success('Photo removed');
		} catch {
			toast.error('Could not remove photo');
		} finally {
			busy = false;
		}
	}
</script>

<div class="space-y-2">
	<Label>Profile photo</Label>
	<div class="flex items-center gap-4">
		<Avatar.Root class="size-16">
			{#if url}
				<Avatar.Image src={url} alt="Your profile photo" />
			{/if}
			<Avatar.Fallback class="text-lg font-medium">{initials}</Avatar.Fallback>
		</Avatar.Root>
		<div class="space-y-1.5">
			<input
				bind:this={fileInput}
				type="file"
				accept="image/png,image/jpeg,image/webp,image/gif"
				class="hidden"
				onchange={onSelected}
			/>
			<div class="flex gap-2">
				<Button
					type="button"
					variant="outline"
					size="sm"
					disabled={busy}
					onclick={() => fileInput?.click()}
				>
					{#if busy}
						<Loader size="sm" />
					{:else}
						<Upload class="size-4" />
					{/if}
					{url ? 'Change' : 'Add photo'}
				</Button>
				{#if url}
					<Button
						type="button"
						variant="ghost"
						size="sm"
						class="text-destructive"
						disabled={busy}
						onclick={remove}
					>
						<Trash2 class="size-4" /> Remove
					</Button>
				{/if}
			</div>
			<p class="text-xs text-muted-foreground">PNG, JPG, WebP or GIF · up to 2 MB.</p>
		</div>
	</div>
</div>
