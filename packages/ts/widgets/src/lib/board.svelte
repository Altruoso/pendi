<script lang="ts">
	// The home widget board — a gridstack grid the user can rearrange + resize in
	// edit mode, across multiple typed dashboards (mobile/tablet/desktop set the
	// grid columns). Persisted per-device (dashboards store). gridstack ↔ Svelte 5
	// rule: Svelte owns *which widgets exist* + initial geometry (gs-* via an
	// action); gridstack owns runtime drag/resize and reports back via `change`.
	// Re-init only when the active dashboard / its set / its columns / edit-mode
	// change (a remount key) — a plain drag/resize never remounts.
	//
	// This board is transport-agnostic: server sync is wired by the app (it owns
	// the API client + session), via dashboards.configureSync(). Here we only
	// init the store and drive the grid.
	import { onMount, tick } from 'svelte';
	import { GridStack, type GridStackNode } from 'gridstack';
	import 'gridstack/dist/gridstack.min.css';
	import { dashboards, type DashboardType } from './dashboards.svelte.js';
	import { BOARD_MARGIN_PX, SIZE_SPANS } from './sizes.js';
	import type { WidgetContext, PlacedWidget } from './types.js';
	import { widgetType, allWidgetTypes, KNOWN_TYPES } from './registry.js';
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
		Trash2,
		Maximize2,
		Settings2
	} from '@lucide/svelte';

	let {
		ctx,
		onOpenWidget
	}: {
		ctx: WidgetContext;
		/** Legacy tile-open hook. Widgets now OWN their detail (they open it
		 *  internally), so this is optional — kept for any future widget that wants the
		 *  app to react to a tile tap. */
		onOpenWidget?: (type: string) => void;
	} = $props();

	let editing = $state(false);
	// The placement whose edit-mode gear was tapped — the widget OWNS its config
	// UI, so the board just signals which one to open (via the `configuring` prop)
	// and clears the flag when the widget reports it closed.
	let configuringUid = $state<string | null>(null);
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
	function geom(node: HTMLElement, w: PlacedWidget) {
		node.setAttribute('gs-id', w.uid);
		node.setAttribute('gs-x', String(w.x));
		node.setAttribute('gs-y', String(w.y));
		node.setAttribute('gs-w', String(w.w));
		node.setAttribute('gs-h', String(w.h));
		// Constrain dragging to the widget's allowed sizes' bounding box; the exact
		// snap to an allowed shape happens on resize-stop (below).
		const sizes = widgetType(w.type)?.allowedSizes ?? [];
		if (sizes.length) {
			const ws = sizes.map((s) => SIZE_SPANS[s].w);
			const hs = sizes.map((s) => SIZE_SPANS[s].h);
			node.setAttribute('gs-min-w', String(Math.min(...ws)));
			node.setAttribute('gs-max-w', String(Math.max(...ws)));
			node.setAttribute('gs-min-h', String(Math.min(...hs)));
			node.setAttribute('gs-max-h', String(Math.max(...hs)));
		}
	}

	/** Allowed sizes that actually FIT the current grid (gridstack clamps width to
	 *  the column count, so a 3-wide size is unreachable on a 2-col board). */
	const fittingSizes = (type: string) =>
		(widgetType(type)?.allowedSizes ?? []).filter((s) => SIZE_SPANS[s].w <= dims.columns);

	/** Nearest grid-fitting allowed size to a (w,h) span — widgets resize ONLY to
	 *  their sizes. On a tie, prefer the LARGER size so a deliberate drag-bigger
	 *  never snaps DOWN to a smaller box (the revert bug). */
	function snapSize(type: string, w: number, h: number): PlacedWidget['size'] | null {
		const sizes = fittingSizes(type);
		if (!sizes.length) return null;
		let best = sizes[0];
		let bestD = Infinity;
		let bestArea = 0;
		for (const s of sizes) {
			const sp = SIZE_SPANS[s];
			const d = (sp.w - w) ** 2 + (sp.h - h) ** 2;
			const area = sp.w * sp.h;
			if (d < bestD || (d === bestD && area > bestArea)) {
				best = s;
				bestD = d;
				bestArea = area;
			}
		}
		return best;
	}

	function gridstack(node: HTMLElement) {
		// SQUARE cells, sized to the CONTAINER (not the window). gridstack's own
		// `cellHeight: 'auto'` divides by `_widthOrContainer()`, which falls back to
		// `window.innerWidth` when the element's width reads 0 at init — so on a
		// narrow board inside a wide window it made cells tall. We set the row height
		// to the real column width ourselves (node.clientWidth ÷ columns) and re-apply
		// it whenever the container resizes, so a 1×1 tile is always a square.
		const squareCell = () => {
			const w = node.clientWidth;
			return w > 0 ? Math.round(w / dims.columns) : 0;
		};
		const g = GridStack.init(
			{
				column: dims.columns,
				cellHeight: squareCell() || 130,
				// gridstack applies this on all four sides of a cell's content, so it
				// costs a span 2× per axis. The constant is shared with the tier
				// ladder and the dev gallery precisely so nobody re-derives that
				// wrong (`n × cell − 2 × margin`, never `− margin`).
				margin: BOARD_MARGIN_PX,
				animate: !reduceMotion(),
				float: true,
				staticGrid: !editing,
				handle: '.widget-drag'
			},
			node
		);
		const applySquare = () => {
			const px = squareCell();
			if (px > 0) g.cellHeight(px);
		};
		// ResizeObserver delivers an initial callback (with the real, laid-out width)
		// and one on every container resize — so a 0-width read at init self-corrects.
		const ro =
			typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => applySquare()) : undefined;
		ro?.observe(node);
		g.on('change', (_e: Event, items: GridStackNode[]) =>
			dashboards.applyGeometry(
				items.map((i) => ({ id: i.id as string | undefined, x: i.x, y: i.y, w: i.w, h: i.h }))
			)
		);
		// Snap a free resize to the widget's nearest allowed size.
		g.on('resizestop', (_e: Event, el: HTMLElement) => {
			const n = (el as HTMLElement & { gridstackNode?: GridStackNode }).gridstackNode;
			if (!n?.id) return;
			const widget = dashboards.active.widgets.find((p) => p.uid === n.id);
			if (!widget) return;
			const size = snapSize(widget.type, n.w ?? widget.w, n.h ?? widget.h);
			if (!size) return;
			const sp = SIZE_SPANS[size];
			if (n.w !== sp.w || n.h !== sp.h) g.update(el, { w: sp.w, h: sp.h });
			dashboards.resize(n.id, size);
		});
		grid = g;
		return {
			destroy() {
				ro?.disconnect();
				g.offAll();
				g.destroy(false);
				if (grid === g) grid = undefined;
			}
		};
	}

	// Inline rename in the switcher: click the ACTIVE board's name to edit it
	// in place; Enter/blur saves (the store autosaves), Escape backs out.
	let renamingId = $state<string | null>(null);
	let renameDraft = $state('');
	function startRename(id: string, name: string) {
		renamingId = id;
		renameDraft = name;
	}
	function commitRename() {
		if (renamingId) dashboards.rename(renamingId, renameDraft);
		renamingId = null;
	}

	/**
	 * Add from the palette. Two things the raw `dashboards.add(t.id, t.defaultSize)`
	 * got wrong on a phone:
	 *
	 *  1. THE SIZE HAS TO FIT THE BOARD. `day-digest` defaults to `panel` (3 wide)
	 *     and a mobile board is 2 columns, so the default was unreachable — the same
	 *     rule `fittingSizes` already encodes for resize, which the palette bypassed.
	 *     Fall back to the largest size that does fit, so a widget that wants to be
	 *     big still arrives as big as the board allows.
	 *  2. AN ADD NOBODY CAN SEE READS AS A FAILED ADD. The board runs `float: true`,
	 *     so a new widget lands in the first gap or below the last row — several
	 *     screens down on a 2-column phone. The palette closed and nothing appeared
	 *     to happen. Scroll the new tile into view.
	 */
	async function addWidget(type: string) {
		const t = widgetType(type);
		if (!t) return;
		const fits = fittingSizes(type);
		const area = (s: PlacedWidget['size']) => SIZE_SPANS[s].w * SIZE_SPANS[s].h;
		const size = fits.includes(t.defaultSize)
			? t.defaultSize
			: fits.slice().sort((a, b) => area(b) - area(a))[0];
		if (!size) return;
		const uid = dashboards.add(type, size);
		// The grid remounts on an add (`remountKey` tracks the uid list), so the tile
		// does not exist until after the re-render — and gridstack positions it on
		// the frame after that.
		await tick();
		requestAnimationFrame(() => {
			const el = grid?.el?.querySelector<HTMLElement>(`[gs-id="${uid}"]`);
			el?.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'center' });
		});
	}

	/** Cycle a widget through its grid-fitting allowed sizes (explicit resize). */
	function cycleSize(w: PlacedWidget) {
		const sizes = fittingSizes(w.type);
		if (sizes.length < 2) return;
		const next = sizes[(sizes.indexOf(w.size) + 1) % sizes.length];
		const sp = SIZE_SPANS[next];
		dashboards.resize(w.uid, next);
		const el = grid?.el?.querySelector<HTMLElement>(`[gs-id="${w.uid}"]`);
		if (el && grid) grid.update(el, { w: sp.w, h: sp.h });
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
						{#if renamingId === d.id}
							<!-- svelte-ignore a11y_autofocus -->
							<input
								class="min-w-0 flex-1 rounded-md border bg-background px-2 py-1 text-sm outline-none focus:ring-1 focus:ring-primary/40"
								bind:value={renameDraft}
								autofocus
								aria-label="Dashboard name"
								onblur={commitRename}
								onkeydown={(e) => {
									if (e.key === 'Enter') commitRename();
									if (e.key === 'Escape') renamingId = null;
								}}
							/>
						{:else}
							<button
								type="button"
								class="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted/60 {d.id ===
								active.id
									? 'bg-muted/60 font-medium'
									: ''}"
								title={d.id === active.id ? 'Click the name to rename' : undefined}
								onclick={() => {
									// The active board's name edits in place; other rows switch.
									if (d.id === active.id) {
										startRename(d.id, d.name);
									} else {
										dashboards.setActive(d.id);
										switcherOpen = false;
									}
								}}
							>
								<span class="truncate">{d.name}</span>
								<span class="ml-auto text-[10px] text-muted-foreground capitalize">{d.type}</span>
							</button>
						{/if}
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
						addWidget(t.id);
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
					<!-- THE CELL. gridstack owns this element's chrome and wins: its own
					     `.grid-stack > .grid-stack-item > .grid-stack-item-content` (0,3,0)
					     insets it by `margin` on all four sides and sets
					     `overflow-x: hidden; overflow-y: auto`, and a `:global(...)` rule in
					     this component is (0,1,0) and loses however late it comes. So the
					     content box really is `n × cell − 2 × margin`, and a widget that
					     overruns it makes the CELL scroll rather than clipping. The dev
					     gallery reproduces exactly this chrome (routes/+page.svelte) — if
					     you change it here, change it there, or the harness stops telling
					     the truth about which layouts overflow. -->
					<div class="grid-stack-item-content">
						{#if T}
							{@const C = T.component}
							<div class="flex h-full flex-col">
								{#if editing}
									<!-- A rounded title pill that floats above the widget with a small
									     gap (0.125rem) — the drag handle, size-cycle, and remove. It
									     takes EDIT_PILL_PX (h-6 + mb-0.5 = 26px) off the widget's box
									     while editing; keep the two in lockstep. -->
									<div
										class="widget-drag mb-0.5 flex h-6 shrink-0 cursor-grab items-center justify-between gap-2 rounded-md border bg-muted/80 px-2 backdrop-blur active:cursor-grabbing"
									>
										<span
											class="flex min-w-0 items-center gap-1 text-[11px] font-medium text-muted-foreground"
										>
											<GripVertical class="size-3.5 shrink-0" />
											<span class="truncate">{T.title}</span>
										</span>
										<span class="flex shrink-0 items-center gap-0.5">
											{#if T.configurable}
												<button
													type="button"
													class="rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
													aria-label="Configure widget"
													onclick={() => (configuringUid = w.uid)}
												>
													<Settings2 class="size-3" />
												</button>
											{/if}
											{#if T.allowedSizes.length > 1}
												<button
													type="button"
													class="rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
													aria-label="Resize widget"
													onclick={() => cycleSize(w)}
												>
													<Maximize2 class="size-3" />
												</button>
											{/if}
											<button
												type="button"
												class="rounded p-0.5 text-muted-foreground transition-colors hover:text-destructive"
												aria-label="Remove widget"
												onclick={() => dashboards.remove(w.uid)}
											>
												<X class="size-3.5" />
											</button>
										</span>
									</div>
								{/if}
								<div class="min-h-0 flex-1">
									<C
										size={w.size}
										ctx={{ ...ctx, config: w.config ?? {}, placementUid: w.uid }}
										{editing}
										onOpen={onOpenWidget ? () => onOpenWidget(w.type) : undefined}
										configuring={configuringUid === w.uid}
										onConfigureDone={() => {
											if (configuringUid === w.uid) configuringUid = null;
										}}
										onConfigChange={(patch) => dashboards.setConfig(w.uid, patch)}
									/>
								</div>
							</div>
						{/if}
					</div>
				</div>
			{/each}
		</div>
	{/key}
</div>

<!-- No cell styling here on purpose. A `:global(.grid-stack-item-content)` rule
     used to set `inset: 0; overflow: hidden` — both of which gridstack's own
     three-class selector silently overrode, so the board's real geometry was
     never what that rule said. Removing dead CSS that contradicts the shipped
     behaviour is the point; see the comment on the cell above. -->
