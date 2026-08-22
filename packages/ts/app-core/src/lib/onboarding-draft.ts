// Carries the in-progress onboarding form across a full-page departure. Onboarding
// is build-first, so by the time anything navigates away the person has real work
// in the form; the data and WHERE they were are stashed together. Read with PEEK
// rather than consumed, so a browser Back and forward again still restores, and
// cleared on logout so it never leaks across accounts.

const KEY = 'pendi_onboarding_draft';

// An abandoned draft carries PII and has no owner, so whoever opens onboarding on
// this browser next would inherit it. A same-person return within a fortnight is
// the feature; a months-old stash becoming somebody else's prefill is not.
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

export interface OnboardingDraftMeta {
	/** 1-based. */
	act?: number;
	/** 1-based, within act 1; the wizard clamps it. */
	sub?: number;
	/** Started, redeemed or skipped — the post-setup slot must not ask again after a
	 *  checkout hop. */
	trialDone?: boolean;
	/** The account hop began at the CHAT-FILL banner mid-acts, not at the end-of-flow
	 *  save: the return resumes the act the user left and opens the chat, never the
	 *  finishing save. */
	chatIntent?: boolean;
	/** Resume at the finish, not back inside the acts. */
	readyToSave?: boolean;
}

export interface OnboardingDraft extends OnboardingDraftMeta {
	data: Record<string, unknown>;
}

export function saveOnboardingDraft(data: unknown, meta: OnboardingDraftMeta = {}): void {
	try {
		localStorage.setItem(KEY, JSON.stringify({ __v: 2, savedAt: Date.now(), data, ...meta }));
	} catch {
		/* private mode / no storage — the user just re-enters step 1 */
	}
}

export function hasOnboardingDraft(): boolean {
	try {
		return !!localStorage.getItem(KEY);
	} catch {
		return false;
	}
}

/** Read WITHOUT clearing, so a browser Back can restore again; null when absent or
 *  malformed. A v1 draft — a bare form object — normalizes to its old semantics:
 *  trial decided, resume at act 2. */
export function peekOnboardingDraft(): OnboardingDraft | null {
	try {
		const raw = localStorage.getItem(KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as unknown;
		if (!parsed || typeof parsed !== 'object') return null;
		const obj = parsed as Record<string, unknown>;
		if (obj.__v === 2) {
			// A draft written before `savedAt` existed reads as fresh, which is
			// harmless.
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

export function clearOnboardingDraft(): void {
	try {
		localStorage.removeItem(KEY);
	} catch {
		/* ignore */
	}
}
