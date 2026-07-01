/**
 * Compile-time platform branching. The Tauri CLI sets TAURI_ENV_PLATFORM for
 * the frontend build ('darwin' | 'windows' | 'linux' | 'android' | 'ios');
 * plain `vite dev` in a browser leaves it undefined → treated as desktop.
 */
export const TAURI_PLATFORM: string =
	(import.meta.env.TAURI_ENV_PLATFORM as string | undefined) ?? 'desktop';

export const IS_MOBILE = TAURI_PLATFORM === 'android' || TAURI_PLATFORM === 'ios';

/**
 * Apple platforms — iOS and macOS — where the native Liquid Glass bottom nav
 * is available. macOS reports as 'darwin'. Used to dead-code-eliminate the
 * liquid-glass plugin import from Windows/Linux/Android builds.
 */
export const IS_APPLE = TAURI_PLATFORM === 'ios' || TAURI_PLATFORM === 'darwin';

// iOS-26 / Liquid Glass detection intentionally lives NOT here but on the native
// side: `nativeNavBridge()` calls the plugin's `isGlassSupported` (an
// `#available(iOS 26)` check). The WKWebView user-agent freezes the OS version
// (reports "OS 18_x" even on iOS 26), so it cannot be used to detect the version.
