/**
 * Native bottom-navigation bridge — the Apple-platform seam for the bottom
 * nav. On iOS and macOS the native shell provides this (a thin passthrough to
 * tauri-plugin-system-components, which floats a real Liquid Glass tab bar over the
 * webview); web and every non-Apple build leave it undefined and the shared
 * HTML nav pill renders instead.
 *
 * app-core owns this interface so the nav component never imports the Tauri
 * plugin directly — exactly the arrangement used for {@link HealthBridge}.
 */

import type { NativeSheetConfig } from '@pendi/ui/native-sheet';

/** One item in the native tab bar. Maps 1:1 to the plugin's `TabItem`. */
export interface NativeNavItem {
	/** Stable id reported back on selection. */
	id: string;
	/** Label under the icon. */
	title: string;
	/** SF Symbol name (e.g. `house.fill`); used when no `image` is given. */
	sfSymbol?: string;
	/** Bitmap icon as base64 / `data:` URL (e.g. the user's avatar). */
	image?: string;
	/** Clip `image` to a circle (avatar style). */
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
	/** Label under the avatar (e.g. "Profile"); iOS renders it like a tab title. */
	title?: string;
}

export interface NativeNavConfig {
	items: NativeNavItem[];
	/** Initially-selected item; defaults to the first. */
	selectedId?: string;
	/** Hex accent `#RRGGBB[AA]` — selected tint on iOS, capsule tint on macOS. */
	tint?: string;
	/**
	 * Optional circular account button beside the bar. iOS renders it as a
	 * native tab-bar accessory (taps arrive via `onSelected` with this id);
	 * macOS uses {@link NativeNavBridge.setProfileButton} instead.
	 */
	accessory?: NativeNavAccessory;
	/**
	 * Optional non-navigating action rendered between the tabs and the
	 * `accessory` — Pendi uses it for quick capture, so the native bar offers the
	 * same "+" the HTML pill does. Taps arrive via `onSelected` with this id; the
	 * caller opens its surface and re-selects the real tab, so the bar's
	 * highlight never rests here.
	 *
	 * Kept apart from `items` on purpose: `items` are page tabs (they carry
	 * selection and badges), and folding an action in would blur that. Honoured
	 * by the iOS composition; macOS's dedicated tab-bar path ignores it.
	 */
	action?: NativeNavAccessory;
}

// The native-sheet row / config types now live in @pendi/ui (the shared
// ResponsiveModal consumes them); re-export from this native-nav seam so app-core
// callers keep their import site and the bridge signature below stays in sync.
export type {
	NativeSheetSelectOption,
	NativeSheetRow,
	NativeSheetConfig
} from '@pendi/ui/native-sheet';

/**
 * The Apple-only bottom-nav bridge. `configure` rejects on non-Apple
 * platforms, which is the supported way to detect that the native bar is
 * unavailable: the caller catches it and keeps the HTML pill.
 *
 * The `*Sheet` methods are iOS-only (native liquid-glass sheets); they're
 * undefined on macOS, where callers fall back to a web sheet.
 */
export interface NativeNavBridge {
	/** Mount or reconfigure the native bar. Rejects on non-Apple platforms. */
	configure(config: NativeNavConfig): Promise<void>;
	/** Subscribe to user taps; resolves an unsubscribe function. */
	onSelected(handler: (id: string) => void): Promise<() => void>;
	/** Programmatically highlight a tab (emits no selection event). */
	select(id: string): Promise<void>;
	/** Set (or clear, when omitted) a tab badge. No-ops where unsupported. */
	setBadge(id: string, value?: string): Promise<void>;
	/** Unmount the native bar. */
	remove(): Promise<void>;

	/**
	 * The screen region the native bar occludes, in CSS px (iOS only). Today just
	 * `bottom` (bar height + bottom safe area) so the web can pad sheets/content
	 * out from under the floating bar. Undefined off iOS (desktop sheets are
	 * centered dialogs, never covered).
	 */
	insets?(): Promise<{ bottom: number }>;

	/**
	 * Mount or update a standalone glass button beside the bar (bottom-trailing)
	 * — the account/avatar control, à la Apple Music's floating search button.
	 * `image` (base64 / data URL) takes precedence over `sfSymbol`.
	 */
	setProfileButton(opts: { image?: string; sfSymbol?: string; tint?: string }): Promise<void>;
	/**
	 * Patch the profile button's photo/symbol in place — for when the avatar
	 * changes (e.g. a new upload on the settings page). On iOS the avatar is the
	 * nav container's child button, so {@link setProfileButton} is a no-op and
	 * `configure()` can't repaint it; this updates the existing button without
	 * rebuilding the bar. Optional/absent where setProfileButton already updates
	 * (macOS) or there's no native button (Android → HTML pill).
	 */
	updateProfileButton?(opts: { image?: string; sfSymbol?: string; tint?: string }): Promise<void>;
	/** Subscribe to taps on the profile button; resolves an unsubscribe fn. */
	onProfileTap(handler: () => void): Promise<() => void>;
	/** Remove the profile button. */
	removeProfileButton(): Promise<void>;

	/** Present a native liquid-glass sheet (iOS only). */
	presentSheet?(config: NativeSheetConfig): Promise<void>;
	/** Dismiss a native sheet by id (iOS only). */
	dismissSheet?(id: string): Promise<void>;
	/** Subscribe to native sheet row taps; resolves an unsubscribe fn (iOS only). */
	onSheetRow?(handler: (rowId: string, sheetId: string) => void): Promise<() => void>;
	/** Subscribe to native sheet user-dismissal (iOS only). */
	onSheetDismissed?(handler: (sheetId: string) => void): Promise<() => void>;
	/** Subscribe to form-field value changes in a native sheet (iOS only). */
	onSheetField?(
		handler: (sheetId: string, rowId: string, value: string) => void
	): Promise<() => void>;
	/** Subscribe to `submit` row taps (values = JSON object string) (iOS only). */
	onSheetSubmit?(
		handler: (sheetId: string, rowId: string, values: string) => void
	): Promise<() => void>;
}
