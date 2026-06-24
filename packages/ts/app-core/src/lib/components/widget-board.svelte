<script lang="ts">
	// The home widget board — a gridstack grid the user can rearrange + resize in
	// edit mode, persisted per-device (layout-store). Robustness rule for the
	// gridstack ↔ Svelte 5 boundary: Svelte owns *which widgets exist* and their
	// initial geometry (gs-* attrs); gridstack owns runtime drag/resize and reports
	// geometry back via `change`. We re-init gridstack only when the widget SET or
	// edit-mode changes (a remount key) — drag/resize never remount.
	import { GridStack, type GridStackNode } from 'gridstack';
	import 'gridstack/dist/gridstack.min.css';
	import { boardLayout } from '$lib/widgets/layout-store.svelte.js';
	import { widgetType, allWidgetTypes } from '$lib/widgets/registry.js';
	import type { WidgetContext } from '$lib/widgets/types.js';
	import { Button } from '@pendi/ui/button';
	import { X, Plus, GripVertical, Check, Pencil } from '@lucide/svelte';

	let {
		ctx,
		onOpenWidget
	}: {
		ctx: WidgetContext;
		onOpenWidget: (type: string) => void;
	} = $props();

	const COLUMN = 2;
	let editing = $state(false);
	let paletteOpen = $state(false);
	let grid: GridStack | undefined;

	const reduceMotion = () =>
		typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

	// Re-init gridstack when the widget set OR edit mode changes; drag/resize
	// (geometry only) leave this key untouched, so they never remount the grid.
	const remountKey = $derived(
		boardLayout.current.widgets.map((w) => w.uid).join(',') + '|' + editing
	);

	// Set gridstack's gs-* geometry attributes via an action (typed templates
	// reject custom gs-* attrs). Child actions run before the parent's, so these
	// are set before `gridstack` (below) inits and reads them.
	function geom(node: HTMLElement, w: { uid: string; x: number; y: number; w: number; h: number }) {
		node.setAttribute('gs-id', w.uid);
		node.setAttribute('gs-x', String(w.x));
		node.setAttribute('gs-y', String(w.y));
		node.setAttribute('gs-w', String(w.w));
		node.setAttribute('gs-h', String(w.h));
	}

	function gridstack(node: HTMLElement) {
		const g = GridStack.init(
			{
				column: COLUMN,
				cellHeight: 150,
				margin: 8,
				animate: !reduceMotion(),
				float: true,
				staticGrid: !editing,
				handle: '.widget-drag'
			},
			node
		);
		g.on('change', (_e: Event, items: GridStackNode[]) =>
			boardLayout.applyGeometry(
				items.map((i) => ({ id: i.id as string | undefined, x: i.x, y: i.y, w: i.w, h: i.h }))
			)
		);
		grid = g;
		return {
			destroy() {
				g.offAll();
				g.destroy(false);
				if (grid === g) grid = undefined;
			}
		};
	}
</script>

<div class="mb-4">
	<div class="mb-2 flex items-center justify-between gap-2">
		<h2 class="font-display text-lg font-semibold tracking-tight">
			{editing ? 'Arrange your home' : 'Your home'}
		</h2>
		{#if editing}
			<div class="flex gap-2">
				<Button
					size="sm"
					variant="outline"
					class="gap-1.5"
					onclick={() => (paletteOpen = !paletteOpen)}
				>
					<Plus class="size-4" /> Add widget
				</Button>
				<Button
					size="sm"
					class="gap-1.5"
					onclick={() => ((editing = false), (paletteOpen = false))}
				>
					<Check class="size-4" /> Done
				</Button>
			</div>
		{:else}
			<Button size="sm" variant="ghost" class="gap-1.5" onclick={() => (editing = true)}>
				<Pencil class="size-3.5" /> Edit
			</Button>
		{/if}
	</div>

	{#if editing && paletteOpen}
		<div class="mb-3 flex flex-wrap gap-2 rounded-xl border border-dashed p-3">
			{#each allWidgetTypes() as t (t.id)}
				{@const Icon = t.icon}
				<button
					type="button"
					class="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm transition-colors hover:border-primary/40 hover:bg-muted/40"
					onclick={() => {
						boardLayout.add(t.id, t.defaultSize);
						paletteOpen = false;
					}}
				>
					<Icon class="size-4 text-primary" />
					{t.title}
				</button>
			{/each}
		</div>
	{/if}

	{#key remountKey}
		<div class="grid-stack" use:gridstack>
			{#each boardLayout.current.widgets as w (w.uid)}
				{@const T = widgetType(w.type)}
				<div class="grid-stack-item" use:geom={w}>
					<div class="grid-stack-item-content">
						{#if T}
							{@const C = T.component}
							<div class="relative h-full">
								{#if editing}
									<div
										class="widget-drag absolute inset-x-0 top-0 z-10 flex h-7 cursor-grab items-center justify-between rounded-t-xl border-b bg-muted/80 px-2 backdrop-blur active:cursor-grabbing"
									>
										<span
											class="flex items-center gap-1 text-[11px] font-medium text-muted-foreground"
										>
											<GripVertical class="size-3.5" />
											{T.title}
										</span>
										<button
											type="button"
											class="text-muted-foreground transition-colors hover:text-destructive"
											aria-label="Remove widget"
											onclick={() => boardLayout.remove(w.uid)}
										>
											<X class="size-3.5" />
										</button>
									</div>
								{/if}
								<div class="h-full" class:pt-7={editing}>
									<C size={w.size} {ctx} {editing} onOpen={() => onOpenWidget(w.type)} />
								</div>
							</div>
						{/if}
					</div>
				</div>
			{/each}
		</div>
	{/key}
</div>

<style>
	/* gridstack's content wrapper should hug the cell so our widgets fill it. */
	:global(.grid-stack-item-content) {
		inset: 0;
		overflow: visible;
	}
</style>
