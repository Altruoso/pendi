import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, loadEnv, type Plugin } from 'vite';

// The FloraSynth wasm is a pthreads build → needs SharedArrayBuffer → needs the
// document to be cross-origin isolated (COOP/COEP). We scope those headers to the
// /tree-studio/ path ONLY (the standalone tree-generation page), so the rest of
// the app stays non-isolated and keeps loading cross-origin S3 media / embeds /
// OAuth popups. Prod sets the same headers for that path at the static host /
// Tauri protocol.
const ISOLATED_PREFIXES = ['/tree-studio/'];
function treeStudioIsolation(): Plugin {
	return {
		name: 'tree-studio-isolation',
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				if (req.url && ISOLATED_PREFIXES.some((p) => req.url!.startsWith(p))) {
					res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
					res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
					res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
				}
				next();
			});
		}
	};
}

/** Extract a bare hostname from a full URL or a bare host string, or undefined. */
function hostnameOf(value: string | undefined): string | undefined {
	if (!value?.trim()) return undefined;
	try {
		return new URL(value.includes('://') ? value : `https://${value}`).hostname;
	} catch {
		return undefined;
	}
}

/**
 * The dev server's Host allow-list. Vite blocks any request whose Host header
 * isn't listed (a DNS-rebinding guard). Loopback is always fine, but a request
 * proxied IN through a tunnel — e.g. the Dodo checkout redirect landing back on
 * this app via nginx + a cloudflared tunnel — arrives with the tunnel's Host, so
 * that host must be allowed. Sourced entirely from the root .env so no one edits
 * this file per machine:
 *   - `.trycloudflare.com` — the random quick-tunnel domain (mobile dev).
 *   - `DEV_ALLOWED_HOSTS` — explicit hosts, comma/space-separated (your own named
 *     tunnel/proxy, e.g. `soham-dev.pendi.io`).
 *   - auto-derived from `CF_TUNNEL_HOSTNAME` and `PUBLIC_API_URL` — the same
 *     named tunnel already fronts web + /api here, so the common case needs no
 *     extra config.
 */
function devAllowedHosts(env: Record<string, string>): string[] {
	const hosts = new Set<string>(['.trycloudflare.com']);
	for (const h of (env.DEV_ALLOWED_HOSTS ?? '').split(/[\s,]+/)) {
		if (h.trim()) hosts.add(h.trim());
	}
	for (const url of [env.CF_TUNNEL_HOSTNAME, env.PUBLIC_API_URL]) {
		const host = hostnameOf(url);
		if (host) hosts.add(host);
	}
	return [...hosts];
}

// Read env (incl. PUBLIC_API_URL, baked at build time) from the monorepo root
// .env. A function config so we can loadEnv() for the dev-server allow-list.
export default defineConfig(({ mode }) => {
	const env = loadEnv(mode, '../../..', '');
	return {
		plugins: [treeStudioIsolation(), tailwindcss(), sveltekit()],
		envDir: '../../..',
		server: {
			allowedHosts: devAllowedHosts(env),
			watch: {
				// `build/` is the adapter's output, not vite's `outDir`, so vite does
				// not ignore it for us; `static/tree-studio` is a generated bundle.
				// Both were being watched, and touching the studio alone caused 90
				// full page reloads in one session.
				ignored: ['**/build/**', '**/static/tree-studio/**']
			}
		}
	};
});
