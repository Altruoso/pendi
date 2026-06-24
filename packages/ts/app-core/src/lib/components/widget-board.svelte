<script lang="ts">
	// The home widget board — a gridstack grid the user can rearrange + resize in
	// edit mode, across multiple typed dashboards (mobile/tablet/desktop set the
	// grid columns). Persisted per-device (dashboards store). gridstack ↔ Svelte 5
	// rule: Svelte owns *which widgets exist* + initial geometry (gs-* via an
	// action); gridstack owns runtime drag/resize and reports back via `change`.
	// Re-init only when the active dashboard / its set / its columns / edit-mode
	// change (a remount key) — a plain drag/resize never remounts.
	import { onMount } from 'svelte';
	import { GridStack, type GridStackNode } from 'gridstack';
	import 'gridstack/dist/gridstack.min.css';
	import { dashboards, type DashboardType } from '$lib/widgets/dashboards.svelte.js';
	import { widgetType, allWidgetTypes, KNOWN_TYPES } from '$lib/widgets/registry.js';
	import type { WidgetContext } from '$lib/widgets/types.js';
	import { Button } from '@pendi/ui/button';
	import * as Popover from '@pendi/ui/popover';
	import {
		X,
		Plus,
		GripVertical,
		Check,
		Pencil,
		LayoutGrid,
		ChevronDown,
		Trash2
	} from '@lucide/svelte';

	let {
		ctx,
		onOpenWidget
	}: {
		ctx: WidgetContext;
		onOpenWidget: (type: string) => void;
	} = $props();

	let editing = $state(false);
	let paletteOpen = $state(false);
	let switcherOpen = $state(false);
	let grid: GridStack | undefined;

	onMount(() => dashboards.init(KNOWN_TYPES));

	const active = $derived(dashboards.active);
	const dims = $derived(dashboards.grid);

	const reduceMotion = () =>
		typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

	const remountKey = $derived(
		active.id +
			'|' +
			dims.columns +
			'|' +
			active.widgets.map((w) => w.uid).join(',') +
			'|' +
			editing
	);

	const NEW_TYPES: DashboardType[] = ['mobile', 'tablet', 'desktop'];

	// gs-* geometry via an action (typed templates reject custom gs-* attrs).
	// Child actions run before the parent's, so these are set before `gridstack`
	// inits and reads them.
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
				column: dims.columns,
				cellHeight: dims.cellHeight,
				margin: 8,
				animate: !reduceMotion(),
				float: true,
				staticGrid: !editing,
				handle: '.widget-drag'
			},
			node
		);
		g.on('change', (_e: Event, items: GridStackNode[]) =>
			dashboards.applyGeometry(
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
		<Popover.Root bind:open={switcherOpen}>
			<Popover.Trigger
				class="flex items-center gap-1.5 rounded-lg px-2 py-1 font-display text-lg font-semibold tracking-tight transition-colors hover:bg-muted/50"
			>
				<LayoutGrid class="size-4 text-muted-foreground" />
				{active.name}
				<ChevronDown class="size-4 text-muted-foreground" />
			</Popover.Trigger>
			<Popover.Content class="w-60 p-1.5" align="start">
				<p class="px-2 py-1 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
					Your dashboards
				</p>
				{#each dashboards.all as d (d.id)}
					<div class="flex items-center gap-1">
						<button
							type="button"
							class="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted/60 {d.id ===
							active.id
								? 'bg-muted/60 font-medium'
								: ''}"
							onclick={() => {
								dashboards.setActive(d.id);
								switcherOpen = false;
							}}
						>
							<span class="truncate">{d.name}</span>
							<span class="ml-auto text-[10px] text-muted-foreground capitalize">{d.type}</span>
						</button>
						{#if dashboards.all.length > 1}
							<button
								type="button"
								class="rounded-md p-1 text-muted-foreground transition-colors hover:text-destructive"
								aria-label="Remove dashboard"
								onclick={() => dashboards.removeDashboard(d.id)}
							>
								<Trash2 class="size-3.5" />
							</button>
						{/if}
					</div>
				{/each}
				<div class="mt-1 border-t pt-1">
					<p
						class="px-2 py-1 text-[10px] font-medium tracking-wide text-muted-foreground uppercase"
					>
						New view
					</p>
					<div class="flex gap-1 px-1 pb-1">
						{#each NEW_TYPES as t (t)}
							<button
								type="button"
								class="flex-1 rounded-md border px-2 py-1 text-xs capitalize transition-colors hover:bg-muted/60"
								onclick={() => {
									dashboards.addDashboard(t);
									switcherOpen = false;
								}}
							>
								{t}
							</button>
						{/each}
					</div>
				</div>
			</Popover.Content>
		</Popover.Root>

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
						dashboards.add(t.id, t.defaultSize);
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
			{#each active.widgets as w (w.uid)}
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
											onclick={() => dashboards.remove(w.uid)}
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
