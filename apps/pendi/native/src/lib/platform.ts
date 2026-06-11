/**
 * Compile-time platform branching. The Tauri CLI sets TAURI_ENV_PLATFORM for
 * the frontend build ('darwin' | 'windows' | 'linux' | 'android' | 'ios');
 * plain `vite dev` in a browser leaves it undefined → treated as desktop.
 */
export const TAURI_PLATFORM: string =
	(import.meta.env.TAURI_ENV_PLATFORM as string | undefined) ?? 'desktop';

export const IS_MOBILE = TAURI_PLATFORM === 'android' || TAURI_PLATFORM === 'ios';
