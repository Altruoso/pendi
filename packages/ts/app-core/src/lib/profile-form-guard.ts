// The Life tab edits ONE `OnboardingProfile` superform and saves it as a unit, so a
// single invalid value stops the whole tab persisting. These are the draft guards
// and the autosave that keep an edit from being lost to that.
import { z } from 'zod';
import { DayBreak, Essentials, Understanding, UnderstandingNote } from '@pendi/types';
// Relative, not `$lib/…`: this package's vitest resolves that alias for Svelte files
// only, so a plain module reaching for it compiles and then fails at test time.
import { capped, tooLong } from './form-copy.js';

type SchemaLike = {
	def?: { type?: string };
	removeDefault?: () => unknown;
	unwrap?: () => unknown;
	toJSONSchema?: () => { maxItems?: unknown };
};

/** The largest a list schema will accept, read off the schema itself. `undefined`
 *  means no ceiling was FOUND, and callers must treat that as "do not block" — a
 *  guard that guesses a limit is worse than no guard. */
export function listCap(schema: unknown): number | undefined {
	let cur = schema as SchemaLike | undefined;
	// Bounded, so a future wrapper with no unwrapper cannot spin here.
	for (let i = 0; i < 8 && cur && typeof cur === 'object'; i++) {
		const kind = cur.def?.type;
		if ((kind === 'default' || kind === 'prefault') && typeof cur.removeDefault === 'function') {
			cur = cur.removeDefault() as SchemaLike;
			continue;
		}
		if ((kind === 'optional' || kind === 'nullable') && typeof cur.unwrap === 'function') {
			cur = cur.unwrap() as SchemaLike;
			continue;
		}
		break;
	}
	try {
		const max = cur?.toJSONSchema?.().maxItems;
		return typeof max === 'number' ? max : undefined;
	} catch {
		return undefined;
	}
}

export const NOTE_CAP = listCap(Understanding.shape.notes);
export const BREAK_CAP = listCap(Essentials.shape.breaks);

/** What an "add" control shows once the list is full; `null` means there is room. */
export function capNotice(count: number, cap: number | undefined, noun: string): string | null {
	if (cap === undefined || count < cap) return null;
	return `Up to ${cap} ${noun} here — remove one to add another.`;
}

/** An invalid form is never "nothing to save". Collapsing `block` into `skip` is
 *  invisible from inside the function and on screen, and it is how one blank field
 *  discards every other section's edits. */
export function autosaveStep(opts: {
	snapshot: string;
	/** The last shape actually persisted; `null` before the first seed. */
	lastSaved: string | null;
	valid: boolean;
}): 'skip' | 'block' | 'save' {
	if (opts.snapshot === opts.lastSaved) return 'skip';
	return opts.valid ? 'save' : 'block';
}

/** Why a would-be note can't join the profile yet, or `null` when it can. Judged on
 *  the TRIMMED text, because that is what `commitNote` pushes: the raw string
 *  refuses a note the profile would have taken. */
export function draftNoteError(text: string): string | null {
	const trimmed = text.trim();
	if (!trimmed) return 'A note needs a few words before it can be saved.';
	const max = UnderstandingNote.shape.text.maxLength;
	return max !== null && trimmed.length > max ? tooLong('note', max) : null;
}

/** `.trim()` first, so the value judged is the value committed, then `.pipe()` into
 *  `DayBreak.label`. **Piped rather than layered**: zod 4 checks do not abort, so a
 *  friendly `.min(1)` over the entity's own puts BOTH sentences under the field. */
export const BreakLabelField = capped(
	z.string().trim().min(1, 'Give it a name — “Coffee”, “Lunch”, “Step outside”.'),
	DayBreak.shape.label,
	'name'
).pipe(DayBreak.shape.label);

/** The modal validates this self-contained draft and writes back only once it holds
 *  (`breaks-fields.svelte`), so a half-typed break never stops the tab saving. */
export const BreakDraft = DayBreak.extend({ label: BreakLabelField });

/** Every path in a superforms `ValidationErrors` tree that carries an error, in
 *  schema order, dotted (`understanding.notes.0.text`). An array level appears as
 *  its index, so the first segment is always the profile field. */
export function errorPaths(errors: unknown, prefix = ''): string[] {
	if (errors == null || typeof errors !== 'object') return [];
	if (Array.isArray(errors)) {
		// A leaf: superforms stores a field's messages as string[].
		if (errors.every((v) => typeof v === 'string')) return errors.length ? [prefix] : [];
		return errors.flatMap((v, i) => errorPaths(v, prefix ? `${prefix}.${i}` : String(i)));
	}
	return Object.entries(errors).flatMap(([k, v]) => errorPaths(v, prefix ? `${prefix}.${k}` : k));
}

/** Which Life › You section owns a profile field, keyed by the TOP-LEVEL one so a
 *  nested failure still resolves to a section the user can open. A field absent here
 *  is edited elsewhere and gets the off-tab wording below. */
const LIFE_SECTION: Record<string, string> = {
	commitments: 'Commitments',
	amenities: 'Amenities',
	goals: 'Recurring practices',
	wake: 'About you',
	sleep: 'About you',
	personality: 'About you',
	bio: 'About you',
	quotas: 'About you',
	focusStyle: 'How you focus',
	essentials: 'Breaks',
	understanding: "Pendi's read on you"
};

/** What the Life tab says when the shared form will not validate; `null` when
 *  nothing is wrong. Prefers a section on THIS tab, because that is the error the
 *  user can reach from here. */
export function unsavedNotice(errors: unknown): string | null {
	const paths = errorPaths(errors);
	if (!paths.length) return null;
	const section = paths.map((p) => LIFE_SECTION[p.split('.')[0]]).find((s) => s !== undefined);
	return section
		? `Not saved yet — ${section} has an unfinished edit.`
		: 'Not saved yet — your profile details need a look in Settings.';
}

export const AUTOSAVE_DEBOUNCE_MS = 800;

export type AutosaveStatus = 'idle' | 'saving' | 'saved';

const BLOCKED_FALLBACK = 'Not saved yet — something in your profile needs a look.';

export type ProfileAutosaveDeps<T> = {
	/** The value to persist, and the string every comparison is made against. */
	read: () => { data: T; snapshot: string };
	/** `paint: false` must NOT write anything back — a write-back reads as a fresh
	 *  edit and re-arms the debounce forever. `paint: true` forces every error into
	 *  the form's error store. */
	validate: (paint: boolean) => Promise<{ valid: boolean; errors: unknown }>;
	/** Persist the profile. Rejecting means nothing was persisted. */
	save: (data: T) => Promise<void>;
	onSaved: (data: T) => void;
	onStatus: (status: AutosaveStatus) => void;
	/** The sticky unsaved-and-where line, or `null` to clear it. */
	onBlocked: (notice: string | null) => void;
	/** A save that rejected. The next edit tries again; nothing else retries. */
	onError: (e: unknown) => void;
};

/**
 * The Life tab's autosave. The rule it exists to hold: **every shape the form
 * reaches gets a pass** — not a save, since an invalid shape gets a block and an
 * unchanged one nothing, but nothing is dropped without a decision.
 */
export function createProfileAutosave<T>(deps: ProfileAutosaveDeps<T>) {
	/** The last shape actually persisted; `null` until the profile is seeded. */
	let lastSaved: string | null = null;
	/** True only across the network call — never across validation. */
	let saving = false;
	let disposed = false;
	let timer: ReturnType<typeof setTimeout> | undefined;

	// After `dispose` nothing is painted or announced on the page's behalf. The SAVE
	// is deliberately not gated the same way — see `dispose`.
	const status = (s: AutosaveStatus) => {
		if (!disposed) deps.onStatus(s);
	};
	const blocked = (notice: string | null) => {
		if (!disposed) deps.onBlocked(notice);
	};
	const landed = (data: T) => {
		if (!disposed) deps.onSaved(data);
	};
	const failed = (e: unknown) => {
		if (!disposed) deps.onError(e);
	};

	function arm() {
		clearTimeout(timer);
		timer = setTimeout(() => void pass(), AUTOSAVE_DEBOUNCE_MS);
	}

	async function pass(): Promise<void> {
		// Standing down here is only safe because the `finally` below re-arms when the
		// form moved while the save was out. Without that this line IS the data loss:
		// the debounce that scheduled this pass has fired and nothing else is coming.
		if (saving) return;
		const { data, snapshot } = deps.read();
		const r = await deps.validate(false);
		const step = autosaveStep({ snapshot, lastSaved, valid: r.valid });
		if (step === 'skip') {
			blocked(null);
			return;
		}
		if (step === 'block') {
			if (!disposed) await deps.validate(true);
			// Drop any pending "Saved" so the two never show together.
			status('idle');
			// The `??` is a floor, not a formality: invalid with nothing to point at
			// must still say the tab is unsaved rather than fall silent.
			blocked(unsavedNotice(r.errors) ?? BLOCKED_FALLBACK);
			return;
		}
		blocked(null);
		saving = true;
		status('saving');
		try {
			await deps.save(data);
			lastSaved = snapshot;
			landed(data);
			status('saved');
		} catch (e) {
			status('idle');
			failed(e);
		} finally {
			saving = false;
			// The only thing that will ever pick up an edit made while the save was out.
			// Compared against the snapshot THIS pass attempted, never `lastSaved`: on a
			// rejected save that is still the older shape, so re-arming off it re-sends a
			// failing request forever with nobody touching the keyboard.
			if (deps.read().snapshot !== snapshot) arm();
		}
	}

	return {
		/** Restarts the debounce; an unchanged or pre-seed shape schedules nothing. */
		notify(snapshot: string): void {
			clearTimeout(timer);
			timer = undefined;
			// Before the seed there is nothing to compare to, and the seed is not an edit.
			if (lastSaved === null) return;
			if (snapshot === lastSaved) {
				// Back at the last-saved shape — they undid the edit that would not
				// validate. Cleared HERE because no pass runs on this branch.
				blocked(null);
				return;
			}
			arm();
		},
		/** Take this shape as the baseline, dropping any pass pending for the old one. */
		seed(snapshot: string): void {
			clearTimeout(timer);
			timer = undefined;
			lastSaved = snapshot;
		},
		/** The last shape actually persisted; `null` before the first seed. */
		get lastSaved(): string | null {
			return lastSaved;
		},
		/** True only while a save is on the wire — a reseed must not land mid-save. */
		get saving(): boolean {
			return saving;
		},
		/**
		 * Cancels a pass that has not started, and stops every callback into the
		 * component. It deliberately does NOT cancel a save already on the wire, or the
		 * ONE follow-up that save owes to an edit typed while it was out: those words
		 * are the person's whether or not they navigated away in the moment it took to
		 * store them.
		 */
		dispose(): void {
			disposed = true;
			clearTimeout(timer);
			timer = undefined;
		}
	};
}
