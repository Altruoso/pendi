/**
 * The on-device (BYOK) Anthropic client factory. Chat runs inside the native
 * webview, so it needs `dangerouslyAllowBrowser` and a host-provided `fetch`
 * (the Tauri `plugin-http` fetch) — that fetch issues the request from Rust, so
 * it sidesteps browser CORS and keeps the key off the page's own network stack.
 * Server-side, construct `new Anthropic({ apiKey })` directly instead.
 */
import Anthropic from "@anthropic-ai/sdk";

export function createBrowserAnthropic(opts: {
  apiKey: string;
  fetch?: typeof globalThis.fetch;
}): Anthropic {
  return new Anthropic({
    apiKey: opts.apiKey,
    dangerouslyAllowBrowser: true,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });
}
