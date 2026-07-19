<script lang="ts">
	// The shared library-media picker: the selected-order strip plus the library
	// grid (upload / select / reorder / delete), extracted from the Showcase
	// widget's config so other surfaces (the app-wide background in Settings ›
	// Appearance) reuse the exact same picking machinery instead of growing a
	// second one. Tapping media toggles it in/out of the bound selection; the
	// strip shows order and lets you reorder/remove. All asset I/O goes through
	// the app-injected `library` capability (the package never reaches the API
	// client); with no server it degrades to a teach panel.
	import { cn } from '@pendi/ui/utils';
	import {
		LoaderCircle,
		Upload,
		Trash2,
		ImageIcon,
		X,
		ChevronLeft,
		ChevronRight,
		Play
	} from '@lucide/svelte';
	import type { LibraryItem } from '@pendi/types';
	import type { WidgetLibrary } from './types.js';

	const ACCEPT = 'image/png,image/apng,image/jpeg,image/gif,image/webp,video/mp4,video/webm';

	let {
		library,
		selectedIds = $bindable([]),
		reorderable = true,
		noun = 'slideshow'
	}: {
		/** App-injected asset operations; absent in local-only modes. */
		library?: WidgetLibrary;
		/** The bound selection, in display order. */
		selectedIds?: string[];
		/** Show the move-earlier/later arrows on the strip (order matters). */
		reorderable?: boolean;
		/** What the selection is for, spoken in labels ("slideshow", "background"). */
		noun?: string;
	} = $props();

	let items = $state<LibraryItem[]>([]);
	let loading = $state(false);
	let unavailable = $state(false);
	let uploading = $state(false);
	let progress = $state(0);
	let error = $state('');

	// Load once per mount (the picker mounts when its dialog/sheet opens).
	$effect(() => {
		void load();
	});

	async function load() {
		if (!library) {
			unavailable = true;
			return;
		}
		loading = true;
		try {
			items = await library.list(['media']);
			pruneSelection();
		} catch {
			unavailable = true;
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
		if (!f || !library) return;
		error = '';
		uploading = true;
		progress = 0;
		try {
			const created = await library.uploadMedia(f, (p) => (progress = p));
			items = [created, ...items];
			selectedIds = [...selectedIds, created.id]; // auto-add a fresh upload
		} catch (err) {
			error = err instanceof Error ? err.message : 'Upload failed';
		} finally {
			uploading = false;
			progress = 0;
		}
	}

	async function remove(item: LibraryItem) {
		if (!library) return;
		const prev = items;
		items = items.filter((i) => i.id !== item.id);
		selectedIds = selectedIds.filter((id) => id !== item.id);
		try {
			await library.deleteItem(item.id);
		} catch {
			items = prev; // restore on failure
		}
	}
</script>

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
				In your {noun} ({selectedItems.length}){selectedItems.length > 1
					? reorderable
						? ' · in this order'
						: ' · shuffled'
					: ''}
			</p>
			<div class="scroll-fade-x -mx-1 flex gap-2 overflow-x-auto px-3 pb-1 [--scroll-fade:12px]">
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
							aria-label="Remove from {noun}"
							class="absolute top-0.5 right-0.5 rounded-full bg-foreground/60 p-0.5 text-background"
						>
							<X class="size-3" />
						</button>
						{#if reorderable && selectedItems.length > 1}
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
			<input type="file" accept={ACCEPT} class="hidden" disabled={uploading} onchange={onFile} />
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
						aria-label={pos >= 0 ? `Remove from ${noun}` : `Add to ${noun}`}
					>
						{#if item.mimeType.startsWith('video/')}
							<!-- A still first frame + play glyph, like the strip above — a grid of
							     simultaneously autoplaying videos is heavy and distracting. -->
							<video
								src={item.url}
								muted
								playsinline
								preload="metadata"
								class="aspect-square w-full object-cover"
							></video>
							<span class="pointer-events-none absolute inset-0 flex items-center justify-center">
								<span class="rounded-full bg-foreground/50 p-1.5 text-background">
									<Play class="size-4" />
								</span>
							</span>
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
{/if}
