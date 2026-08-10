/**
 * Native liquid-glass sheet seam for @pendi/ui's ResponsiveModal.
 *
 * The modal lives here in the design-system package, but the iOS native sheet it
 * can present is an app concern: the Tauri plugin bridge lives in the app shell
 * (`runtime.nativeNav`). To keep @pendi/ui free of any hard app dependency, the
 * app REGISTERS a bridge getter (+ live accent tint) once at boot, and the modal
 * reads it lazily. Off iOS — and anywhere the app never registers — the getters
 * return undefined and the modal falls back to the web sheet / dialog. This
 * mirrors the `overlay` singleton: a neutral hand-off, no import cycle.
 */

export interface NativeSheetSelectOption {
	value: string;
	label: string;
}

/** One natively-rendered row in an iOS liquid-glass sheet. */
export interface NativeSheetRow {
	id: string;
	/**
	 * `header` (identity), `action` (tappable), `text` (paragraph), `textfield`,
	 * `toggle`, `datetime`, `select`, `submit`. Defaults to `action`.
	 */
	kind?: 'header' | 'action' | 'text' | 'textfield' | 'toggle' | 'datetime' | 'select' | 'submit';
	label: string;
	detail?: string;
	/** Bitmap (base64 / data URL) — e.g. the avatar. Wins over `sfSymbol`. */
	image?: string;
	sfSymbol?: string;
	badge?: string;
	destructive?: boolean;
	/** Back-compat shorthand for `kind: 'header'`. */
	header?: boolean;
	/** Initial value: `textfield` text / `datetime` ISO-8601 / `select` value. */
	value?: string;
	/** Initial `toggle` state. */
	on?: boolean;
	placeholder?: string;
	/** `select` options. */
	options?: NativeSheetSelectOption[];
}

export interface NativeSheetConfig {
	id: string;
	tint?: string;
	rows: NativeSheetRow[];
}

/**
 * The iOS-only sheet methods the modal needs — a structural subset of the app's
 * full native-nav bridge, so `runtime.nativeNav` satisfies it as-is.
 */
export interface NativeSheetBridge {
	presentSheet?(config: NativeSheetConfig): Promise<void>;
	dismissSheet?(id: string): Promise<void>;
	onSheetRow?(handler: (rowId: string, sheetId: string) => void): Promise<() => void>;
	onSheetDismissed?(handler: (sheetId: string) => void): Promise<() => void>;
	onSheetField?(
		handler: (sheetId: string, rowId: string, value: string) => void
	): Promise<() => void>;
	onSheetSubmit?(
		handler: (sheetId: string, rowId: string, values: string) => void
	): Promise<() => void>;
}

/**
 * Does this ResponsiveModal render as a native sheet instead of into the DOM?
 *
 * The native branch renders NOTHING into the DOM — the plugin owns the pixels —
 * so every input this predicate reads must be true before we take it. Missing
 * one is not a degraded sheet, it is an invisible one, with no error anywhere.
 * `rows` is the input that was missing: a caller that passed `id` (for the
 * dismiss/row callbacks) but no `rows` took the native branch and then had
 * nothing to present.
 *
 * The test is `rows !== undefined` — "did the caller wire the native path?" —
 * and deliberately NOT "are there rows right now". Row content is `$derived`
 * and legitimately starts empty (EventDetails' rows are `[]` until a block is
 * selected); branching on it would make this decision reactive, and the branch
 * cannot move mid-life. Flipping into native after mount would leave the row /
 * dismiss subscriptions unmade (they are wired once, in `onMount`), and
 * flipping out of it while a sheet is presented would strand that sheet
 * on-screen underneath a web dialog. Supplied-ness is a fact about the call
 * site, fixed at authoring time; emptiness is a fact about data, and belongs to
 * `nativeSheetRowsToPresent` below, which runs on every change.
 */
export function shouldUseNativeSheet(opts: {
	/** The registered bridge can present sheets — i.e. we are on iOS. */
	canPresent: boolean;
	id: string | undefined;
	rows: NativeSheetRow[] | undefined;
}): boolean {
	return opts.canPresent && !!opts.id && opts.rows !== undefined;
}

/**
 * The rows to present for a native sheet's current state, or `null` to dismiss.
 *
 * Empty rows are the same invisible-modal failure by a second route: an open
 * sheet with nothing in it. There is no useful native sheet to show and no web
 * sheet to fall back to (the branch is latched), so we dismiss and let the
 * modal warn — a caller that opens with no rows has nothing to display on any
 * platform. Returning the rows rather than a verb lets the caller present
 * without re-asserting that they are there.
 */
export function nativeSheetRowsToPresent(
	open: boolean,
	rows: NativeSheetRow[] | undefined
): NativeSheetRow[] | null {
	return open && rows?.length ? rows : null;
}

let bridgeGetter: (() => NativeSheetBridge | undefined) | null = null;
let tintGetter: (() => string | undefined) | null = null;

/** Called once by the app shell at boot, wiring the native bridge + accent tint. */
export function registerNativeSheet(opts: {
	bridge: () => NativeSheetBridge | undefined;
	tint?: () => string | undefined;
}): void {
	bridgeGetter = opts.bridge;
	tintGetter = opts.tint ?? null;
}

/** The live native sheet bridge, or undefined (web, or before registration). */
export function nativeSheetBridge(): NativeSheetBridge | undefined {
	return bridgeGetter?.();
}

/** The live accent `#rrggbb` for the native sheet tint, or undefined. */
export function nativeSheetTint(): string | undefined {
	return tintGetter?.();
}
