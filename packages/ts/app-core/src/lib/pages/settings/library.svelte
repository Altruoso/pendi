<script lang="ts">
	// Settings › Library — the shared upload/management panel for custom emoji,
	// stickers, and saved gifs. An emoji and a sticker are the same asset (one
	// upload, a kind that's only a size hint); the file is transcoded to WebP
	// server-side. Keywords power the `:`-autocomplete in chat. Follows the
	// project rule: superforms + shadcn Form for the metadata; the file + its
	// presigned upload are handled imperatively alongside.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { z } from 'zod';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import * as Form from '@pendi/ui/form';
	import Loader from '@pendi/ui/loader';
	import { Input } from '@pendi/ui/input';
	import ChipSelect from '@pendi/ui/chip-select';
	import { Button } from '@pendi/ui/button';
	import { Skeleton, SkeletonRow } from '@pendi/ui/skeleton';
	import { cn } from '@pendi/ui/utils';
	import { Trash2, Upload, Download, Sticker, Smile, Sprout, TreePine } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { SHORTCODE_RE, libraryMediaExt, type LibraryItem } from '@pendi/types';
	import { api, ServerRequiredError } from '$lib/api.js';
	import { errorMessage } from '$lib/error-message.js';
	import { LIBRARY_ERROR } from './library-copy.js';
	import { runtime } from '$lib/runtime.js';
	import { downloadBlob } from '$lib/download.js';
	import { emojiCatalog } from '$lib/emoji-catalog.svelte.js';
	import { mediaLibrary } from '$lib/media-library.svelte.js';
	import { openTreeStudio, consumePendingTree, offerTreeReturn } from '$lib/tree-studio.js';
	import {
		uploadLibraryRaw,
		isLibraryAssetAccepted,
		saveLibraryMediaItem,
		isLibraryMediaAccepted
	} from '$lib/message-attachments.js';

	// On-device (native, no account/server) only the locally-persisted kinds
	// exist — the local API stores trees + Showcase media inline and rejects the
	// chat/server-bound emoji/sticker/gif kinds. So on-device we request just
	// those kinds and hide the emoji/sticker/gif upload + sections entirely.
	const onDevice = runtime.mode() === 'on-device';

	const KINDS = [
		{ value: 'emoji' as const, label: 'Emoji', icon: Smile },
		{ value: 'sticker' as const, label: 'Sticker', icon: Sticker },
		{ value: 'gif' as const, label: 'GIF', icon: Sticker }
	];

	const AddForm = z
		.object({
			kind: z.enum(['emoji', 'sticker', 'gif']),
			shortcode: z.string().trim().toLowerCase().default(''),
			keywords: z.array(z.string()).max(20).default([])
		})
		.superRefine((d, ctx) => {
			if (d.kind !== 'gif' && !SHORTCODE_RE.test(d.shortcode)) {
				ctx.addIssue({
					code: 'custom',
					path: ['shortcode'],
					message: '2–32 chars: a–z, 0–9, _ + -'
				});
			}
		});

	const form = superForm(defaults({ kind: 'emoji', shortcode: '', keywords: [] }, zod4(AddForm)), {
		SPA: true,
		resetForm: false,
		dataType: 'json',
		validators: zod4Client(AddForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			if (!file) {
				error = 'Choose an image first.';
				return;
			}
			error = '';
			uploading = true;
			try {
				const rawKey = await uploadLibraryRaw(file, (p) => (progress = p));
				const created = await api.createLibraryItem({
					rawKey,
					kind: f.data.kind,
					scope: 'user',
					...(f.data.kind !== 'gif' ? { shortcode: f.data.shortcode } : {}),
					keywords: f.data.keywords
				});
				items = [created, ...items];
				clearFile();
				$formData.shortcode = '';
				$formData.keywords = [];
				void emojiCatalog.refreshSelf();
			} catch (e) {
				// `errorMessage` rather than `e.message`: the upload's own refusals are
				// the useful ones ("That shortcode is already taken", "File is too
				// large") and they still show, but they used to arrive wrapped in the
				// wire line, and this slot is inline — whatever lands here SITS under
				// the form until the next attempt rather than passing like a toast.
				error = errorMessage(e, LIBRARY_ERROR.addItem);
			} finally {
				uploading = false;
				progress = 0;
			}
		}
	});
	const { form: formData, enhance, submitting } = form;

	let items = $state<LibraryItem[]>([]);
	let loading = $state(true);
	let unavailable = $state(false);
	let file = $state<File | null>(null);
	let previewUrl = $state('');
	let uploading = $state(false);
	let progress = $state(0);
	let error = $state('');

	let mediaUploading = $state(false);
	let mediaProgress = $state(0);
	let mediaError = $state('');

	const emojiItems = $derived(items.filter((i) => i.kind === 'emoji' || i.kind === 'sticker'));
	const gifItems = $derived(items.filter((i) => i.kind === 'gif'));
	const mediaItems = $derived(items.filter((i) => i.kind === 'media'));
	const treeItems = $derived(items.filter((i) => i.kind === 'tree'));

	onMount(async () => {
		// Returning from the Tree Studio? Finish the save before listing. A handoff
		// grown FOR the phone (the mobile web handoff's app=1 studio session) must
		// not end here: route home, where Today offers the "Return to Pendi" card.
		const saved = await consumePendingTree().catch(() => null);
		if (saved?.origin === 'app') {
			offerTreeReturn(saved.item.id);
			void goto(resolve('/'));
		}
		try {
			// On-device: ask only for the kinds the local store keeps (trees +
			// Showcase media) so we never hit the server-only path. Hosted: all kinds.
			items = onDevice
				? await api.listLibraryItems(['tree', 'media'])
				: await api.listLibraryItems();
		} catch (e) {
			if (e instanceof ServerRequiredError) unavailable = true;
		} finally {
			loading = false;
		}
	});

	function onFile(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const f = input.files?.[0];
		input.value = '';
		if (!f) return;
		const rejection = isLibraryAssetAccepted(f);
		if (rejection) {
			error = rejection;
			return;
		}
		error = '';
		clearFile();
		file = f;
		previewUrl = URL.createObjectURL(f);
	}

	function clearFile() {
		if (previewUrl) URL.revokeObjectURL(previewUrl);
		previewUrl = '';
		file = null;
	}

	// Export a library asset to a real file. A `tree` becomes a standard multi-stage
	// .glb (decode the baked bundle, then GLTF-export via @pendi/florasynth, lazy so
	// THREE stays off the main bundle); everything else downloads its stored bytes.
	// The bytes come through runtime.assetBytes so the native shell's transport (not
	// the CORS-bound WebView fetch) reads cross-origin objects.
	let exporting = $state<string | null>(null);
	async function exportItem(item: LibraryItem) {
		exporting = item.id;
		try {
			const bytes = await runtime.assetBytes(item.url);
			if (item.kind === 'tree') {
				if (!item.treeSpec) throw new Error('This tree has no recipe to export.');
				const fs = await import('@pendi/florasynth');
				const baked = fs.decodeBakedTree(bytes);
				const preset = fs.presetOr(item.treeSpec.presetId);
				const glb = await fs.exportTreeGlb(baked, preset, {
					textureBaseUrl: '/florasynth/textures/'
				});
				downloadBlob(new Blob([glb], { type: 'model/gltf-binary' }), `${slugify(preset.name)}.glb`);
			} else {
				const name = item.shortcode || item.id;
				downloadBlob(
					new Blob([bytes], { type: item.mimeType }),
					`${name}.${libraryMediaExt(item.mimeType)}`
				);
			}
		} catch (e) {
			toast.error(errorMessage(e, LIBRARY_ERROR.exportItem));
		} finally {
			exporting = null;
		}
	}

	const slugify = (s: string) =>
		s
			.replace(/[^a-z0-9]+/gi, '-')
			.replace(/^-+|-+$/g, '')
			.toLowerCase() || 'tree';

	async function remove(item: LibraryItem) {
		const prev = items;
		items = items.filter((i) => i.id !== item.id);
		// Drop any cached Showcase resolution so a widget showing it flips to its
		// "gone" placeholder instead of a dead presigned url (harmless otherwise).
		mediaLibrary.invalidate(item.id);
		try {
			await api.deleteLibraryItem(item.id);
			void emojiCatalog.refreshSelf();
		} catch {
			items = prev; // restore on failure
		}
	}

	// Showcase media (full-fidelity images + video for the home widget) — its own
	// upload path: no shortcode, stored as-is (no transcode), 25 MB cap.
	async function onMediaFile(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const f = input.files?.[0];
		input.value = '';
		if (!f) return;
		const rejection = isLibraryMediaAccepted(f);
		if (rejection) {
			mediaError = rejection;
			return;
		}
		mediaError = '';
		mediaUploading = true;
		mediaProgress = 0;
		try {
			const created = await saveLibraryMediaItem(f, (p) => (mediaProgress = p));
			items = [created, ...items];
		} catch (err) {
			mediaError = errorMessage(err, LIBRARY_ERROR.addShowcaseMedia);
		} finally {
			mediaUploading = false;
			mediaProgress = 0;
		}
	}
</script>

<header class="mb-8 space-y-1">
	<h1 class="font-display text-2xl font-semibold tracking-tight">Library</h1>
	<p class="text-sm text-muted-foreground">
		{#if onDevice}
			Your trees and Showcase media, saved on this device for the home widget.
		{:else}
			Your custom emoji, stickers, saved gifs, Showcase media, and trees, all in one place.
		{/if}
	</p>
</header>

{#if unavailable && !onDevice}
	<div class="rounded-xl border bg-muted/40 p-6 text-center">
		<Sticker class="mx-auto mb-2 size-6 text-muted-foreground" />
		<p class="font-medium">The library needs a Pendi server.</p>
		<p class="mt-1 text-sm text-muted-foreground">
			Custom emoji & stickers sync through a hosted Pendi. Sign in to a server to manage them.
		</p>
	</div>
{:else}
	<!-- Upload form (emoji/sticker/gif) — chat assets, hosted only -->
	{#if !onDevice}
		<form method="POST" use:enhance class="mb-8 space-y-4 rounded-xl border p-4">
			<div class="flex items-start gap-4">
				<label
					class="flex size-24 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-dashed bg-muted/40 transition-colors hover:bg-muted"
				>
					{#if previewUrl}
						<img src={previewUrl} alt="" class="size-full object-contain" />
					{:else}
						<span class="flex flex-col items-center gap-1 text-muted-foreground">
							<Upload class="size-5" />
							<span class="text-[10px]">Choose</span>
						</span>
					{/if}
					<input
						type="file"
						accept="image/png,image/jpeg,image/gif,image/webp"
						class="hidden"
						onchange={onFile}
					/>
				</label>

				<div class="min-w-0 flex-1 space-y-3">
					<!-- Kind toggle (emoji = small sticker, sticker = large emoji).
					     Wraps on narrow phones so GIF never spills past the card edge. -->
					<div class="flex flex-wrap gap-1.5">
						{#each KINDS as k (k.value)}
							<button
								type="button"
								onclick={() => ($formData.kind = k.value)}
								class={cn(
									'flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm transition-colors',
									$formData.kind === k.value
										? 'border-primary bg-primary/10 text-primary'
										: 'text-muted-foreground hover:bg-muted'
								)}
							>
								<k.icon class="size-4" />
								{k.label}
							</button>
						{/each}
					</div>

					{#if $formData.kind !== 'gif'}
						<Form.Field {form} name="shortcode">
							<Form.Control>
								{#snippet children({ props })}
									<Form.Label>Shortcode</Form.Label>
									<Input
										{...props}
										bind:value={$formData.shortcode}
										placeholder="partyblob"
										class="font-mono"
										autocapitalize="none"
										autocorrect="off"
									/>
								{/snippet}
							</Form.Control>
							<Form.Description>
								Used as <code>:{$formData.shortcode || 'name'}:</code> in chat.
							</Form.Description>
							<Form.FieldErrors />
						</Form.Field>
					{/if}

					<Form.Field {form} name="keywords">
						<Form.Control>
							{#snippet children({ props })}
								<Form.Label
									>Keywords <span class="text-muted-foreground">(optional)</span></Form.Label
								>
								<ChipSelect
									id={props.id}
									bind:value={$formData.keywords}
									placeholder="Add a keyword and press Enter"
									aria-label="Keywords"
								/>
							{/snippet}
						</Form.Control>
						<Form.Description>
							Surfaces this in the <code>:</code> autocomplete even when the name doesn’t match. Type
							a word and press Enter.
						</Form.Description>
					</Form.Field>
				</div>
			</div>

			{#if error}
				<p class="text-sm text-destructive">{error}</p>
			{/if}

			<div class="flex items-center justify-end gap-3">
				{#if uploading}
					<span class="text-xs text-muted-foreground">{Math.round(progress * 100)}%</span>
				{/if}
				<Button type="submit" disabled={!file || uploading || $submitting}>
					{#if uploading}
						<Loader size="sm" />
					{/if}
					Add to library
				</Button>
			</div>
		</form>
	{/if}

	<!-- Management -->
	{#snippet exportOverlay(item: LibraryItem)}
		<button
			type="button"
			onclick={() => exportItem(item)}
			disabled={exporting === item.id}
			aria-label="Export"
			class="absolute top-1 left-1 grid size-9 place-items-center rounded-full bg-foreground/60 text-background opacity-100 transition-opacity disabled:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
		>
			{#if exporting === item.id}
				<Loader size="sm" />
			{:else}
				<Download class="size-3.5" />
			{/if}
		</button>
	{/snippet}

	{#if loading}
		<!-- Skeletons shaped like the settled sections: a row list, then tile grids. -->
		<div class="space-y-8" aria-busy="true">
			{#if !onDevice}
				<section class="space-y-3">
					<Skeleton class="h-3 w-28" />
					<div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
						<SkeletonRow class="border" />
						<SkeletonRow class="border" />
						<SkeletonRow class="border" />
					</div>
				</section>
			{/if}
			<section class="space-y-3">
				<Skeleton class="h-3 w-24" />
				<div class="grid grid-cols-3 gap-3 sm:grid-cols-4">
					{#each [0, 1, 2, 3] as i (i)}
						<Skeleton class="aspect-square rounded-lg" />
					{/each}
				</div>
			</section>
		</div>
	{:else}
		<div class="space-y-8">
			<!-- Emoji, stickers & gifs — chat assets, hosted only -->
			{#if !onDevice}
				{#if emojiItems.length}
					<section class="space-y-3">
						<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
							Emoji & stickers
						</h2>
						<div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
							{#each emojiItems as item (item.id)}
								<div class="flex items-center gap-3 rounded-xl border p-3">
									<img src={item.url} alt={item.shortcode} class="size-9 shrink-0 object-contain" />
									<span class="min-w-0 flex-1 truncate font-mono text-xs">
										{item.kind === 'sticker' ? `::${item.shortcode}::` : `:${item.shortcode}:`}
									</span>
									<button
										type="button"
										onclick={() => exportItem(item)}
										disabled={exporting === item.id}
										aria-label="Export"
										class="grid size-9 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
									>
										{#if exporting === item.id}
											<Loader size="sm" />
										{:else}
											<Download class="size-4" />
										{/if}
									</button>
									{#if item.owned}
										<button
											type="button"
											onclick={() => remove(item)}
											aria-label="Delete"
											class="grid size-9 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-destructive"
										>
											<Trash2 class="size-4" />
										</button>
									{/if}
								</div>
							{/each}
						</div>
					</section>
				{/if}

				{#if gifItems.length}
					<section class="space-y-3">
						<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
							Saved gifs
						</h2>
						<div class="grid grid-cols-3 gap-3 sm:grid-cols-4">
							{#each gifItems as item (item.id)}
								<div class="group relative overflow-hidden rounded-lg border bg-muted">
									<img
										src={item.previewUrl ?? item.url}
										alt=""
										class="aspect-square w-full object-cover"
									/>
									{@render exportOverlay(item)}
									{#if item.owned}
										<button
											type="button"
											onclick={() => remove(item)}
											aria-label="Delete"
											class="absolute top-1 right-1 grid size-9 place-items-center rounded-full bg-foreground/60 text-background opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100"
										>
											<Trash2 class="size-3.5" />
										</button>
									{/if}
								</div>
							{/each}
						</div>
					</section>
				{/if}
			{/if}

			<!-- Showcase media (full-fidelity images + video for the home widget) -->
			<section class="space-y-3">
				<div class="space-y-1">
					<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
						Showcase media
					</h2>
					<p class="text-sm text-muted-foreground">Photos &amp; video for the home widget</p>
				</div>
				{#if mediaError}
					<p class="text-sm text-destructive">{mediaError}</p>
				{/if}
				<div class="grid grid-cols-3 gap-3 sm:grid-cols-4">
					<label
						class="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed bg-muted/30 text-muted-foreground transition-colors hover:bg-muted/50"
					>
						{#if mediaUploading}
							<Loader size="md" />
							<span class="text-[10px]">{Math.round(mediaProgress * 100)}%</span>
						{:else}
							<Upload class="size-5" />
							<span class="text-[10px]">Upload</span>
						{/if}
						<input
							type="file"
							accept="image/png,image/apng,image/jpeg,image/gif,image/webp,video/mp4,video/webm"
							class="hidden"
							disabled={mediaUploading}
							onchange={onMediaFile}
						/>
					</label>
					{#each mediaItems as item (item.id)}
						<div class="group relative overflow-hidden rounded-lg border">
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
							{@render exportOverlay(item)}
							{#if item.owned}
								<button
									type="button"
									onclick={() => remove(item)}
									aria-label="Delete"
									class="absolute top-1 right-1 grid size-9 place-items-center rounded-full bg-foreground/60 text-background opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100"
								>
									<Trash2 class="size-3.5" />
								</button>
							{/if}
						</div>
					{/each}
				</div>
			</section>

			<!-- Trees (3D trees you grow in the Tree Studio for the home widget) -->
			<section class="space-y-3">
				<div class="space-y-1">
					<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Trees</h2>
					<p class="text-sm text-muted-foreground">Living 3D trees for the home widget</p>
				</div>
				<div class="grid grid-cols-3 gap-3 sm:grid-cols-4">
					<button
						type="button"
						onclick={() => openTreeStudio()}
						class="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed bg-gradient-to-b from-sky-50 to-emerald-50/40 text-muted-foreground transition-colors hover:from-sky-100/70"
					>
						<Sprout class="size-5" />
						<span class="text-[10px]">Grow a tree</span>
					</button>
					{#each treeItems as item (item.id)}
						<div
							class="group relative overflow-hidden rounded-lg border bg-gradient-to-b from-sky-50 to-emerald-50/40"
						>
							{#if item.previewUrl}
								<img src={item.previewUrl} alt="" class="aspect-square w-full object-contain" />
							{:else}
								<div
									class="flex aspect-square w-full items-center justify-center text-muted-foreground"
								>
									<TreePine class="size-7" />
								</div>
							{/if}
							{@render exportOverlay(item)}
							{#if item.owned}
								<button
									type="button"
									onclick={() => remove(item)}
									aria-label="Delete"
									class="absolute top-1 right-1 grid size-9 place-items-center rounded-full bg-foreground/60 text-background opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100"
								>
									<Trash2 class="size-3.5" />
								</button>
							{/if}
						</div>
					{/each}
				</div>
			</section>

			{#if !emojiItems.length && !gifItems.length && !mediaItems.length && !treeItems.length}
				<p class="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
					{#if onDevice}
						Nothing here yet. Grow a tree or add Showcase media above.
					{:else}
						Nothing in your library yet. Add an emoji, sticker, Showcase media, or a tree above.
					{/if}
				</p>
			{/if}
		</div>
	{/if}
{/if}
