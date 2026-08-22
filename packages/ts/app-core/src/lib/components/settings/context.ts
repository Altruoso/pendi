// Every sub-page edits one slice, and the save persists the WHOLE profile.
import { getContext, setContext } from 'svelte';
import type { OnboardingProfile } from '@pendi/types';

const KEY = Symbol('settings');

export interface SettingsCtx {
	/** The currently loaded profile (guaranteed non-null inside sub-pages). */
	profile: OnboardingProfile;
	/** Persist the whole profile. Re-derives the schedule server-side. */
	save: (p: OnboardingProfile) => Promise<void>;
}

export const setSettingsCtx = (ctx: SettingsCtx) => setContext(KEY, ctx);
export const getSettingsCtx = () => getContext<SettingsCtx>(KEY);
