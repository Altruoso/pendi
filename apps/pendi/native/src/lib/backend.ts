import type { OnboardingProfile } from '@pendi/types';
import { PendiClient } from '@pendi/client';
import { conn } from './conn.svelte';
import { nativeFetch } from './native-fetch';
import { DEFAULT_API_URL } from './api';

/**
 * The minimal surface native pages need today. Day planning always runs
 * @pendi/engine locally; remote modes additionally expose the PendiClient
 * for future screens.
 */
export interface NativeBackend {
	kind: 'remote' | 'local';
	getProfile(): Promise<OnboardingProfile | null>;
	saveProfile(profile: OnboardingProfile): Promise<void>;
	/** Present in remote modes only. */
	api?: PendiClient;
}

let cached: { key: string; backend: Promise<NativeBackend> } | null = null;

/** Backend for the current connection; rebuilt when mode/apiUrl change. */
export function getBackend(): Promise<NativeBackend> {
	const key = `${conn.mode}:${conn.apiUrl}`;
	if (cached?.key === key) return cached.backend;
	const backend = build();
	cached = { key, backend };
	return backend;
}

async function build(): Promise<NativeBackend> {
	if (conn.mode === 'local') {
		const { makeLocalBackend } = await import('./local/local-backend');
		return makeLocalBackend();
	}
	const api = new PendiClient({
		baseUrl: conn.apiUrl || DEFAULT_API_URL,
		mode: conn.mode === 'custom' ? 'self-hosted' : 'hosted',
		token: () => conn.token,
		fetch: await nativeFetch()
	});
	return {
		kind: 'remote',
		api,
		getProfile: () => api.getProfile(),
		saveProfile: async (profile) => {
			await api.saveProfile(profile);
		}
	};
}
