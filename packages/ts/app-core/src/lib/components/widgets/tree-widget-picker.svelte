<script lang="ts">
	// Configure the Tree widget: pick one of your saved trees, or grow a new one in
	// the Tree Studio (a separate, cross-origin-isolated page that runs the wasm).
	// Saving writes only { treeItemId } to the placement — growth/settings/tally live
	// on the tree entity (shared by every placement). Server-bound, like the rest of
	// the library; degrades to a teach panel + the "grow a new tree" door.
	import * as Dialog from '@pendi/ui/dialog';
	import { Button } from '@pendi/ui/button';
	import { cn } from '@pendi/ui/utils';
	import { LoaderCircle, Sprout, Trash2, TreePine } from '@lucide/svelte';
	import type { LibraryItem } from '@pendi/types';
	import { api, ServerRequiredError } from '$lib/api.js';
	import { treeLibrary } from '$lib/tree-library.svelte.js';
	import { openTreeStudio } from '$lib/tree-studio.js';

	export interface TreeConfig {
		treeItemId?: string;
	}

	let {
		open = $bindable(false),
		initial = {},
		onsave
	}: {
		open?: boolean;
		initial?: Record<string, unknown>;
		onsave: (cfg: TreeConfig) => void;
	} = $props();

	let items = $state<LibraryItem[]>([]);
	let selectedId = $state<string | null>(null);
	let loadedOnce = false;
	let loading = $state(false);
	let unavailable = $state(false);
	let error = $state('');

	$effect(() => {
		if (open && !loadedOnce) void load();
		if (open) selectedId = typeof initial.treeItemId === 'string' ? initial.treeItemId : null;
	});

	async function load() {
		loadedOnce = true;
		loading = true;
		error = '';
		try {
			items = await api.listLibraryItems(['tree']);
		} catch (err) {
			if (err instanceof ServerRequiredError) unavailable = true;
			else error = "Couldn't load your trees.";
		} finally {
			loading = false;
		}
	}

	async function remove(item: LibraryItem, e: Event) {
		e.stopPropagation();
		try {
			await api.deleteLibraryItem(item.id);
			items = items.filter((t) => t.id !== item.id);
			treeLibrary.invalidate(item.id);
			if (selectedId === item.id) selectedId = null;
		} catch {
			error = "Couldn't delete that tree.";
		}
	}

	function save() {
		if (!selectedId) return;
		// Only the pointer lives on the placement; growth/settings are on the tree entity.
		onsave({ treeItemId: selectedId });
		open = false;
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="max-w-lg">
		<Dialog.Header>
			<Dialog.Title>Choose a tree</Dialog.Title>
			<Dialog.Description
				>Pick a saved tree, or grow a new one to add to your library.</Dialog.Description
			>
		</Dialog.Header>

		{#if unavailable}
			<div class="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">
				Saved trees live with your account. Sign in to keep and place trees. You can still grow one
				to preview it.
			</div>
		{:else if loading}
			<div class="flex items-center justify-center py-10 text-muted-foreground">
				<LoaderCircle class="size-5 animate-spin" />
			</div>
		{:else if items.length}
			<div class="grid max-h-72 grid-cols-3 gap-2 overflow-y-auto py-1">
				{#each items as item (item.id)}
					<button
						type="button"
						class={cn(
							'group relative aspect-square overflow-hidden rounded-lg border bg-gradient-to-b from-sky-50 to-emerald-50/50 transition-all',
							selectedId === item.id
								? 'ring-2 ring-primary ring-offset-1'
								: 'hover:border-primary/50'
						)}
						onclick={() => (selectedId = item.id)}
					>
						{#if item.previewUrl}
							<img src={item.previewUrl} alt="" class="size-full object-contain" />
						{:else}
							<div class="flex size-full items-center justify-center text-muted-foreground">
								<TreePine class="size-7" />
							</div>
						{/if}
						<span
							role="button"
							tabindex="-1"
							class="absolute right-1 top-1 rounded-md bg-background/80 p-1 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
							onclick={(e) => remove(item, e)}
							onkeydown={(e) => e.key === 'Enter' && remove(item, e)}
						>
							<Trash2 class="size-3.5" />
						</span>
					</button>
				{/each}
			</div>
		{:else}
			<div
				class="flex flex-col items-center justify-center gap-2 py-8 text-center text-muted-foreground"
			>
				<Sprout class="size-7" />
				<p class="text-sm">No trees yet. Grow your first one.</p>
			</div>
		{/if}

		{#if error}
			<p class="text-sm text-destructive">{error}</p>
		{/if}

		<Dialog.Footer class="flex-col gap-2 sm:flex-row sm:justify-between">
			<Button variant="outline" onclick={() => openTreeStudio()}>
				<Sprout class="size-4" />
				Grow a new tree
			</Button>
			<Button onclick={save} disabled={!selectedId}>Use this tree</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
