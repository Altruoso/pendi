// The Life tab edits ONE `OnboardingProfile` superform shared by every section on
// it, and the whole profile is saved as a unit — so a single invalid value stops
// the entire tab persisting until it is valid again. These are the draft guards
// and the autosave that keep an edit from being lost to that. They live outside
// the components so they can be tested at all: the autosave's failure spans
// several ticks, and no snapshot of any single one of them looks wrong.
import { z } from 'zod';
import { DayBreak, Essentials, Understanding, UnderstandingNote } from '@pendi/types';
// Relative, not `$lib/…`: this package's vitest resolves that alias for Svelte
// files only, so a plain module reaching for it compiles and then fails at test
// time.
import { capped, tooLong } from './form-copy.js';

/** The shape of the Zod pieces we introspect, without importing Zod's internals. */
type SchemaLike = {
	def?: { type?: string };
	removeDefault?: () => unknown;
	unwrap?: () => unknown;
	toJSONSchema?: () => { maxItems?: unknown };
};

/**
 * The largest a list schema will accept, read from the schema ITSELF via its
 * JSON-Schema projection. `undefined` means no ceiling was found, and callers
 * must treat that as "do not block" — a guard that guesses a limit is worse than
 * no guard at all.
 */
export function listCap(schema: unknown): number | undefined {
	let cur = schema as SchemaLike | undefined;
	// `.default()` / `.optional()` wrap the array; unwrap down to it. Bounded so a
	// future wrapper without an unwrapper can never spin here.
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

/** The line an "add" control shows once the list is full, and the signal that it
 *  should stop adding. `null` means there is still room. */
export function capNotice(count: number, cap: number | undefined, noun: string): string | null {
	if (cap === undefined || count < cap) return null;
	return `Up to ${cap} ${noun} here — remove one to add another.`;
}

/**
 * What a debounced autosave pass should do. An invalid form is never "nothing to
 * save": collapsing `block` into `skip` reads identically from inside the function
 * and is invisible on screen, and it is how one blank field discards every other
 * section's edits.
 */
export function autosaveStep(opts: {
	snapshot: string;
	/** The last shape actually persisted; `null` before the first seed. */
	lastSaved: string | null;
	valid: boolean;
}): 'skip' | 'block' | 'save' {
	if (opts.snapshot === opts.lastSaved) return 'skip';
	return opts.valid ? 'save' : 'block';
}

/**
 * Why a would-be note can't join the profile yet, or `null` when it can. Both
 * bounds are asked of the TRIMMED text, because that is what `commitNote` pushes
 * into the profile: judging the raw string refuses a note the profile would have
 * taken, over whitespace nobody typed on purpose.
 */
export function draftNoteError(text: string): string | null {
	const trimmed = text.trim();
	if (!trimmed) return 'A note needs a few words before it can be saved.';
	const max = UnderstandingNote.shape.text.maxLength;
	return max !== null && trimmed.length > max ? tooLong('note', max) : null;
}

/**
 * What a break is called, as the add/edit draft judges it. `.trim()` first, so the
 * value judged is the value committed; then this form's own words; then a `.pipe()`
 * into `DayBreak.label`. **Piped rather than layered**, because zod 4 checks do not
 * abort: a friendly `.min(1)` laid on top of the entity's own puts BOTH sentences
 * under the field, ours beneath "Too small: expected string to have >=1 characters".
 */
export const BreakLabelField = capped(
	z.string().trim().min(1, 'Give it a name — “Coffee”, “Lunch”, “Step outside”.'),
	DayBreak.shape.label,
	'name'
).pipe(DayBreak.shape.label);

/** The add/edit break modal's own schema. The modal validates this self-contained
 *  draft and writes back only once it holds (`breaks-fields.svelte`), which is
 *  what keeps a half-typed break from stopping the whole tab saving. */
export const BreakDraft = DayBreak.extend({ label: BreakLabelField });

/**
 * Every path in a superforms `ValidationErrors` tree that actually carries an
 * error, in schema order, dotted (`understanding.notes.0.text`). Array levels
 * appear as their index, and an object/array-level error keeps its `_errors`
 * leaf, so the first segment is always the profile field it belongs to.
 */
export function errorPaths(errors: unknown, prefix = ''): string[] {
	if (errors == null || typeof errors !== 'object') return [];
	if (Array.isArray(errors)) {
		// A leaf: superforms stores a field's messages as string[].
		if (errors.every((v) => typeof v === 'string')) return errors.length ? [prefix] : [];
		return errors.flatMap((v, i) => errorPaths(v, prefix ? `${prefix}.${i}` : String(i)));
	}
	return Object.entries(errors).flatMap(([k, v]) => errorPaths(v, prefix ? `${prefix}.${k}` : k));
}

/**
 * Which Life › You section owns a profile field. Keyed by the top-level field so a
 * nested failure (`essentials.breaks.3.label`) still resolves to a section the user
 * can open. A field absent from this map is edited elsewhere — identity lives in
 * Settings › Profile — and gets the off-tab wording below.
 */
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

/**
 * The one-line status the Life tab shows when the shared profile form will not
 * validate; `null` when there is nothing wrong. Prefers a section on this tab over
 * one that is not, because that is the error the user can actually reach from here.
 */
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
	/** The live form: the value to persist, and the string every comparison uses. */
	read: () => { data: T; snapshot: string };
	/**
	 * Validate the live form. `paint: false` must NOT write anything back — a
	 * write-back reads as a fresh edit and re-arms the debounce forever; `paint:
	 * true` forces every error into the form's error store, which is what makes a
	 * field the person never touched say so.
	 */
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
 * The Life tab's autosave. Feed it every shape the form takes (`notify`) and the
 * shape it was seeded to (`seed`).
 *
 * The rule it exists to hold: **every shape the form reaches gets a pass.** Not
 * "gets a save" — an invalid shape gets a block, an unchanged one gets nothing —
 * but nothing may be dropped without a decision.
 */
export function createProfileAutosave<T>(deps: ProfileAutosaveDeps<T>) {
	/** The last shape actually persisted; `null` until the profile is seeded. */
	let lastSaved: string | null = null;
	/** True only across the network call — never across validation. */
	let saving = false;
	let disposed = false;
	let timer: ReturnType<typeof setTimeout> | undefined;

	// After `dispose` nothing is painted or announced on the page's behalf: its
	// state is variables nobody renders and a toast that would land on whatever
	// page the person opened instead. The SAVE is deliberately not gated the same
	// way — see `dispose`.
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
		// A save is already out. Standing down here is only safe because the `finally`
		// below re-arms when the form moved while it was out; without that, this line
		// IS the data loss — the debounce that scheduled this pass has already fired
		// and nothing else is coming.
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
			// Anything edited while that was out fired its debounce into the early
			// return above, so this is the only thing that will ever pick it up. It
			// compares against the snapshot THIS pass attempted, never `lastSaved`: on a
			// rejected save `lastSaved` is still the older shape, so re-arming off that
			// re-sends a failing request forever with nobody touching the keyboard.
			if (deps.read().snapshot !== snapshot) arm();
		}
	}

	return {
		/** The form now holds this shape. Restarts the debounce; an unchanged or
		 *  pre-seed shape schedules nothing. */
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
		/** Take this shape as the baseline. Any pass pending for the shape it
		 *  replaces is dropped with it. */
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
		 * The page is gone. Cancels a pass that has not started yet and stops every
		 * callback into the component.
		 *
		 * It deliberately does NOT cancel a save already on the wire, or the ONE
		 * follow-up that save owes to an edit typed while it was out, so that write
		 * can land a second or so after they leave: those words are the person's
		 * whether or not they navigated away in the moment it took to store them. The
		 * chain still cannot run on — with the page gone nothing edits the form again,
		 * so the follow-up finds nothing changed and arms nothing.
		 */
		dispose(): void {
			disposed = true;
			clearTimeout(timer);
			timer = undefined;
		}
	};
}
