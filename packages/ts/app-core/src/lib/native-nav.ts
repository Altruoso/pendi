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

export interface NativeNavItem {
	/** Reported back on selection. */
	id: string;
	title: string;
	/** SF Symbol name (e.g. `house.fill`); used when no `image` is given. */
	sfSymbol?: string;
	/** base64 or `data:` URL. */
	image?: string;
	circular?: boolean;
	/** Badge text (iOS only; macOS ignores it). */
	badge?: string;
}

/**
 * A non-tab element beside the page tabs. Distinct from {@link NativeNavItem}
 * because these never navigate and never own the bar's selection: the nav
 * intercepts their id and re-asserts the current tab.
 */
export interface NativeNavAccessory {
	/** Reported through {@link NativeNavBridge.onSelected} when tapped. */
	id: string;
	/** Takes precedence over `sfSymbol`. */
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
	/** iOS renders it as a native tab-bar accessory, with taps arriving via
	 *  `onSelected` under this id; macOS uses
	 *  {@link NativeNavBridge.setProfileButton} instead. */
	accessory?: NativeNavAccessory;
	/**
	 * A non-navigating action between the tabs and the `accessory`. Taps arrive via
	 * `onSelected` under this id, and the caller re-selects the real tab, so the
	 * bar's highlight never rests here. Kept apart from `items` on purpose — those
	 * are page tabs, carrying selection and badges. The iOS composition honours it;
	 * macOS's dedicated tab-bar path ignores it.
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

	/** `image` (base64 or data URL) takes precedence over `sfSymbol`. */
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
