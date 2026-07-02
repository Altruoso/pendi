import { isTauri } from '@tauri-apps/api/core';
import type { Store } from '@tauri-apps/plugin-store';
import { resetApi } from '@pendi/app-core';

export interface ByokState {
	anthropic?: string; // Anthropic API key — powers on-device chat/AI
	chatModel?: string; // optional model-id override for chat
	tmdb?: string; // TMDB key — film & TV metadata + release dates
	igdbClientId?: string; // Twitch/IGDB client id — game metadata + box art
	igdbClientSecret?: string; // Twitch/IGDB client secret (pairs with the id)
}

const FILE = 'pendi-byok.json';
const LS_KEY = 'pendi-byok'; // plain-browser dev fallback
const DEFAULT_CHAT_MODEL = 'claude-opus-4-8';

/**
 * Bring-your-own-keys: the advanced, self-served path. In local/on-device mode
 * the user supplies their OWN provider keys and the matching features run
 * client-side (offloading cost from the hosted Pendi API to them). Phase 1 is
 * the Anthropic chat key; later phases add data providers (TMDB, …). Stored
 * plaintext via the Tauri store plugin (mirroring the session token in
 * pendi-conn.json) — never sent anywhere but the provider itself, never into
 * the persona/context/logs. An OS-keychain follow-up is noted, out of scope.
 */
class ByokStore {
	anthropic = $state<string | undefined>(undefined);
	chatModel = $state<string | undefined>(undefined);
	tmdb = $state<string | undefined>(undefined);
	igdbClientId = $state<string | undefined>(undefined);
	igdbClientSecret = $state<string | undefined>(undefined);
	loaded = $state(false);
	#store: Store | null = null;

	/** A chat key is present → on-device chat is available. */
	get hasChat(): boolean {
		return !!this.anthropic?.trim();
	}

	/** The model on-device chat runs (BYOK override, else the default). */
	get model(): string {
		return this.chatModel?.trim() || DEFAULT_CHAT_MODEL;
	}

	/** A TMDB key is present → on-device film & TV data + releases light up. */
	get hasTmdb(): boolean {
		return !!this.tmdb?.trim();
	}

	/** Both Twitch/IGDB creds present → on-device game metadata lights up
	 *  (IGDB needs the client id AND secret to fetch a Twitch token). */
	get hasIgdb(): boolean {
		return !!(this.igdbClientId?.trim() && this.igdbClientSecret?.trim());
	}

	async init(): Promise<void> {
		if (this.loaded) return;
		if (isTauri()) {
			const { load } = await import('@tauri-apps/plugin-store');
			this.#store = await load(FILE, { autoSave: true, defaults: {} });
			const saved = await this.#store.get<ByokState>('byok');
			if (saved) this.#apply(saved);
		} else {
			try {
				const raw = localStorage.getItem(LS_KEY);
				if (raw) this.#apply(JSON.parse(raw) as ByokState);
			} catch {
				// Corrupt dev state — start fresh.
			}
		}
		this.loaded = true;
	}

	#apply(s: ByokState): void {
		this.anthropic = s.anthropic;
		this.chatModel = s.chatModel;
		this.tmdb = s.tmdb;
		this.igdbClientId = s.igdbClientId;
		this.igdbClientSecret = s.igdbClientSecret;
	}

	async #persist(): Promise<void> {
		const snap: ByokState = {
			anthropic: this.anthropic,
			chatModel: this.chatModel,
			tmdb: this.tmdb,
			igdbClientId: this.igdbClientId,
			igdbClientSecret: this.igdbClientSecret
		};
		if (this.#store) await this.#store.set('byok', snap);
		else localStorage.setItem(LS_KEY, JSON.stringify(snap));
	}

	/** Merge a patch (omit a field to leave it; '' to clear it), persist, then
	 *  re-resolve the api so capabilities refresh on the next read. Every keyed
	 *  provider reads these fields live per-call, so a key added later takes
	 *  effect with no app restart. */
	async set(patch: Partial<ByokState>): Promise<void> {
		if ('anthropic' in patch) this.anthropic = patch.anthropic?.trim() || undefined;
		if ('chatModel' in patch) this.chatModel = patch.chatModel?.trim() || undefined;
		if ('tmdb' in patch) this.tmdb = patch.tmdb?.trim() || undefined;
		if ('igdbClientId' in patch) this.igdbClientId = patch.igdbClientId?.trim() || undefined;
		if ('igdbClientSecret' in patch)
			this.igdbClientSecret = patch.igdbClientSecret?.trim() || undefined;
		await this.#persist();
		resetApi();
	}

	/** Wipe every stored key. Granular removal (just chat, just media) goes
	 *  through `set` with empty fields; this is the reset-everything door. */
	async clear(): Promise<void> {
		this.anthropic = undefined;
		this.chatModel = undefined;
		this.tmdb = undefined;
		this.igdbClientId = undefined;
		this.igdbClientSecret = undefined;
		await this.#persist();
		resetApi();
	}
}

export const byok = new ByokStore();
