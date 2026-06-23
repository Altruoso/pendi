import { isTauri } from '@tauri-apps/api/core';

export type FetchStrategy = 'tauri' | 'browser';

/**
 * The fetch the native app talks to APIs with — a small, configurable adapter:
 *
 *  - `tauri`   — the Rust http plugin (`@tauri-apps/plugin-http`). Bypasses CORS
 *                (so arbitrary self-hosted origins work without server CORS), but
 *                its traffic does NOT show in chrome://inspect and is awkward to
 *                log. **Default for release builds.**
 *  - `browser` — the WebView's own `fetch`. Subject to CORS (the Pendi API allows
 *                the Tauri origins via CORS_ORIGIN, and exposes `set-auth-token`),
 *                serializes requests exactly like a browser, and — crucial for
 *                debugging — shows up in chrome://inspect's Network tab.
 *                **Default in dev.**
 *
 * Override the default with the `PUBLIC_NATIVE_FETCH` env var (`tauri` | `browser`).
 *
 * In dev the chosen fetch is wrapped to log every request to the WebView console
 * (chrome://inspect) and, when available, `@tauri-apps/plugin-log` (logcat /
 * `tauri android dev`) — including the response body on failures.
 */
export function fetchStrategy(): FetchStrategy {
	const env = import.meta.env as Record<string, string | undefined>;
	const override = String(env.PUBLIC_NATIVE_FETCH ?? '').toLowerCase();
	if (override === 'tauri' || override === 'browser') return override;
	return import.meta.env.DEV ? 'browser' : 'tauri';
}

export async function nativeFetch(): Promise<typeof fetch> {
	const browserFetch = window.fetch.bind(window);
	if (!isTauri()) return browserFetch;

	const strategy = fetchStrategy();
	const base =
		strategy === 'tauri'
			? ((await import('@tauri-apps/plugin-http')).fetch as typeof fetch)
			: browserFetch;

	if (!import.meta.env.DEV) return base;
	return withDevLogging(base, strategy);
}

/** Wrap a fetch to log every request/response (and error bodies) in dev. */
async function withDevLogging(base: typeof fetch, strategy: FetchStrategy): Promise<typeof fetch> {
	let info: ((m: string) => void) | null = null;
	let warn: ((m: string) => void) | null = null;
	let err: ((m: string) => void) | null = null;
	try {
		const log = await import('@tauri-apps/plugin-log');
		info = (m) => void log.info(m);
		warn = (m) => void log.warn(m);
		err = (m) => void log.error(m);
	} catch {
		/* log plugin unavailable — the console logging below still works */
	}

	let seq = 0;
	return async (input, init) => {
		const id = ++seq;
		const method = (
			init?.method ?? (input instanceof Request ? input.method : 'GET')
		).toUpperCase();
		const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
		// Outgoing body (string bodies only — e.g. Better Auth's JSON), secrets masked.
		const reqBody =
			method === 'GET' || method === 'HEAD'
				? ''
				: redactBody((init as RequestInit | undefined)?.body);
		const reqLine = `[fetch:${strategy} #${id}] → ${method} ${url}${reqBody ? `  body: ${reqBody}` : ''}`;
		console.log(reqLine);
		info?.(reqLine);
		const started = performance.now();
		try {
			const res = await base(input, init);
			const ms = Math.round(performance.now() - started);
			const line = `[fetch:${strategy} #${id}] ← ${res.status} ${res.statusText || ''} ${method} ${url} (${ms}ms)`;
			if (res.ok) {
				console.log(line);
				info?.(line);
			} else {
				// Surface the API error body (status alone is rarely enough). Clone so
				// the caller still reads the original body.
				let detail = '';
				try {
					detail = (await res.clone().text()).slice(0, 1000);
				} catch {
					/* body not readable / already consumed */
				}
				const full = detail ? `${line}\n  ↳ ${detail}` : line;
				console.error(full);
				warn?.(full);
			}
			return res;
		} catch (e) {
			const ms = Math.round(performance.now() - started);
			const full = `[fetch:${strategy} #${id}] ✗ ${method} ${url} (${ms}ms): ${e instanceof Error ? e.message : String(e)}`;
			console.error(full);
			err?.(full);
			throw e;
		}
	};
}

/** Mask secret fields in a request body before logging (dev only). Returns '' for
 *  non-string bodies (FormData / streams), which we don't log. */
function redactBody(body: BodyInit | null | undefined): string {
	if (typeof body !== 'string') return '';
	return body
		.replace(/("(?:password|newPassword|currentPassword|token|secret)"\s*:\s*)"[^"]*"/gi, '$1"***"')
		.slice(0, 1000);
}
