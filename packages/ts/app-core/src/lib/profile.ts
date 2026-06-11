import type { OnboardingProfile } from '@pendi/types';
import { api } from './api.js';

/** Load the user's server-stored profile (web is online-only). */
export async function loadProfile(): Promise<OnboardingProfile | null> {
	return api.getProfile();
}

/** Upsert the profile server-side. */
export async function saveProfile(profile: OnboardingProfile): Promise<void> {
	await api.saveProfile(profile);
}
