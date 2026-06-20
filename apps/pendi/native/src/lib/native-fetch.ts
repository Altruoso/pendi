import { isTauri } from '@tauri-apps/api/core';

/**
 * The fetch the native app talks to APIs with. Under Tauri it's the http
 * plugin (requests go out from Rust — no CORS, which matters for arbitrary
 * self-hosted instances); in plain-browser dev it's window.fetch.
 *
 * In dev builds the returned fetch is wrapped to log every request through
 * `@tauri-apps/plugin-log`, so native API traffic (method, URL, status,
 * timing, errors) shows up in the `tauri android dev` / logcat output —
 * the on-device WebView inspector is unreliable on a physical phone. Release
 * builds get the bare plugin fetch (the Rust log plugin is debug-only too).
 */
export async function nativeFetch(): Promise<typeof fetch> {
	if (!isTauri()) return window.fetch.bind(window);
	const { fetch: tauriFetch } = await import('@tauri-apps/plugin-http');
	if (!import.meta.env.DEV) return tauriFetch as typeof fetch;

	const { info, warn, error } = await import('@tauri-apps/plugin-log');
	let seq = 0;
	const logged: typeof fetch = async (input, init) => {
		const id = ++seq;
		const method = (
			init?.method ?? (input instanceof Request ? input.method : 'GET')
		).toUpperCase();
		const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
		const started = performance.now();
		void info(`[fetch #${id}] → ${method} ${url}`);
		try {
			const res = await (tauriFetch as typeof fetch)(input, init);
			const ms = Math.round(performance.now() - started);
			const line = `[fetch #${id}] ← ${res.status} ${res.statusText || ''} ${method} ${url} (${ms}ms)`;
			void (res.ok ? info(line) : warn(line));
			return res;
		} catch (e) {
			const ms = Math.round(performance.now() - started);
			void error(
				`[fetch #${id}] ✗ ${method} ${url} (${ms}ms): ${e instanceof Error ? e.message : String(e)}`
			);
			throw e;
		}
	};
	return logged;
}
