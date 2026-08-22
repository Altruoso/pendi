/**
 * Native bottom-navigation bridge — the Apple-platform seam for the bottom nav.
 * The native shell provides it on iOS and macOS (a passthrough to
 * tauri-plugin-system-components); web and every non-Apple build leave it
 * undefined and the shared HTML nav pill renders instead.
 *
 * app-core owns the interface so the nav component never imports the Tauri
 * plugin directly, the arrangement {@link HealthBridge} uses.
 */

import type { NativeSheetConfig } from '@pendi/ui/native-sheet';

/** One item in the native tab bar. Maps 1:1 to the plugin's `TabItem`. */
export interface NativeNavItem {
	/** Stable id reported back on selection. */
	id: string;
	title: string;
	/** SF Symbol name (e.g. `house.fill`); used when no `image` is given. */
	sfSymbol?: string;
	/** Bitmap icon as base64 / `data:` URL. */
	image?: string;
	circular?: boolean;
	/** Badge text (iOS only; macOS ignores it). */
	badge?: string;
}

/**
 * A non-tab element rendered alongside the page tabs — the account avatar, or a
 * one-shot action like quick capture. Distinct from {@link NativeNavItem}
 * because these never navigate and never own the bar's selection: the nav
 * intercepts their id and re-asserts the current tab.
 */
export interface NativeNavAccessory {
	/** Stable id reported through {@link NativeNavBridge.onSelected} when tapped. */
	id: string;
	/** Bitmap (base64 / data URL) — takes precedence over `sfSymbol`. */
	image?: string;
	sfSymbol?: string;
	/** iOS renders it like a tab title. */
	title?: string;
}

export interface NativeNavConfig {
	items: NativeNavItem[];
	/** Initially-selected item; defaults to the first. */
	selectedId?: string;
	/** Hex accent `#RRGGBB[AA]` — selected tint on iOS, capsule tint on macOS. */
	tint?: string;
	/**
	 * Optional circular account button beside the bar. iOS renders it as a native
	 * tab-bar accessory (taps arrive via `onSelected` with this id); macOS uses
	 * {@link NativeNavBridge.setProfileButton} instead.
	 */
	accessory?: NativeNavAccessory;
	/**
	 * Optional non-navigating action rendered between the tabs and the
	 * `accessory`. Taps arrive via `onSelected` with this id; the caller opens its
	 * surface and re-selects the real tab, so the bar's highlight never rests
	 * here. Kept apart from `items` on purpose — those are page tabs, carrying
	 * selection and badges. Honoured by the iOS composition; macOS's dedicated
	 * tab-bar path ignores it.
	 */
	action?: NativeNavAccessory;
}

// Re-exported from @pendi/ui, where ResponsiveModal consumes them, so app-core
// callers keep one import site and the bridge signature below stays in sync.
export type {
	NativeSheetSelectOption,
	NativeSheetRow,
	NativeSheetConfig
} from '@pendi/ui/native-sheet';

/**
 * The Apple-only bottom-nav bridge. The `*Sheet` methods are iOS-only (native
 * liquid-glass sheets); they are undefined on macOS, where callers fall back to
 * a web sheet.
 */
export interface NativeNavBridge {
	/** Rejects on non-Apple platforms, which is the supported way to detect that
	 *  the native bar is unavailable: the caller catches and keeps the HTML pill. */
	configure(config: NativeNavConfig): Promise<void>;
	/** Resolves an unsubscribe function. */
	onSelected(handler: (id: string) => void): Promise<() => void>;
	/** Programmatically highlight a tab (emits no selection event). */
	select(id: string): Promise<void>;
	/** Set (or clear, when omitted) a tab badge. No-ops where unsupported. */
	setBadge(id: string, value?: string): Promise<void>;
	remove(): Promise<void>;

	/**
	 * The screen region the native bar occludes, in CSS px, so the web can pad
	 * content out from under the floating bar. Undefined off iOS, where a sheet is
	 * a centered dialog and never covered.
	 */
	insets?(): Promise<{ bottom: number }>;

	/**
	 * Mount or update a standalone glass button beside the bar (bottom-trailing).
	 * `image` (base64 / data URL) takes precedence over `sfSymbol`.
	 */
	setProfileButton(opts: { image?: string; sfSymbol?: string; tint?: string }): Promise<void>;
	/**
	 * Patch the profile button's photo/symbol in place. On iOS the avatar is the
	 * nav container's child button, so {@link setProfileButton} is a no-op and
	 * `configure()` cannot repaint it. Absent where setProfileButton already
	 * updates (macOS) or there is no native button (Android → HTML pill).
	 */
	updateProfileButton?(opts: { image?: string; sfSymbol?: string; tint?: string }): Promise<void>;
	onProfileTap(handler: () => void): Promise<() => void>;
	removeProfileButton(): Promise<void>;

	presentSheet?(config: NativeSheetConfig): Promise<void>;
	dismissSheet?(id: string): Promise<void>;
	onSheetRow?(handler: (rowId: string, sheetId: string) => void): Promise<() => void>;
	onSheetDismissed?(handler: (sheetId: string) => void): Promise<() => void>;
	onSheetField?(
		handler: (sheetId: string, rowId: string, value: string) => void
	): Promise<() => void>;
	/** `values` is a JSON object string. */
	onSheetSubmit?(
		handler: (sheetId: string, rowId: string, values: string) => void
	): Promise<() => void>;
}
