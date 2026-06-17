import type { OnboardingProfile } from '@pendi/types';
import { api } from './api.js';
import { runtime } from './runtime.js';
import { getToken } from './token.js';

/** Load the user's server-stored profile (web is online-only). */
export async function loadProfile(): Promise<OnboardingProfile | null> {
	return api.getProfile();
}

/** Upsert the profile server-side. */
export async function saveProfile(profile: OnboardingProfile): Promise<void> {
	await api.saveProfile(profile);
}

/** What a profile sync pulled from the provider (null = the provider didn't
 *  supply that field, so it was left untouched). */
export interface SyncedProfile {
	name: string | null;
	avatar: string | null;
}

/**
 * Pull the display name + avatar from a connected OAuth account into the Pendi
 * profile (email is never touched). `provider` is optional — omit it to sync
 * from the only connected account, e.g. right after an OAuth sign-up.
 */
export async function syncProfileFromProvider(provider?: string): Promise<SyncedProfile> {
	const res = await runtime.fetchImpl()(`${runtime.apiUrl().replace(/\/+$/, '')}/profile/sync`, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Authorization: `Bearer ${getToken() ?? ''}`
		},
		body: JSON.stringify(provider ? { provider } : {})
	});
	if (!res.ok) {
		let message = 'Could not sync your profile.';
		try {
			const body = (await res.json()) as { message?: string };
			if (body.message) message = body.message;
		} catch {
			// non-JSON error body — keep the default message
		}
		throw new Error(message);
	}
	return (await res.json()) as SyncedProfile;
}
