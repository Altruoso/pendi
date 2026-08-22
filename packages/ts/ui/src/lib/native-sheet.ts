/**
 * Native liquid-glass sheet seam for @pendi/ui's ResponsiveModal.
 *
 * The modal lives in the design-system package but the iOS sheet is an app
 * concern, so the app REGISTERS a bridge getter (+ live accent tint) once at
 * boot and the modal reads it lazily — a neutral hand-off with no import cycle,
 * mirroring the `overlay` singleton. Off iOS, and anywhere the app never
 * registers, the getters return undefined and the modal falls back to the web
 * sheet / dialog.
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
 * so a missing input is not a degraded sheet, it is an INVISIBLE one with no
 * error anywhere.
 *
 * The test is `rows !== undefined` ("did the caller wire the native path?") and
 * deliberately NOT "are there rows right now": row content is `$derived` and
 * legitimately starts empty, and THE BRANCH CANNOT MOVE MID-LIFE. Flipping into
 * native after mount leaves the row/dismiss subscriptions unmade (they are wired
 * once, in `onMount`); flipping out while a sheet is presented strands it
 * on-screen under a web dialog. Emptiness is a fact about data and belongs to
 * `nativeSheetRowsToPresent`, which runs on every change.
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
 * Empty rows are the invisible-modal failure by a second route. The branch is
 * latched, so there is no web sheet to fall back to — dismiss instead and let the
 * modal warn. Returns the rows rather than a verb so the caller can present
 * without re-asserting they are there.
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
