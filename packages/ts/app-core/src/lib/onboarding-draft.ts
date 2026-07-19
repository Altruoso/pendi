// Carries the in-progress onboarding form across full-page departures: the Dodo
// checkout redirect, an OAuth signup hand-off, the email-verification round
// trip, or a plain reload. Onboarding is build-first (the account step sits at
// the END of the web flow), so by the time anything navigates away the user has
// real work in the form — we stash the data plus WHERE they were in localStorage
// and restore both when /onboarding re-mounts. Mirrors the consent.ts pattern
// (private mode / no storage is non-fatal: the user just re-enters step 1).
//
// The draft is read with PEEK (not consumed), so a browser Back to the
// /onboarding/return page and forward again still restores — it's cleared only
// when onboarding finishes (and on logout, so it never leaks across accounts).

const KEY = 'pendi_onboarding_draft';

// An abandoned draft carries PII (name, date of birth, location) and has no
// owner: whoever next opens onboarding on this browser would inherit it. A
// same-person return within a couple of weeks is the feature; a months-old
// stash quietly becoming someone else's prefill is not — expire it.
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

export interface OnboardingDraftMeta {
	/** The 1-based wizard act to resume at. */
	act?: number;
	/** The 1-based act-1 micro-step to resume at (the wizard clamps it). */
	sub?: number;
	/** The trial has been decided (started, redeemed, or skipped) — the
	 *  post-setup slot won't ask again after a checkout hop or reload. */
	trialDone?: boolean;
	/** The account hop began at the CHAT-FILL banner mid-acts (not the end-of-
	 *  flow save): the return resumes the act the user left — through the trial
	 *  if undecided — and opens the chat, never the finishing save. */
	chatIntent?: boolean;
	/** Every act was completed and the account/save step was reached — resume at
	 *  the finish, not back inside the acts. */
	readyToSave?: boolean;
}

export interface OnboardingDraft extends OnboardingDraftMeta {
	/** The stashed form data. */
	data: Record<string, unknown>;
}

/** Stash the in-progress form (and where the user was) before navigating away. */
export function saveOnboardingDraft(data: unknown, meta: OnboardingDraftMeta = {}): void {
	try {
		localStorage.setItem(KEY, JSON.stringify({ __v: 2, savedAt: Date.now(), data, ...meta }));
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
 *  Returns null when absent or malformed. Clear it explicitly on finish.
 *  A v1 draft (a bare form object, written only before the trial's checkout
 *  redirect) normalizes to its old semantics: trial decided, resume at act 2. */
export function peekOnboardingDraft(): OnboardingDraft | null {
	try {
		const raw = localStorage.getItem(KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as unknown;
		if (!parsed || typeof parsed !== 'object') return null;
		const obj = parsed as Record<string, unknown>;
		if (obj.__v === 2) {
			// Expired abandonment → gone (fresh drafts carry savedAt; one written
			// before the stamp existed just reads as fresh, which is harmless).
			if (typeof obj.savedAt === 'number' && Date.now() - obj.savedAt > MAX_AGE_MS) {
				clearOnboardingDraft();
				return null;
			}
			const data = obj.data;
			if (!data || typeof data !== 'object') return null;
			return {
				data: data as Record<string, unknown>,
				act: typeof obj.act === 'number' ? obj.act : undefined,
				sub: typeof obj.sub === 'number' ? obj.sub : undefined,
				trialDone: typeof obj.trialDone === 'boolean' ? obj.trialDone : undefined,
				readyToSave: typeof obj.readyToSave === 'boolean' ? obj.readyToSave : undefined,
				chatIntent: typeof obj.chatIntent === 'boolean' ? obj.chatIntent : undefined
			};
		}
		// v1: the raw form object itself; presence meant "trial decided, resume at 2".
		return { data: obj, act: 2, trialDone: true };
	} catch {
		return null;
	}
}

/** Drop the draft (onboarding finished, or the account switched). */
export function clearOnboardingDraft(): void {
	try {
		localStorage.removeItem(KEY);
	} catch {
		/* ignore */
	}
}
