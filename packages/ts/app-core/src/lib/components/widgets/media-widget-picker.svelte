<script lang="ts">
	// Picker for the Showcase widget: browse the media you've added (images +
	// videos), upload a new one, or remove one. Choosing an item (or finishing an
	// upload) hands it back so the board stores its id on the widget. Media is
	// stored full-fidelity — APNG, animated WebP, alpha GIF and video all render
	// true. Server-bound, like the rest of the library; degrades to a teach panel.
	import * as Dialog from '@pendi/ui/dialog';
	import { LoaderCircle, Upload, Trash2, ImageIcon } from '@lucide/svelte';
	import type { LibraryItem } from '@pendi/types';
	import { api, ServerRequiredError } from '$lib/api.js';
	import { uploadLibraryMedia, isLibraryMediaAccepted } from '$lib/message-attachments.js';
	import { mediaLibrary } from '$lib/media-library.svelte.js';

	let {
		open = $bindable(false),
		onpick
	}: {
		open?: boolean;
		onpick: (item: LibraryItem) => void;
	} = $props();

	let items = $state<LibraryItem[]>([]);
	let loadedOnce = false;
	let loading = $state(false);
	let unavailable = $state(false);
	let uploading = $state(false);
	let progress = $state(0);
	let error = $state('');

	const ACCEPT = 'image/png,image/apng,image/jpeg,image/gif,image/webp,video/mp4,video/webm';

	$effect(() => {
		if (open && !loadedOnce) void load();
	});

	async function load() {
		loadedOnce = true;
		loading = true;
		try {
			items = await api.listLibraryItems(['media']);
		} catch (e) {
			if (e instanceof ServerRequiredError) unavailable = true;
		} finally {
			loading = false;
		}
	}

	function choose(item: LibraryItem) {
		mediaLibrary.prime(item);
		onpick(item);
		open = false;
	}

	async function onFile(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const f = input.files?.[0];
		input.value = '';
		if (!f) return;
		const rejection = isLibraryMediaAccepted(f);
		if (rejection) {
			error = rejection;
			return;
		}
		error = '';
		uploading = true;
		progress = 0;
		try {
			const up = await uploadLibraryMedia(f, (p) => (progress = p));
			const created = await api.createLibraryItem({
				rawKey: up.rawKey,
				kind: 'media',
				scope: 'user',
				keywords: [],
				mimeType: up.mimeType,
				...(up.width ? { width: up.width } : {}),
				...(up.height ? { height: up.height } : {}),
				...(up.durationMs != null ? { durationMs: up.durationMs } : {})
			});
			items = [created, ...items];
			choose(created);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Upload failed';
		} finally {
			uploading = false;
			progress = 0;
		}
	}

	async function remove(item: LibraryItem) {
		const prev = items;
		items = items.filter((i) => i.id !== item.id);
		mediaLibrary.invalidate(item.id);
		try {
			await api.deleteLibraryItem(item.id);
		} catch {
			items = prev; // restore on failure
		}
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="max-h-[85vh] overflow-y-auto sm:max-w-lg">
		<Dialog.Header>
			<Dialog.Title>Choose media</Dialog.Title>
			<Dialog.Description>
				A photo or video for your Showcase. Up to 25&nbsp;MB — GIFs, animated WebP, transparent PNGs
				and video all keep their full quality.
			</Dialog.Description>
		</Dialog.Header>

		{#if unavailable}
			<div class="rounded-xl border bg-muted/40 p-6 text-center">
				<ImageIcon class="mx-auto mb-2 size-6 text-muted-foreground" />
				<p class="font-medium">The library needs a Pendi server.</p>
				<p class="mt-1 text-sm text-muted-foreground">
					Sign in to a hosted Pendi to upload and show your own media.
				</p>
			</div>
		{:else}
			{#if error}
				<p class="text-sm text-destructive">{error}</p>
			{/if}

			<div class="grid grid-cols-3 gap-2 sm:grid-cols-4">
				<!-- Upload tile -->
				<label
					class="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed bg-muted/30 text-muted-foreground transition-colors hover:bg-muted/50"
				>
					{#if uploading}
						<LoaderCircle class="size-5 animate-spin" />
						<span class="text-[10px]">{Math.round(progress * 100)}%</span>
					{:else}
						<Upload class="size-5" />
						<span class="text-[10px]">Upload</span>
					{/if}
					<input
						type="file"
						accept={ACCEPT}
						class="hidden"
						disabled={uploading}
						onchange={onFile}
					/>
				</label>

				{#if loading}
					<div
						class="col-span-2 flex items-center justify-center py-6 text-muted-foreground sm:col-span-3"
					>
						<LoaderCircle class="size-5 animate-spin" />
					</div>
				{:else}
					{#each items as item (item.id)}
						<div class="group relative overflow-hidden rounded-lg border">
							<button
								type="button"
								class="block size-full"
								onclick={() => choose(item)}
								aria-label="Use this media"
							>
								{#if item.mimeType.startsWith('video/')}
									<video
										src={item.url}
										muted
										loop
										autoplay
										playsinline
										preload="metadata"
										class="aspect-square w-full object-cover"
									></video>
								{:else}
									<img src={item.url} alt="" class="aspect-square w-full object-cover" />
								{/if}
							</button>
							{#if item.owned}
								<button
									type="button"
									onclick={() => remove(item)}
									aria-label="Delete"
									class="absolute top-1 right-1 rounded-full bg-foreground/60 p-1 text-background opacity-0 transition-opacity group-hover:opacity-100"
								>
									<Trash2 class="size-3.5" />
								</button>
							{/if}
						</div>
					{/each}
				{/if}
			</div>

			{#if !loading && !items.length}
				<p class="py-4 text-center text-sm text-muted-foreground">
					Nothing here yet — upload a photo or video to show it off.
				</p>
			{/if}
		{/if}
	</Dialog.Content>
</Dialog.Root>
