import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, loadEnv } from 'vite';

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
 * Dev-server Host allow-list (see the Pendi web vite.config for the full
 * rationale). Vite blocks requests whose Host header isn't listed, so a request
 * proxied in through a tunnel/reverse proxy must have its host allowed. All from
 * the root .env: `.trycloudflare.com`, the explicit `DEV_ALLOWED_HOSTS` list, and
 * the host auto-derived from `CF_TUNNEL_HOSTNAME` / the admin API URLs.
 */
function devAllowedHosts(env: Record<string, string>): string[] {
	const hosts = new Set<string>(['.trycloudflare.com']);
	for (const h of (env.DEV_ALLOWED_HOSTS ?? '').split(/[\s,]+/)) {
		if (h.trim()) hosts.add(h.trim());
	}
	for (const url of [env.CF_TUNNEL_HOSTNAME, env.PUBLIC_ADMIN_API_URL, env.PUBLIC_PENDI_API_URL]) {
		const host = hostnameOf(url);
		if (host) hosts.add(host);
	}
	return [...hosts];
}

// Read env (incl. the PUBLIC_* admin/Pendi API URLs, baked at build time) from the
// monorepo root .env. A function config so we can loadEnv() for the allow-list.
export default defineConfig(({ mode }) => {
	const env = loadEnv(mode, '../../..', '');
	return {
		plugins: [tailwindcss(), sveltekit()],
		envDir: '../../..',
		server: {
			allowedHosts: devAllowedHosts(env)
		}
	};
});
