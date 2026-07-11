import { isTauri } from '@tauri-apps/api/core';
import type { Store } from '@tauri-apps/plugin-store';
import { LOCAL_MODE_ENABLED } from './local-mode';

export type ConnMode = 'hosted' | 'custom' | 'local';

export interface ConnState {
	mode: ConnMode | null; // null = not onboarded yet
	apiUrl: string; // effective base URL for hosted/custom
	token?: string; // bearer session token (remote modes)
	hasLocalProfile?: boolean; // a local profile exists in the embedded db (outlives logout)
	localProfileName?: string; // its display name, for a "continue as …" resume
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
	// A local profile persists in the embedded db across a logout (which only
	// clears mode/token). These remember it so /welcome can offer to resume it.
	hasLocalProfile = $state(false);
	localProfileName = $state<string | undefined>(undefined);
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
				this.hasLocalProfile = !!saved.hasLocalProfile;
				this.localProfileName = saved.localProfileName;
			}
		} else {
			try {
				const raw = localStorage.getItem(LS_KEY);
				if (raw) {
					const saved = JSON.parse(raw) as ConnState;
					this.mode = saved.mode;
					this.apiUrl = saved.apiUrl;
					this.token = saved.token;
					this.hasLocalProfile = !!saved.hasLocalProfile;
					this.localProfileName = saved.localProfileName;
				}
			} catch {
				// Corrupt dev state — start fresh.
			}
		}
		// Local mode is feature-gated off in this build: don't restore a stale
		// on-device profile (that would boot into the now-absent db_* IPC). Drop
		// to /welcome for a hosted sign-in instead. In-memory only — the local db
		// + profile markers stay on disk, dormant, so re-enabling the feature in
		// a dev build resumes them untouched.
		if (this.mode === 'local' && !LOCAL_MODE_ENABLED) this.mode = null;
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
		const snap: ConnState = {
			mode: this.mode,
			apiUrl: this.apiUrl,
			token: this.token,
			hasLocalProfile: this.hasLocalProfile,
			localProfileName: this.localProfileName
		};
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
		// Local mode is compiled out of this build — refuse to enter it (the UI
		// entry points are hidden too; this guards the programmatic path).
		if (!LOCAL_MODE_ENABLED) return;
		this.mode = 'local';
		this.token = undefined;
		await this.#persist();
	}

	/** Re-enter the existing local profile (e.g. after logging out of a remote
	 *  account). Same as useLocal, named for intent at the call site. */
	async resumeLocal(): Promise<void> {
		await this.useLocal();
	}

	/** Remember that a usable local profile now exists on this device, so a later
	 *  logout can offer to resume it rather than re-running setup. Survives reset(). */
	async markLocalProfile(name?: string): Promise<void> {
		this.hasLocalProfile = true;
		if (name?.trim()) this.localProfileName = name.trim();
		await this.#persist();
	}

	async reset(): Promise<void> {
		// Only the session is dropped — mode and token. `hasLocalProfile`/
		// `localProfileName` stay so a logged-out device can still resume the
		// embedded profile (the local db itself is never touched here).
		this.mode = null;
		this.token = undefined;
		await this.#persist();
	}

	/** A full local wipe: forget the profile markers too, not just the session,
	 *  so /welcome offers a clean start rather than "Continue as …". The embedded
	 *  db is erased separately (runtime.wipeLocal → wipeLocalData). */
	async clearLocalProfile(): Promise<void> {
		this.mode = null;
		this.token = undefined;
		this.hasLocalProfile = false;
		this.localProfileName = undefined;
		await this.#persist();
	}
}

export const conn = new ConnStore();
