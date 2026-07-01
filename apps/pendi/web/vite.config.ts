import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, type Plugin } from 'vite';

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

// Read env (incl. PUBLIC_API_URL, baked at build time) from the monorepo root .env.
export default defineConfig({
	plugins: [treeStudioIsolation(), tailwindcss(), sveltekit()],
	envDir: '../../..',
	server: {
		// Mobile dev serves the app to a phone through a Cloudflare quick tunnel +
		// nginx (apps/pendi/native/scripts/tauri.sh). Vite blocks requests whose
		// Host header isn't allow-listed; the quick-tunnel hostname is random per
		// run, so trust the whole trycloudflare.com domain in dev. HMR over the
		// tunnel won't connect (wrong port) but the app loads fine; local dev is
		// unaffected.
		allowedHosts: ['.trycloudflare.com']
	}
});
