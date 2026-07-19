<script lang="ts" module>
	import type { Component } from 'svelte';

	export type PillTabItem = {
		id: string;
		label: string;
		/** Optional glyph (e.g. a Lucide component), drawn above the label. */
		icon?: Component;
		/** Small count bubble riding the item's glyph (renders 9+ past nine). */
		badge?: number;
		/** Render the item as a real link. Anchors keep middle-click / long-press
		 *  open-in-new-tab and the router's hover preloading; `onselect` still
		 *  fires so callers can react without owning navigation. */
		href?: string;
	};
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import { cn } from '$lib/utils.js';

	/**
	 * A pill-shaped tab row: every item keeps a 44px-square hit floor (Fitts's
	 * Law), labels stay visible on every tab (recognition over recall), and ONE
	 * absolutely-positioned indicator glides to the measured active item instead
	 * of a per-item background teleporting. Press feedback and the indicator
	 * slide are gated behind motion-safe; under prefers-reduced-motion both fall
	 * back to instant swaps. Purely presentational — `items` is a plain list and
	 * selection flows out through `onselect`; no routing, stores, or native
	 * bridges in here.
	 */
	let {
		items,
		activeId,
		onselect,
		size = 'md',
		labelMode = 'always',
		class: className
	}: {
		items: PillTabItem[];
		activeId: string;
		onselect?: (id: string) => void;
		size?: 'sm' | 'md';
		/** 'always' keeps every label visible (default); 'active' shows only the selected one. */
		labelMode?: 'always' | 'active';
		class?: string;
	} = $props();

	const md = $derived(size === 'md');

	// The sliding indicator's geometry, measured from the active item's box so it
	// tracks label width exactly. `visible` clears when no item matches activeId
	// (e.g. the caller is on a route with no tab of its own).
	let row = $state<HTMLElement | null>(null);
	let indicator = $state({ x: 0, y: 0, w: 0, h: 0, visible: false });
	// Transitions arm one frame AFTER each (re)appearance, so both mount and the
	// return from a parked no-match state paint the indicator in place instead of
	// sliding in from the corner (no page-load choreography). Until placed, the
	// active item carries its own fill, which also covers server-rendered HTML.
	let armed = $state(false);

	function measure() {
		if (!row) return;
		const el = row.querySelector<HTMLElement>(`[data-pill-tab="${CSS.escape(activeId)}"]`);
		if (!el) {
			// Park hidden — inside untrack, and only when a write is due: this runs
			// from the tracking effect, and an unguarded fresh-object write that
			// also READS `indicator` (the spread) re-triggers that effect forever
			// (effect_update_depth_exceeded on every no-tab route).
			untrack(() => {
				if (indicator.visible) {
					indicator = { ...indicator, visible: false };
					armed = false;
				}
			});
			return;
		}
		indicator = {
			x: el.offsetLeft,
			y: el.offsetTop,
			w: el.offsetWidth,
			h: el.offsetHeight,
			visible: true
		};
	}

	$effect(() => {
		// Re-place whenever the selection or the item set changes (effects run
		// after the DOM settles, so the boxes are current).
		void activeId;
		void items;
		void size;
		void labelMode;
		measure();
		if (untrack(() => indicator.visible && !armed)) {
			const raf = requestAnimationFrame(() => (armed = true));
			return () => cancelAnimationFrame(raf);
		}
	});

	// Fonts loading or the container resizing shift the item boxes; keep the
	// indicator glued to the active item.
	$effect(() => {
		if (!row) return;
		const ro = new ResizeObserver(() => measure());
		ro.observe(row);
		return () => ro.disconnect();
	});
</script>

<!-- Item hrefs arrive pre-resolved from the caller (this generic component has
     no knowledge of app routes), so resolve() doesn't apply — false positive. -->
<!-- eslint-disable svelte/no-navigation-without-resolve -->

<div bind:this={row} class={cn('relative flex items-center gap-1', className)}>
	<!-- The one indicator: painted below the items (they are positioned, so they
	     stack above), moved by transform + width so selection glides instead of
	     teleporting. Instant under prefers-reduced-motion. -->
	<span
		aria-hidden="true"
		class={cn(
			'bg-primary/10 pointer-events-none absolute top-0 left-0 rounded-full',
			armed &&
				'motion-safe:transition-[transform,width,height,opacity] motion-safe:duration-200 motion-safe:ease-out'
		)}
		style:transform={`translate(${indicator.x}px, ${indicator.y}px)`}
		style:width={`${indicator.w}px`}
		style:height={`${indicator.h}px`}
		style:opacity={indicator.visible ? '1' : '0'}
	></span>
	{#each items as item (item.id)}
		{@const active = item.id === activeId}
		{@const Icon = item.icon}
		{@const showLabel = labelMode === 'always' || active || !Icon}
		{@const itemClass = cn(
			'relative flex flex-col items-center justify-center rounded-full font-medium transition-[color,background-color,scale] duration-150 ease-out motion-safe:active:scale-95 motion-reduce:transition-none',
			// 44px-square floor at md so every item clears the tap minimum on its
			// own; padding is breathing room inside the floor, never the floor.
			// (sm is a 36px secondary row for in-page tab strips, never a bottom
			// nav — primary navigation should stay on md.)
			md ? 'min-h-11 min-w-11 gap-0.5 px-2' : 'min-h-9 min-w-9 gap-0.5 px-1.5',
			// Inactive items step DOWN the same tint (reduced-opacity foreground),
			// not sideways into neutral gray; active keeps the full-strength tint.
			active ? 'text-primary' : 'text-foreground/60 hover:bg-muted/70 hover:text-foreground/80',
			// Own fill only until the indicator has taken over (it paints in the
			// same flush measure() runs), so there is never a fill-less active
			// item and never a double-filled frame.
			active && !indicator.visible && 'bg-primary/10'
		)}
		{#if item.href}
			<a
				href={item.href}
				data-pill-tab={item.id}
				aria-label={item.label}
				title={item.label}
				aria-current={active ? 'page' : undefined}
				onclick={() => onselect?.(item.id)}
				class={itemClass}
			>
				{@render inner(item, active, Icon, showLabel)}
			</a>
		{:else}
			<button
				type="button"
				data-pill-tab={item.id}
				aria-label={item.label}
				title={item.label}
				aria-current={active ? 'page' : undefined}
				onclick={() => onselect?.(item.id)}
				class={itemClass}
			>
				{@render inner(item, active, Icon, showLabel)}
			</button>
		{/if}
	{/each}
</div>

{#snippet inner(
	item: PillTabItem,
	active: boolean,
	Icon: Component | undefined,
	showLabel: boolean
)}
	{#if Icon}
		<span class="relative flex">
			<Icon class={md ? 'size-5' : 'size-4'} />
			{#if item.badge}
				<span
					class="bg-primary text-primary-foreground absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full text-[10px] font-semibold"
				>
					{item.badge > 9 ? '9+' : item.badge}
				</span>
			{/if}
		</span>
	{:else if item.badge}
		<span
			class="bg-primary text-primary-foreground absolute -top-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full text-[10px] font-semibold"
		>
			{item.badge > 9 ? '9+' : item.badge}
		</span>
	{/if}
	{#if showLabel}
		<span
			class={cn(
				'grid leading-none whitespace-nowrap',
				// Captions under a glyph; regular button text when label-only.
				Icon ? (md ? 'text-[11px]' : 'text-[10px]') : md ? 'text-sm' : 'text-xs'
			)}
		>
			<!-- An invisible bold ghost reserves the heaviest width, so the
			     active weight swap never nudges the box (no width snap). -->
			<span aria-hidden="true" class="invisible col-start-1 row-start-1 font-semibold">
				{item.label}
			</span>
			<span class={cn('col-start-1 row-start-1 text-center', active && 'font-semibold')}>
				{item.label}
			</span>
		</span>
	{/if}
{/snippet}
