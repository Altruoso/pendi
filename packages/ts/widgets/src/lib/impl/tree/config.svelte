<script lang="ts">
	// The Tree widget's OWN config UI: pick one of your saved trees, or grow a new
	// one in the Tree Studio (an isolated wasm page). Saving writes only
	// `{ treeItemId }` to the placement — growth, settings and tally live on the
	// tree entity, shared by every placement. All asset I/O goes through the
	// app-injected `library` capability; with no server this degrades to a teach
	// panel and the "grow a new tree" door.
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import ConfirmDialog from '@pendi/ui/confirm-dialog';
	import Loader from '@pendi/ui/loader';
	import { Button } from '@pendi/ui/button';
	import { cn } from '@pendi/ui/utils';
	import { Sprout, Trash2, TreePine } from '@lucide/svelte';
	import type { LibraryItem } from '@pendi/types';
	import type { TreeWidgetConfig, WidgetLibrary } from '../../types.js';

	let {
		open = $bindable(false),
		library,
		initial = {},
		placementUid,
		onsave
	}: {
		open?: boolean;
		/** App-injected asset operations; absent in local-only modes. */
		library?: WidgetLibrary;
		initial?: Record<string, unknown>;
		/** This placement's uid — recorded when opening the Tree Studio so the
		 *  return trip fills THIS widget rather than guessing. */
		placementUid?: string;
		onsave: (cfg: TreeWidgetConfig) => void;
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
		if (!library) {
			unavailable = true;
			return;
		}
		loadedOnce = true;
		loading = true;
		error = '';
		try {
			items = await library.list(['tree']);
		} catch {
			unavailable = true;
		} finally {
			loading = false;
		}
	}

	/** The thumbnail is decorative, so the option button needs a name of its own.
	 *  The preset slug is the only human-readable thing a saved tree carries. */
	const treeLabel = (item: LibraryItem): string =>
		item.treeSpec?.presetId ? item.treeSpec.presetId.replace(/[_-]+/g, ' ') : 'Saved tree';

	// Deleting a saved tree is irreversible and NOT scoped to this placement — the
	// tree leaves the library, so every board that placed it loses it. Hence a
	// confirm rather than a tap, and it matters more here than it reads: the trigger
	// sits on the corner of an ~85 px thumbnail in a 3-column grid, one finger width
	// from the pick target it overlaps.
	let pendingDelete = $state<LibraryItem | null>(null);
	let confirmDeleteOpen = $state(false);
	function askRemove(item: LibraryItem) {
		pendingDelete = item;
		confirmDeleteOpen = true;
	}

	async function remove(item: LibraryItem) {
		if (!library) return;
		try {
			await library.deleteItem(item.id);
			items = items.filter((t) => t.id !== item.id);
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

<ResponsiveModal
	bind:open
	title="Choose a tree"
	description="Pick a saved tree, or grow a new one to add to your library."
>
	<!-- One column for both variants: the dialog spaces its children with `gap-4`
	     and the sheet with nothing, so the body owns its own rhythm and only needs
	     to clear the sheet's header itself. -->
	<div class="flex flex-col gap-3 px-2 pt-2 sm:px-0 sm:pt-0">
		{#if unavailable}
			<div class="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">
				Saved trees live with your account. Sign in to keep and place trees. You can still grow one
				to preview it.
			</div>
		{:else if loading}
			<div class="flex items-center justify-center py-10 text-muted-foreground">
				<Loader size="md" />
			</div>
		{:else if items.length}
			<div class="grid grid-cols-3 gap-2 py-1">
				{#each items as item (item.id)}
					<!-- The delete control is a SIBLING of the pick button, never nested in
					     it: a button inside a button is invalid ARIA, and keydown bubbles,
					     so Enter on the nested one picks the tree it meant to delete. It is
					     also not hover-only on a coarse pointer — this modal is a bottom
					     sheet on a phone, where hover means never. -->
					<div
						class={cn(
							'group relative aspect-square overflow-hidden rounded-lg border bg-gradient-to-b from-sky-50 to-emerald-50/50 transition-all',
							selectedId === item.id
								? 'ring-2 ring-primary ring-offset-1'
								: 'hover:border-primary/50'
						)}
					>
						<button
							type="button"
							class="size-full"
							aria-pressed={selectedId === item.id}
							aria-label={treeLabel(item)}
							onclick={() => (selectedId = item.id)}
						>
							{#if item.previewUrl}
								<img src={item.previewUrl} alt="" class="size-full object-contain" />
							{:else}
								<div class="flex size-full items-center justify-center text-muted-foreground">
									<TreePine class="size-7" />
								</div>
							{/if}
						</button>
						<button
							type="button"
							class="absolute top-1 right-1 grid size-7 place-items-center rounded-md bg-background/80 text-muted-foreground opacity-0 transition-opacity pointer-coarse:size-9 pointer-coarse:opacity-100 hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
							aria-label="Delete {treeLabel(item)}"
							onclick={() => askRemove(item)}
						>
							<Trash2 class="size-3.5" />
						</button>
					</div>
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

		<!-- The footer is plain markup: `Dialog.Footer`'s desktop row alignment has
		     nothing to say inside the bottom sheet this becomes on a phone. -->
		<div class="flex shrink-0 flex-col gap-2 pt-1 sm:flex-row sm:justify-between">
			<Button
				variant="outline"
				onclick={() =>
					library?.openTreeStudio(placementUid ? { sourceWidgetUid: placementUid } : undefined)}
				disabled={!library}
			>
				<Sprout class="size-4" />
				Grow a new tree
			</Button>
			<Button onclick={save} disabled={!selectedId}>Use this tree</Button>
		</div>
	</div>
</ResponsiveModal>

<!-- A sibling of the picker, not a child: the shared ConfirmDialog portals to <body>
     and stacks above the sheet, which is how projects/circle-detail nest theirs. -->
<ConfirmDialog
	bind:open={confirmDeleteOpen}
	destructive
	title="Delete this tree?"
	description="It leaves your library for good, and any board that placed it loses it."
	confirmLabel="Delete tree"
	cancelLabel="Keep it"
	onConfirm={() => {
		const item = pendingDelete;
		pendingDelete = null;
		if (item) void remove(item);
	}}
/>
