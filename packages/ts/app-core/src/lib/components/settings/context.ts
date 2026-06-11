// Shared context for the settings hub: the loaded profile and a save that
// persists a full OnboardingProfile (each sub-page edits one slice of it).
import { getContext, setContext } from 'svelte';
import type { OnboardingProfile } from '@pendi/types';

const KEY = Symbol('settings');

export interface SettingsCtx {
	/** The currently loaded profile (guaranteed non-null inside sub-pages). */
	profile: OnboardingProfile;
	/** Persist the whole profile; re-derives the schedule server-side. */
	save: (p: OnboardingProfile) => Promise<void>;
}

export const setSettingsCtx = (ctx: SettingsCtx) => setContext(KEY, ctx);
export const getSettingsCtx = () => getContext<SettingsCtx>(KEY);
