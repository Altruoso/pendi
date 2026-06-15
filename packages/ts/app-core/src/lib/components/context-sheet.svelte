<script lang="ts">
	import type { Snippet } from 'svelte';
	import { onMount, onDestroy } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { cn } from '@pendi/ui';
	import * as Sheet from '@pendi/ui/sheet';
	import * as Dialog from '@pendi/ui/dialog';
	import { runtime } from '$lib/runtime.js';
	import { accentHex } from '$lib/accent.js';
	import type { NativeSheetRow } from '$lib/native-nav.js';

	// Adaptive secondary/detail presentation:
	//  • iOS native build → a real native Liquid Glass sheet, rows rendered
	//    NATIVELY from `rows` (requires `id` + `rows`).
	//  • phones (mobile web) → a web bottom sheet: drag the grabber down to
	//    dismiss (parity with native), content scrolls when it overflows.
	//  • wider screens (desktop / macOS) → the centered dialog (also scrolls).
	// Native callers pass `id` + `rows` (+ handlers) for iOS AND `children` for
	// the web/desktop fallback; web-only callers just pass `children`.
	let {
		open = $bindable(false),
		onOpenChange,
		title,
		description,
		headed = false,
		id,
		rows,
		onRow,
		onField,
		onSubmit,
		class: className,
		children
	}: {
		open?: boolean;
		/** Fired on open/close — for the `open={expr}` (non-bound) pattern. */
		onOpenChange?: (open: boolean) => void;
		/** Accessible title (shown visibly only when `headed`). */
		title: string;
		description?: string;
		/** Render a visible header (title + description) above the body. */
		headed?: boolean;
		/** Stable id — REQUIRED to use the native sheet on iOS. */
		id?: string;
		/** Native row spec — when present (with `id`) iOS renders a native sheet. */
		rows?: NativeSheetRow[];
		/** A native `action` row was tapped. */
		onRow?: (rowId: string) => void;
		/** A native form field changed. */
		onField?: (rowId: string, value: string) => void;
		/** A native `submit` row was tapped (values = parsed `{rowId: value}`). */
		onSubmit?: (rowId: string, values: Record<string, string>) => void;
		class?: string;
		children: Snippet;
	} = $props();

	const mobile = new MediaQuery('(max-width: 639px)');
	const handle = (v: boolean) => {
		open = v;
		onOpenChange?.(v);
	};

	// iOS native sheets — present only when the bridge supports them AND this
	// caller provided an id + rows. Everything else uses the web sheet/dialog.
	const nav = runtime.nativeNav?.();
	// `id` is a stable per-instance constant; the initial capture is intentional.
	const useNative = !!nav?.presentSheet && !!id;

	let subs: Array<() => void> = [];
	onMount(async () => {
		if (!useNative || !nav) return;
		if (nav.onSheetRow)
			subs.push(await nav.onSheetRow((rowId, sheetId) => sheetId === id && onRow?.(rowId)));
		if (nav.onSheetField)
			subs.push(
				await nav.onSheetField((sheetId, rowId, value) => sheetId === id && onField?.(rowId, value))
			);
		if (nav.onSheetSubmit)
			subs.push(
				await nav.onSheetSubmit((sheetId, rowId, values) => {
					if (sheetId !== id) return;
					try {
						onSubmit?.(rowId, JSON.parse(values));
					} catch {
						onSubmit?.(rowId, {});
					}
				})
			);
		if (nav.onSheetDismissed)
			subs.push(await nav.onSheetDismissed((sheetId) => sheetId === id && handle(false)));
	});

	// Present / re-present (rows are reactive) while open; dismiss when closed.
	$effect(() => {
		if (!useNative || !nav?.presentSheet || !id) return;
		const isOpen = open;
		const r = rows;
		if (isOpen && r) void nav.presentSheet({ id, tint: accentHex(), rows: r });
		else void nav.dismissSheet?.(id);
	});

	// ── Drag-to-dismiss for the mobile bottom sheet (web parity with native) ──
	// The gesture lives on the grabber only, so scrolling the body still works.
	let dragY = $state(0);
	let dragging = $state(false);
	let startY = 0;
	let dismissTimer: ReturnType<typeof setTimeout> | undefined;
	const DRAG_DISMISS_PX = 110;
	// While dragging: follow the finger 1:1 (no transition). On release: either
	// glide the rest of the way down, or spring back to rest — both via the
	// Sheet's built-in `transition` (no inline transition string).
	const dragStyle = $derived(
		dragging
			? `transform: translateY(${dragY}px); transition: none`
			: dragY > 0
				? `transform: translateY(${dragY}px)`
				: undefined
	);
	function onGrabStart(e: PointerEvent) {
		dragging = true;
		startY = e.clientY;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}
	function onGrabMove(e: PointerEvent) {
		if (dragging) dragY = Math.max(0, e.clientY - startY);
	}
	function onGrabEnd() {
		if (!dragging) return;
		dragging = false;
		if (dragY > DRAG_DISMISS_PX) {
			dragY = window.innerHeight; // glide off-screen, then close
			dismissTimer = setTimeout(() => handle(false), 200);
		} else {
			dragY = 0; // spring back
		}
	}
	// Start every (re)open at rest — the open animation overrides this on mount.
	$effect(() => {
		if (open) dragY = 0;
	});

	onDestroy(() => {
		subs.forEach((u) => u());
		if (dismissTimer) clearTimeout(dismissTimer);
		if (useNative && open && id) void nav?.dismissSheet?.(id);
	});
</script>

{#if useNative}
	<!-- Rendered natively by the plugin — nothing in the DOM. -->
{:else if mobile.current}
	<Sheet.Root {open} onOpenChange={handle}>
		<Sheet.Content
			side="bottom"
			showCloseButton={false}
			style={dragStyle}
			class={cn(
				// Stay inside the safe area on every edge: cap the height to the space
				// below the notch (top), pad the sides for landscape/curved insets, and
				// reserve the native bar's occluded height at the bottom (iOS) so
				// content clears the floating bar — falling back to the safe-area inset
				// on web. The body scrolls when it overflows.
				'flex max-h-[calc(100dvh-env(safe-area-inset-top)-1rem)] flex-col gap-0 overflow-x-hidden overflow-y-auto overscroll-contain rounded-t-2xl pt-1 pr-[max(0.75rem,env(safe-area-inset-right))] pb-[max(5.5rem,calc(var(--sysnav-inset-bottom,env(safe-area-inset-bottom))+1rem))] pl-[max(0.75rem,env(safe-area-inset-left))]',
				className
			)}
		>
			<!-- Grabber — drag it down to dismiss (a pointer-only enhancement; the
			     sheet is still dismissible via the backdrop / Escape). -->
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="flex shrink-0 cursor-grab touch-none justify-center pt-1 pb-2.5"
				onpointerdown={onGrabStart}
				onpointermove={onGrabMove}
				onpointerup={onGrabEnd}
				onpointercancel={onGrabEnd}
			>
				<div class="h-1 w-9 rounded-full bg-muted-foreground/30"></div>
			</div>
			{#if headed}
				<Sheet.Header class="shrink-0 gap-1 px-2 text-left">
					<Sheet.Title>{title}</Sheet.Title>
					{#if description}<Sheet.Description>{description}</Sheet.Description>{/if}
				</Sheet.Header>
			{:else}
				<Sheet.Title class="sr-only">{title}</Sheet.Title>
				{#if description}<Sheet.Description class="sr-only">{description}</Sheet.Description>{/if}
			{/if}
			{@render children()}
		</Sheet.Content>
	</Sheet.Root>
{:else}
	<Dialog.Root {open} onOpenChange={handle}>
		<Dialog.Content
			class={cn('flex max-h-[85vh] flex-col gap-4 overflow-x-hidden overflow-y-auto', className)}
		>
			{#if headed}
				<Dialog.Header>
					<Dialog.Title>{title}</Dialog.Title>
					{#if description}<Dialog.Description>{description}</Dialog.Description>{/if}
				</Dialog.Header>
			{:else}
				<Dialog.Title class="sr-only">{title}</Dialog.Title>
				{#if description}<Dialog.Description class="sr-only">{description}</Dialog.Description>{/if}
			{/if}
			{@render children()}
		</Dialog.Content>
	</Dialog.Root>
{/if}
