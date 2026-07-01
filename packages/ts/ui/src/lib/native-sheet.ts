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
