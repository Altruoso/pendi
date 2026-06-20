import { isTauri } from '@tauri-apps/api/core';
import type { Store } from '@tauri-apps/plugin-store';

export type ConnMode = 'hosted' | 'custom' | 'local';

export interface ConnState {
	mode: ConnMode | null; // null = not onboarded yet
	apiUrl: string; // effective base URL for hosted/custom
	token?: string; // bearer session token (remote modes)
}

const FILE = 'pendi-conn.json';
const LS_KEY = 'pendi-conn'; // plain-browser dev fallback

/**
 * The native app's connection: which backend (hosted / custom URL / local
 * embedded db) and the session token. Persisted via the Tauri store plugin
 * in appData; localStorage when running as a plain web page in dev.
 */
class ConnStore {
	mode = $state<ConnMode | null>(null);
	apiUrl = $state<string>('');
	token = $state<string | undefined>(undefined);
	loaded = $state(false);
	#store: Store | null = null;

	/** Onboarded and usable: local mode, or a remote mode with a session. */
	get configured(): boolean {
		return this.mode === 'local' || (this.mode !== null && !!this.token);
	}

	async init(defaultApiUrl: string): Promise<void> {
		if (this.loaded) return;
		if (isTauri()) {
			const { load } = await import('@tauri-apps/plugin-store');
			this.#store = await load(FILE, { autoSave: true, defaults: {} });
			const saved = await this.#store.get<ConnState>('conn');
			if (saved) {
				this.mode = saved.mode;
				this.apiUrl = saved.apiUrl;
				this.token = saved.token;
			}
		} else {
			try {
				const raw = localStorage.getItem(LS_KEY);
				if (raw) {
					const saved = JSON.parse(raw) as ConnState;
					this.mode = saved.mode;
					this.apiUrl = saved.apiUrl;
					this.token = saved.token;
				}
			} catch {
				// Corrupt dev state — start fresh.
			}
		}
		// Cloudflare quick tunnels are single-session: a persisted
		// *.trycloudflare.com URL from a previous `tauri dev` run is dead by
		// definition. Re-point at this build's PUBLIC_API_URL (the live
		// tunnel) and heal the store — the token stays valid, since it's the
		// same API behind a new hostname.
		if (
			/^https:\/\/[a-z0-9-]+\.trycloudflare\.com(\/api)?\/?$/i.test(this.apiUrl) &&
			defaultApiUrl &&
			this.apiUrl !== defaultApiUrl
		) {
			this.apiUrl = defaultApiUrl;
			await this.#persist();
		}
		if (!this.apiUrl) this.apiUrl = defaultApiUrl;
		this.loaded = true;
	}

	async #persist(): Promise<void> {
		const snap: ConnState = { mode: this.mode, apiUrl: this.apiUrl, token: this.token };
		if (this.#store) await this.#store.set('conn', snap);
		else localStorage.setItem(LS_KEY, JSON.stringify(snap));
	}

	async connectRemote(mode: 'hosted' | 'custom', apiUrl: string, token: string): Promise<void> {
		this.mode = mode;
		this.apiUrl = apiUrl.replace(/\/+$/, '');
		this.token = token;
		await this.#persist();
	}

	/** Sync on purpose: PendiClient/better-auth token getters are sync. */
	setToken(token: string): void {
		this.token = token;
		void this.#persist();
	}

	async useLocal(): Promise<void> {
		this.mode = 'local';
		this.token = undefined;
		await this.#persist();
	}

	async reset(): Promise<void> {
		this.mode = null;
		this.token = undefined;
		await this.#persist();
	}
}

export const conn = new ConnStore();
