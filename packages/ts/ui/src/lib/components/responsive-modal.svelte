<script lang="ts">
	import type { Snippet } from 'svelte';
	import { onMount, onDestroy, untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { cn } from '$lib/utils.js';
	import * as Dialog from '$lib/components/ui/dialog/index.js';
	import * as Sheet from '$lib/components/ui/sheet/index.js';
	import { overlay } from '$lib/overlay.svelte.js';
	import {
		nativeSheetBridge,
		nativeSheetRowsToPresent,
		nativeSheetTint,
		shouldUseNativeSheet,
		type NativeSheetRow
	} from '$lib/native-sheet.js';

	// One adaptive add / create / edit / detail surface, fit to the platform:
	//  • iOS native build → a real native liquid-glass sheet, rows rendered
	//    NATIVELY from `rows` (needs `id` + `rows`; the bridge is registered by
	//    the app shell, so this path is iOS-only — undefined everywhere else).
	//  • phones / mobile web → a bottom sheet: drag the grabber down to dismiss,
	//    body scrolls when it overflows, padded clear of the system nav bar.
	//  • wider screens → a centered dialog (also height-capped + scrollable).
	// A single bound `open` drives whichever is mounted, so callers never branch.
	let {
		open = $bindable(false),
		onOpenChange,
		title,
		description,
		headed = true,
		id,
		rows,
		onRow,
		onField,
		onSubmit,
		class: className,
		contentClass = '',
		children
	}: {
		open?: boolean;
		/** Fired on open/close — for the `open={expr}` (non-bound) pattern. */
		onOpenChange?: (open: boolean) => void;
		/** Accessible title (shown visibly unless `headed={false}`). */
		title: string;
		description?: string;
		/** Show the visible header (title + description). Default true; pass false
		 *  when the body renders its own header (an sr-only title is kept for a11y). */
		headed?: boolean;
		/** Stable id — REQUIRED to use the iOS native sheet, and only useful with
		 *  `rows`: an `id` on its own does not opt into the native path. */
		id?: string;
		/** Native row spec — when present (with `id`) iOS renders a native sheet.
		 *  May start empty and fill in later; only its PRESENCE picks the branch. */
		rows?: NativeSheetRow[];
		/** A native `action` row was tapped. */
		onRow?: (rowId: string) => void;
		/** A native form field changed. */
		onField?: (rowId: string, value: string) => void;
		/** A native `submit` row was tapped (values = parsed `{rowId: value}`). */
		onSubmit?: (rowId: string, values: Record<string, string>) => void;
		/** Extra classes for the sheet / dialog surface. */
		class?: string;
		/** Alias of `class`, kept for existing callers. */
		contentClass?: string;
		children: Snippet;
	} = $props();

	const mobile = new MediaQuery('(max-width: 639px)');
	const handle = (v: boolean) => {
		open = v;
		onOpenChange?.(v);
	};

	// iOS native sheets — present only when the app registered a bridge that
	// supports them AND this caller wired the native path with an id + rows.
	// Everything else uses the web sheet / dialog. Latched for the component's
	// life (see `shouldUseNativeSheet`): the branch must not move under a mounted
	// sheet, so reading the props once here is the point, not an oversight. The
	// `untrack` says so — it is a no-op at init, where nothing is tracking, and
	// keeps the latch if this is ever moved somewhere that is.
	const nav = nativeSheetBridge();
	const useNative = untrack(() => {
		const native = shouldUseNativeSheet({ canPresent: !!nav?.presentSheet, id, rows });
		// An `id` with no `rows` on a native-capable host used to take the native
		// branch and then render nothing, with no error anywhere: the modal simply
		// never appeared. It now falls back to the web sheet — which works — but
		// the caller almost certainly meant to ship native rows, so say so. Not
		// dev-gated, matching nav-pill's native diagnostics: this is unreachable
		// off iOS, and a TestFlight build is exactly where it gets found.
		if (!native && nav?.presentSheet && id)
			console.warn(
				`[pendi-modal] "${id}" passed an id but no rows — using the web sheet. ` +
					'Pass `rows` to render the iOS native sheet.'
			);
		return native;
	});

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

	// Present / re-present (rows are reactive) while open; dismiss when closed or
	// when the rows empty out — an open sheet with no rows would be invisible,
	// and the branch is latched so there is no web sheet waiting behind it.
	let warnedEmpty = false;
	$effect(() => {
		if (!useNative || !nav?.presentSheet || !id) return;
		const present = nativeSheetRowsToPresent(open, rows);
		if (present) void nav.presentSheet({ id, tint: nativeSheetTint(), rows: present });
		else {
			if (open && !warnedEmpty) {
				warnedEmpty = true; // once per instance — loud, not a spammer
				console.warn(`[pendi-modal] "${id}" opened with no rows — nothing to present.`);
			}
			void nav.dismissSheet?.(id);
		}
	});

	// While this sheet is open, declare a global overlay so the container (the app
	// shell) can hide the floating nav pill — it is fixed + z-50 and would clip this
	// sheet's footer otherwise. The container owns the hiding; we only declare state.
	$effect(() => {
		if (!open) return;
		// untrack: push() reads the overlay's internal count; without this the effect
		// would depend on its own write and re-run forever.
		return untrack(() => overlay.push());
	});

	// ── Drag-to-dismiss for the mobile bottom sheet (web parity with native) ──
	// The gesture lives on the grabber only, so scrolling the body still works.
	let dragY = $state(0);
	let dragging = $state(false);
	let startY = 0;
	let dismissTimer: ReturnType<typeof setTimeout> | undefined;
	const DRAG_DISMISS_PX = 110;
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
				// Stay inside the safe area on every edge: cap the height below the notch
				// (top), pad the sides for landscape/curved insets, clear the system bar
				// at the bottom. The pill is hidden while this sheet is open, so we don't
				// reserve its height. `--safe-area-inset-bottom` is the REAL system-bar
				// height the native shell publishes (tauri-plugin-safe-area-insets-css):
				// Android's WebView leaves env(safe-area-inset-bottom)=0 for the nav bar,
				// so env alone can't clear it; env is the web fallback. Body scrolls over.
				'flex max-h-[calc(100dvh-env(safe-area-inset-top)-1rem)] flex-col gap-0 overflow-x-hidden overflow-y-auto overscroll-contain rounded-t-2xl pt-1 pr-[max(0.75rem,env(safe-area-inset-right))] pb-[calc(var(--safe-area-inset-bottom,env(safe-area-inset-bottom))+1rem)] pl-[max(0.75rem,env(safe-area-inset-left))]',
				contentClass,
				className
			)}
		>
			<!-- Grabber — drag it down to dismiss (a pointer-only enhancement; the
			     sheet is still dismissible via the backdrop / Escape). Sticky, so a
			     tall body can't scroll the only dismiss affordance off the top: it
			     needs its own background to stay opaque over the content sliding
			     under it. Pointer capture is unaffected by the positioning, so the
			     drag still tracks after the body has scrolled. -->
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="sticky top-0 z-10 flex shrink-0 cursor-grab touch-none justify-center bg-popover pt-1 pb-2.5"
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
			class={cn(
				'flex max-h-[85vh] flex-col gap-4 overflow-x-hidden overflow-y-auto sm:max-w-lg',
				contentClass,
				className
			)}
		>
			{#if headed}
				<!-- The close button sits absolutely at right-2 and is size-7, so it
				     intrudes 1.25rem into the content box; pr-6 clears it by a hair and
				     a long title wraps beside it instead of running underneath. The
				     sheet variant hides that button, so it needs no such gutter. -->
				<Dialog.Header class="pr-6">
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
