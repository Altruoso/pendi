<script lang="ts">
	// Configure the Showcase widget: pick one or many media (images + videos),
	// order them, choose how they advance (in order / shuffle), the transition, the
	// speed, and the fit — then Save writes it all to the widget's config. Tapping
	// media toggles it in/out of the slideshow; the selected strip shows the order
	// and lets you reorder/remove. Upload adds a new piece and selects it. Media is
	// full-fidelity (APNG, animated WebP, alpha GIF, video all keep quality).
	// Server-bound, like the rest of the library; degrades to a teach panel.
	import * as Dialog from '@pendi/ui/dialog';
	import { Button } from '@pendi/ui/button';
	import { cn } from '@pendi/ui/utils';
	import {
		LoaderCircle,
		Upload,
		Trash2,
		ImageIcon,
		X,
		ChevronLeft,
		ChevronRight
	} from '@lucide/svelte';
	import type { LibraryItem } from '@pendi/types';
	import { MEDIA_TRANSITIONS, type MediaTransition, type MediaOrder } from '@pendi/widgets';
	import { api, ServerRequiredError } from '$lib/api.js';
	import { uploadLibraryMedia, isLibraryMediaAccepted } from '$lib/message-attachments.js';
	import { mediaLibrary } from '$lib/media-library.svelte.js';

	export interface ShowcaseConfig {
		libraryItemId?: string;
		libraryItemIds: string[];
		order: MediaOrder;
		transition: MediaTransition;
		intervalMs: number;
		fit: 'cover' | 'contain';
	}

	let {
		open = $bindable(false),
		initial = {},
		onsave
	}: {
		open?: boolean;
		/** The widget's current config, so re-opening pre-fills the selection. */
		initial?: Record<string, unknown>;
		onsave: (cfg: ShowcaseConfig) => void;
	} = $props();

	const SPEEDS = [
		{ ms: 3000, label: '3s' },
		{ ms: 5000, label: '5s' },
		{ ms: 8000, label: '8s' },
		{ ms: 12000, label: '12s' }
	];
	const ACCEPT = 'image/png,image/apng,image/jpeg,image/gif,image/webp,video/mp4,video/webm';
	const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

	let items = $state<LibraryItem[]>([]);
	let selectedIds = $state<string[]>([]);
	let order = $state<MediaOrder>('sequential');
	let transition = $state<MediaTransition>('fade');
	let intervalMs = $state(5000);
	let fit = $state<'cover' | 'contain'>('cover');

	let loadedOnce = false;
	let loading = $state(false);
	let unavailable = $state(false);
	let uploading = $state(false);
	let progress = $state(0);
	let error = $state('');

	// Seed the controls from the widget's current config each time the dialog opens.
	let wasOpen = false;
	$effect(() => {
		if (open && !wasOpen) seed();
		wasOpen = open;
	});

	function seed() {
		const list = Array.isArray(initial.libraryItemIds)
			? initial.libraryItemIds.filter((x): x is string => typeof x === 'string')
			: typeof initial.libraryItemId === 'string'
				? [initial.libraryItemId]
				: [];
		selectedIds = [...list];
		order = initial.order === 'random' ? 'random' : 'sequential';
		transition =
			typeof initial.transition === 'string' &&
			MEDIA_TRANSITIONS.includes(initial.transition as MediaTransition)
				? (initial.transition as MediaTransition)
				: 'fade';
		intervalMs =
			typeof initial.intervalMs === 'number' && initial.intervalMs > 0 ? initial.intervalMs : 5000;
		fit = initial.fit === 'contain' ? 'contain' : 'cover';
		error = '';
		void load();
	}

	async function load() {
		if (loadedOnce) {
			pruneSelection();
			return;
		}
		loadedOnce = true;
		loading = true;
		try {
			items = await api.listLibraryItems(['media']);
			pruneSelection();
		} catch (e) {
			if (e instanceof ServerRequiredError) unavailable = true;
		} finally {
			loading = false;
		}
	}

	/** Drop selected ids whose media was deleted from the library. */
	function pruneSelection() {
		if (!items.length) return;
		const have = new Set(items.map((i) => i.id));
		const kept = selectedIds.filter((id) => have.has(id));
		if (kept.length !== selectedIds.length) selectedIds = kept;
	}

	const selectedItems = $derived(
		selectedIds.map((id) => items.find((i) => i.id === id)).filter((i): i is LibraryItem => !!i)
	);

	function toggle(item: LibraryItem) {
		if (selectedIds.includes(item.id)) {
			selectedIds = selectedIds.filter((id) => id !== item.id);
		} else {
			mediaLibrary.prime(item);
			selectedIds = [...selectedIds, item.id];
		}
	}

	function move(id: string, dir: -1 | 1) {
		const i = selectedIds.indexOf(id);
		const j = i + dir;
		if (i < 0 || j < 0 || j >= selectedIds.length) return;
		const next = [...selectedIds];
		[next[i], next[j]] = [next[j], next[i]];
		selectedIds = next;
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
			mediaLibrary.prime(created);
			selectedIds = [...selectedIds, created.id]; // auto-add a fresh upload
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
		selectedIds = selectedIds.filter((id) => id !== item.id);
		mediaLibrary.invalidate(item.id);
		try {
			await api.deleteLibraryItem(item.id);
		} catch {
			items = prev; // restore on failure
		}
	}

	function save() {
		if (!selectedIds.length) return;
		onsave({
			libraryItemIds: selectedIds,
			libraryItemId: undefined, // clear the legacy single-item key
			order,
			transition,
			intervalMs,
			fit
		});
		open = false;
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="max-h-[88vh] overflow-y-auto sm:max-w-lg">
		<Dialog.Header>
			<Dialog.Title>Showcase</Dialog.Title>
			<Dialog.Description>
				Pick one photo or video, or several for a slideshow. Up to 25&nbsp;MB each; GIFs, animated
				WebP, transparent PNGs and video all keep their full quality.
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

			<!-- Selected order strip -->
			{#if selectedItems.length}
				<div>
					<p class="mb-1.5 text-xs font-medium text-muted-foreground">
						In your slideshow ({selectedItems.length}){selectedItems.length > 1
							? order === 'random'
								? ' · shuffled'
								: ' · in this order'
							: ''}
					</p>
					<div class="flex gap-2 overflow-x-auto pb-1">
						{#each selectedItems as item, i (item.id)}
							<div class="group relative size-16 shrink-0 overflow-hidden rounded-lg border">
								{#if item.mimeType.startsWith('video/')}
									<video
										src={item.url}
										muted
										playsinline
										preload="metadata"
										class="size-full object-cover"
									></video>
								{:else}
									<img src={item.url} alt="" class="size-full object-cover" />
								{/if}
								<span
									class="absolute top-0.5 left-0.5 flex size-4 items-center justify-center rounded-full bg-primary text-[9px] font-semibold text-primary-foreground"
									>{i + 1}</span
								>
								<button
									type="button"
									onclick={() => toggle(item)}
									aria-label="Remove from slideshow"
									class="absolute top-0.5 right-0.5 rounded-full bg-foreground/60 p-0.5 text-background"
								>
									<X class="size-3" />
								</button>
								{#if order === 'sequential' && selectedItems.length > 1}
									<div
										class="absolute inset-x-0 bottom-0 flex justify-between bg-foreground/50 opacity-0 transition-opacity group-hover:opacity-100"
									>
										<button
											type="button"
											onclick={() => move(item.id, -1)}
											disabled={i === 0}
											aria-label="Move earlier"
											class="p-0.5 text-background disabled:opacity-30"
										>
											<ChevronLeft class="size-3.5" />
										</button>
										<button
											type="button"
											onclick={() => move(item.id, 1)}
											disabled={i === selectedItems.length - 1}
											aria-label="Move later"
											class="p-0.5 text-background disabled:opacity-30"
										>
											<ChevronRight class="size-3.5" />
										</button>
									</div>
								{/if}
							</div>
						{/each}
					</div>
				</div>
			{/if}

			<!-- Slideshow options (matter once there's more than one) -->
			{#if selectedItems.length > 1}
				<div class="grid grid-cols-2 gap-3">
					<div>
						<p class="mb-1 text-xs font-medium text-muted-foreground">Order</p>
						<div class="flex gap-1">
							{#each [{ v: 'sequential', l: 'In order' }, { v: 'random', l: 'Shuffle' }] as o (o.v)}
								<button
									type="button"
									onclick={() => (order = o.v as MediaOrder)}
									class={cn(
										'flex-1 rounded-md border px-2 py-1 text-xs transition-colors',
										order === o.v
											? 'border-primary bg-primary/10 text-primary'
											: 'text-muted-foreground hover:bg-muted'
									)}>{o.l}</button
								>
							{/each}
						</div>
					</div>
					<div>
						<p class="mb-1 text-xs font-medium text-muted-foreground">Speed</p>
						<div class="flex gap-1">
							{#each SPEEDS as s (s.ms)}
								<button
									type="button"
									onclick={() => (intervalMs = s.ms)}
									class={cn(
										'flex-1 rounded-md border px-2 py-1 text-xs transition-colors',
										intervalMs === s.ms
											? 'border-primary bg-primary/10 text-primary'
											: 'text-muted-foreground hover:bg-muted'
									)}>{s.label}</button
								>
							{/each}
						</div>
					</div>
					<div class="col-span-2">
						<p class="mb-1 text-xs font-medium text-muted-foreground">Transition</p>
						<div class="flex gap-1">
							{#each MEDIA_TRANSITIONS as t (t)}
								<button
									type="button"
									onclick={() => (transition = t)}
									class={cn(
										'flex-1 rounded-md border px-2 py-1 text-xs transition-colors',
										transition === t
											? 'border-primary bg-primary/10 text-primary'
											: 'text-muted-foreground hover:bg-muted'
									)}>{cap(t)}</button
								>
							{/each}
						</div>
					</div>
				</div>
			{/if}

			<!-- Fit (matters for any selection) -->
			{#if selectedItems.length}
				<div>
					<p class="mb-1 text-xs font-medium text-muted-foreground">Fit</p>
					<div class="flex gap-1">
						{#each [{ v: 'cover', l: 'Fill' }, { v: 'contain', l: 'Fit' }] as f (f.v)}
							<button
								type="button"
								onclick={() => (fit = f.v as 'cover' | 'contain')}
								class={cn(
									'flex-1 rounded-md border px-2 py-1 text-xs transition-colors',
									fit === f.v
										? 'border-primary bg-primary/10 text-primary'
										: 'text-muted-foreground hover:bg-muted'
								)}>{f.l}</button
							>
						{/each}
					</div>
				</div>
			{/if}

			<!-- Library grid -->
			<div class="grid grid-cols-3 gap-2 sm:grid-cols-4">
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
						{@const pos = selectedIds.indexOf(item.id)}
						<div class="group relative overflow-hidden rounded-lg border">
							<button
								type="button"
								class={cn(
									'block size-full ring-inset transition-[box-shadow]',
									pos >= 0 && 'ring-2 ring-primary'
								)}
								onclick={() => toggle(item)}
								aria-label={pos >= 0 ? 'Remove from slideshow' : 'Add to slideshow'}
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
							{#if pos >= 0}
								<span
									class="pointer-events-none absolute top-1 left-1 flex size-5 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground"
									>{pos + 1}</span
								>
							{/if}
							{#if item.owned}
								<button
									type="button"
									onclick={() => remove(item)}
									aria-label="Delete from library"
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
					Nothing here yet. Upload a photo or video to show it off.
				</p>
			{/if}

			<Dialog.Footer class="gap-2">
				<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
				<Button onclick={save} disabled={!selectedIds.length}>
					Save{selectedIds.length > 1 ? ` (${selectedIds.length})` : ''}
				</Button>
			</Dialog.Footer>
		{/if}
	</Dialog.Content>
</Dialog.Root>
