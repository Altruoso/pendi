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

/**
 * Runtime iOS major version, read from the WKWebView user-agent
 * (`…CPU iPhone OS 18_6 like Mac OS X…`). 0 when not on iOS. Runtime — not
 * compile-time — because one build runs on every iOS version.
 *
 * Used to pick the native-nav rendering: iOS 26+ has Liquid Glass (the floating
 * pill composition), iOS < 26 only the classic full-width bar. NB this tracks
 * the *runtime* OS; the plugin's Swift also gates on the build SDK
 * (`#if compiler(>=6.2)`), so the two agree only when built with Xcode 26+
 * (which is our toolchain).
 */
export function iosMajorVersion(): number {
	if (TAURI_PLATFORM !== 'ios' || typeof navigator === 'undefined') return 0;
	const m = navigator.userAgent.match(/\bOS (\d+)_/);
	return m ? parseInt(m[1], 10) : 0;
}

/** True on iOS versions that render the native tab bar as a Liquid Glass pill. */
export const IS_IOS_GLASS = (): boolean => iosMajorVersion() >= 26;
