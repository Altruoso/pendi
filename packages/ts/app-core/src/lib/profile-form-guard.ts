// The Life tab edits ONE `OnboardingProfile` superform shared by every section
// on it, and the whole profile is saved as a unit. That makes a single invalid
// value a tab-wide event: nothing can be persisted until it is valid again. The
// two jobs here are the two halves of never losing an edit to that —
//
//   • `capNotice` keeps a list from crossing the schema's own ceiling, so the
//     "add" affordance says why instead of quietly committing an unsavable row.
//   • `unsavedNotice` turns a validation failure into a sentence naming WHERE it
//     is, so a save that cannot happen never looks like a save that happened.
//
// Both are pure and live outside the components so they can be tested directly.
import { Essentials, Understanding } from '@pendi/types';

/** The shape of the Zod pieces we introspect, without importing Zod's internals. */
type SchemaLike = {
	def?: { type?: string };
	removeDefault?: () => unknown;
	unwrap?: () => unknown;
	toJSONSchema?: () => { maxItems?: unknown };
};

/**
 * The largest a list schema will accept, read from the schema ITSELF (via its
 * JSON-Schema projection) rather than copied into the UI as a number. A cap that
 * is typed twice is a cap that drifts, and the drifted copy is always the one
 * the user is standing on.
 *
 * `undefined` means "no ceiling found", and callers must treat that as "do not
 * block": a guard that guesses a limit is worse than no guard at all.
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

/** `Understanding.notes` is capped; the 41st note would fail the whole profile. */
export const NOTE_CAP = listCap(Understanding.shape.notes);
/** `Essentials.breaks` is capped; the 13th break would fail the whole profile. */
export const BREAK_CAP = listCap(Essentials.shape.breaks);

/**
 * The line an "add" control shows once the list is full — and the signal that it
 * should stop adding. `null` means there is still room.
 *
 * A disabled button with no reason is a dead control; the caller renders this
 * text beside it so the ceiling is a fact on screen, not a mystery.
 */
export function capNotice(count: number, cap: number | undefined, noun: string): string | null {
	if (cap === undefined || count < cap) return null;
	return `Up to ${cap} ${noun} here — remove one to add another.`;
}

/**
 * What a debounced autosave pass should do. Three outcomes and no fourth: it
 * saves, it says it cannot, or there was nothing to save — an invalid form is
 * never "nothing to save".
 *
 * That distinction is the whole point. Treating `block` as `skip` reads
 * identically from inside the function and is invisible on screen, and it is how
 * one blank field ends up discarding an afternoon of edits from every other
 * section of the tab.
 */
export function autosaveStep(opts: {
	/** The form as it stands. */
	snapshot: string;
	/** The last shape actually persisted; `null` before the first seed. */
	lastSaved: string | null;
	valid: boolean;
}): 'skip' | 'block' | 'save' {
	if (opts.snapshot === opts.lastSaved) return 'skip';
	return opts.valid ? 'save' : 'block';
}

/**
 * Why a would-be note can't join the profile yet, or `null` when it can.
 *
 * A note with no words fails `UnderstandingNote.text.min(1)`, and because the
 * profile persists as one row that one blank row stops the entire Life tab
 * saving. So the draft is refused here, where the person is looking, instead of
 * being committed and blocking a save three sections away.
 */
export function draftNoteError(text: string): string | null {
	return text.trim() ? null : 'A note needs a few words before it can be saved.';
}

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
		// Otherwise it is an array of nested error objects (sparse — flatMap skips holes).
		return errors.flatMap((v, i) => errorPaths(v, prefix ? `${prefix}.${i}` : String(i)));
	}
	return Object.entries(errors).flatMap(([k, v]) => errorPaths(v, prefix ? `${prefix}.${k}` : k));
}

/**
 * Which Life › You section owns a profile field. Keyed by the top-level field so
 * a nested failure (`essentials.breaks.3.label`) still resolves to the section
 * the user can open. Fields absent from this map are edited elsewhere (identity
 * lives in Settings › Profile), and get the off-tab wording below.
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
 * validate, so an autosave that cannot run says so and says where. `null` when
 * there is nothing wrong.
 *
 * Prefers a section on this tab over one that is not, because that is the error
 * the user can actually reach from here — naming Settings while a note sits
 * empty two sections down would be true and useless.
 */
export function unsavedNotice(errors: unknown): string | null {
	const paths = errorPaths(errors);
	if (!paths.length) return null;
	const section = paths.map((p) => LIFE_SECTION[p.split('.')[0]]).find((s) => s !== undefined);
	return section
		? `Not saved yet — ${section} has an unfinished edit.`
		: 'Not saved yet — your profile details need a look in Settings.';
}
