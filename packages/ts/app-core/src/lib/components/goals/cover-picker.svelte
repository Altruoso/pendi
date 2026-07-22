<script lang="ts" module>
	import type { LibraryItem } from '@pendi/types';

	/** What the user chose. Uploads resolve to a `library` choice: the file
	 *  lands in their library first, then the item is handed back to link. */
	export type CoverSelection =
		| { source: 'provider'; url: string }
		| { source: 'library'; item: LibraryItem };
</script>

<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { COVER_IMAGE_MAX_BYTES, COVER_IMAGE_MIME } from '@pendi/types';
	import { coverImageKey } from '@pendi/media-providers';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import Loader from '@pendi/ui/loader';
	import { Button } from '@pendi/ui/button';
	import { Upload } from '@lucide/svelte';
	import { api } from '$lib/api.js';

	// The one cover-choosing surface (watchlist dialog + pursuit editor):
	// alternatives from the content's own source, the user's image library,
	// and an upload door that lands in the library and links from there.
	// Sections render only when they have something to offer - no empty chrome.
	let {
		open = $bindable(false),
		currentUrl = null,
		currentItemId = null,
		loadOptions = null,
		onPick
	}: {
		open?: boolean;
		/** The art currently showing (rings the matching source option). */
		currentUrl?: string | null;
		/** The currently linked library item, if any (rings it in the grid). */
		currentItemId?: string | null;
		/** Source-alternatives loader; null when there is no source to ask
		 *  (a standalone pursuit, a not-yet-created one). */
		loadOptions?: (() => Promise<string[]>) | null;
		/** Commits the choice. Resolve closes the picker; a throw keeps it
		 *  open so the user can try again. */
		onPick: (choice: CoverSelection) => Promise<void>;
	} = $props();

	let options = $state<string[] | null>(null); // null = still loading
	let libraryItems = $state<LibraryItem[] | null>(null);
	let busy = $state(false);
	let fileInput = $state<HTMLInputElement | null>(null);

	// The ring compares images, not urls: the same poster arrives at
	// different CDN sizes (row art vs option grid), so strict equality would
	// never match. First match only - size variants share an image key.
	const ringedSourceIndex = $derived.by(() => {
		if (currentItemId || !currentUrl || !options?.length) return -1;
		const cur = coverImageKey(currentUrl);
		return options.findIndex((o) => coverImageKey(o) === cur);
	});

	// (Re)load both sections each time the picker opens.
	$effect(() => {
		if (!open) return;
		options = loadOptions ? null : [];
		libraryItems = null;
		loadOptions?.()
			.then((o) => (options = o))
			.catch(() => (options = []));
		api
			.listLibraryItems(['media'])
			.then(
				(items) => (libraryItems = items.filter((i) => i.owned && i.mimeType.startsWith('image/')))
			)
			.catch(() => (libraryItems = []));
	});

	async function commit(choice: CoverSelection) {
		if (busy) return;
		busy = true;
		try {
			await onPick(choice);
			open = false;
			toast.success('Cover updated.');
		} catch {
			toast.error("Couldn't set that cover.");
		} finally {
			busy = false;
		}
	}

	async function onFilePicked(e: Event) {
		const file = (e.target as HTMLInputElement).files?.[0];
		if (fileInput) fileInput.value = '';
		if (!file || busy) return;
		const mime = file.type.split(';')[0].trim().toLowerCase();
		if (!(COVER_IMAGE_MIME as readonly string[]).includes(mime)) {
			toast.error('A cover needs to be a PNG, JPG, WebP or GIF image.');
			return;
		}
		if (file.size > COVER_IMAGE_MAX_BYTES) {
			toast.error('That image is over 25 MB. A smaller one will do nicely.');
			return;
		}
		busy = true;
		// The upload is the user's asset first: it joins their library, then
		// the fresh item is linked as the cover.
		let item: LibraryItem;
		try {
			item = await api.saveMedia({
				bytes: await file.arrayBuffer(),
				mimeType: mime
			});
		} catch {
			toast.error("Couldn't upload that image.");
			busy = false;
			return;
		}
		// Show the new item in the grid right away (link success or not), so a
		// retry is a tap on it - never a duplicate upload.
		libraryItems = [item, ...(libraryItems ?? []).filter((i) => i.id !== item.id)];
		try {
			await onPick({ source: 'library', item });
			open = false;
			toast.success('Cover updated.');
		} catch {
			toast.error(
				"The image is in your library, but linking it didn't stick. Tap it to try again."
			);
		} finally {
			busy = false;
		}
	}
</script>

{#snippet coverTile(
	url: string,
	ringed: boolean,
	pick: () => void,
	label: string,
	badge: string | null
)}
	<button
		type="button"
		class={`relative h-24 w-16 shrink-0 overflow-hidden rounded-lg border transition-shadow focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50 ${ringed ? 'ring-2 ring-primary' : 'hover:ring-2 hover:ring-primary/40'}`}
		disabled={busy}
		aria-label={label}
		aria-pressed={ringed}
		onclick={pick}
	>
		<img src={url} alt="" loading="lazy" class="h-full w-full object-cover" />
		{#if badge}
			<span
				class="absolute inset-x-0 bottom-0 bg-background/80 py-0.5 text-center text-[10px] leading-none text-muted-foreground"
			>
				{badge}
			</span>
		{/if}
	</button>
{/snippet}

<ResponsiveModal
	bind:open
	title="Choose a cover"
	description="From the source, your library, or a fresh upload."
	contentClass="sm:max-w-md"
>
	<div class="space-y-5">
		{#if loadOptions && options === null}
			<!-- Skeleton shaped like the option row while the source answers. -->
			<div class="space-y-2">
				<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					From the source
				</p>
				<div class="flex flex-wrap gap-2">
					{#each [0, 1, 2, 3] as i (i)}
						<div class="h-24 w-16 animate-pulse rounded-lg bg-muted"></div>
					{/each}
				</div>
			</div>
		{:else if options?.length}
			<div class="space-y-2">
				<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					From the source
				</p>
				<div class="flex flex-wrap gap-2">
					{#each options as u, i (u)}
						{@render coverTile(
							u,
							i === ringedSourceIndex,
							() => void commit({ source: 'provider', url: u }),
							`Cover option ${i + 1} of ${options.length}${i === 0 ? ', the source default' : ''}`,
							i === 0 ? 'Default' : null
						)}
					{/each}
				</div>
			</div>
		{/if}

		{#if libraryItems?.length}
			<div class="space-y-2">
				<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					From your library
				</p>
				<div class="flex flex-wrap gap-2">
					{#each libraryItems as item, i (item.id)}
						{@render coverTile(
							item.url,
							item.id === currentItemId,
							() => void commit({ source: 'library', item }),
							`Library image ${i + 1} of ${libraryItems.length}`,
							null
						)}
					{/each}
				</div>
			</div>
		{/if}

		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Upload new</p>
			<input
				bind:this={fileInput}
				type="file"
				accept="image/png,image/jpeg,image/webp,image/gif"
				class="hidden"
				onchange={onFilePicked}
			/>
			<Button
				type="button"
				variant="outline"
				class="h-11 gap-1.5"
				disabled={busy}
				onclick={() => fileInput?.click()}
			>
				{#if busy}
					<Loader size="sm" />
				{:else}
					<Upload class="size-4" />
				{/if}
				Upload an image
			</Button>
			<p class="text-xs text-muted-foreground">
				PNG, JPG, WebP or GIF. It joins your library, so you can reuse it anywhere.
			</p>
		</div>
	</div>
</ResponsiveModal>
