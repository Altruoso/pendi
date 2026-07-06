// Carries the in-progress onboarding form across the Dodo checkout redirect.
// The trial screen now sits mid-wizard (step 3), so starting a trial navigates
// the whole tab out to Dodo hosted checkout and back — wiping the in-memory
// superForm. We stash the form data (act-1 identity + wake/sleep) in localStorage
// and restore it when /onboarding re-mounts, so the return resumes at act 2 with
// everything the user entered. Mirrors the consent.ts pattern (private mode / no
// storage is non-fatal: the user just re-enters step 1).
//
// The presence of a draft IS the "resume past the trial" signal. It is read with
// PEEK (not consumed), so a browser Back to the /onboarding/return page and
// forward again still restores — it's cleared only when onboarding finishes (or
// the user skips the trial in place). Its mere presence, not any field, drives
// the resume, so there's no stale resume-point to keep in sync.

const KEY = 'pendi_onboarding_draft';

/** Stash the in-progress form before navigating to checkout. */
export function saveOnboardingDraft(data: unknown): void {
	try {
		localStorage.setItem(KEY, JSON.stringify(data));
	} catch {
		/* private mode / no storage — the user just re-enters step 1 */
	}
}

/** Whether a resume draft is waiting. */
export function hasOnboardingDraft(): boolean {
	try {
		return !!localStorage.getItem(KEY);
	} catch {
		return false;
	}
}

/** Read the draft WITHOUT clearing it (so a browser Back can restore again).
 *  Returns null when absent or malformed. Clear it explicitly on finish/skip. */
export function peekOnboardingDraft(): Record<string, unknown> | null {
	try {
		const raw = localStorage.getItem(KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as unknown;
		return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}

/** Drop the draft (onboarding finished, or the user skipped the trial in place). */
export function clearOnboardingDraft(): void {
	try {
		localStorage.removeItem(KEY);
	} catch {
		/* ignore */
	}
}
