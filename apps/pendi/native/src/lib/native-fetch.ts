import { isTauri } from '@tauri-apps/api/core';

/**
 * The fetch the native app talks to APIs with. Under Tauri it's the http
 * plugin (requests go out from Rust — no CORS, which matters for arbitrary
 * self-hosted instances); in plain-browser dev it's window.fetch.
 */
export async function nativeFetch(): Promise<typeof fetch> {
	if (!isTauri()) return window.fetch.bind(window);
	const { fetch: tauriFetch } = await import('@tauri-apps/plugin-http');
	return tauriFetch as typeof fetch;
}
