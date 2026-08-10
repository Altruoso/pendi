// The Life tab edits ONE `OnboardingProfile` superform shared by every section
// on it, and the whole profile is saved as a unit. That makes a single invalid
// value a tab-wide event: nothing can be persisted until it is valid again. The
// jobs here are the halves of never losing an edit to that —
//
//   • `capNotice` keeps a list from crossing the schema's own ceiling, so the
//     "add" affordance says why instead of quietly committing an unsavable row.
//   • `draftNoteError` and `BreakDraft` are the two DRAFT surfaces on this tab —
//     a note being composed, a break being added or edited. Both judge a value
//     before it can join the shared form, which is what stops one bad row over
//     here from holding every other section's edits over there. Both read their
//     bounds off the schema that enforces them and say a refusal in the words
//     the tab's other forms use, so nobody meets zod's voice mid-sentence.
//   • `unsavedNotice` turns a validation failure into a sentence naming WHERE it
//     is, so a save that cannot happen never looks like a save that happened.
//   • `createProfileAutosave` owns the whole timeline the page used to keep in
//     local variables: the debounce, the three-way decision, the one save
//     allowed on the wire, and the pass that has to follow it when the form
//     moved while it was out there.
//
// All of it lives outside the components so it can be tested directly — and the
// autosave especially, because the edit it loses is lost across several ticks
// and no snapshot of any single one of them looks wrong.
import { z } from 'zod';
import { DayBreak, Essentials, Understanding, UnderstandingNote } from '@pendi/types';
// Relative, not `$lib/…`: this package's vitest resolves that alias for Svelte
// files only, so a plain module reaching for it here compiles and then fails at
// test time.
import { capped, tooLong } from './text-bounds.js';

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
 * A note with no words fails `UnderstandingNote.text.min(1)` and one that runs
 * past the ceiling fails its `.max()`. Because the profile persists as one row,
 * EITHER would stop the entire Life tab saving from a row three sections away.
 * So both are refused here, where the person is looking and while the words are
 * still in a field they can edit, instead of being committed and blocking a save
 * somewhere they would have to go hunting for.
 *
 * Both bounds are asked of the TRIMMED text, because that is what `commitNote`
 * actually pushes into the profile: judging the raw string would refuse a note
 * the profile would have taken, over whitespace nobody typed on purpose.
 *
 * The ceiling is read off the schema that enforces it rather than restated, and
 * said with the sentence the exam and committed-time forms already use for a
 * name that runs long — the same kind of field, on the same tab, in one voice.
 */
export function draftNoteError(text: string): string | null {
	const trimmed = text.trim();
	if (!trimmed) return 'A note needs a few words before it can be saved.';
	const max = UnderstandingNote.shape.text.maxLength;
	return max !== null && trimmed.length > max ? tooLong('note', max) : null;
}

/**
 * What a break is called, as the add/edit draft judges it.
 *
 * Out here rather than inline in `breaks-fields.svelte` for the reason the exam
 * and committed-time forms keep their bounded fields in modules: this package's
 * vitest mounts nothing, so a sentence written inside a `.svelte` file is a
 * sentence no test can hold to account.
 *
 * Three stages, and the order is the whole of it — `.trim()`, so the value
 * judged is the value committed; then this form's own words; then a `.pipe()`
 * into `DayBreak.label` itself, unchanged and unrestated. Piped rather than
 * layered because zod 4 checks do not abort: a friendly `.min(1)` laid on top of
 * the entity's own would put BOTH sentences under the field, ours beneath
 * "Too small: expected string to have >=1 characters".
 */
export const BreakLabelField = capped(
	z.string().trim().min(1, 'Give it a name — “Coffee”, “Lunch”, “Step outside”.'),
	DayBreak.shape.label,
	'name'
).pipe(DayBreak.shape.label);

/**
 * The add/edit break modal's own schema: `DayBreak` with its label field given
 * words, and nothing else about the entity restated.
 *
 * The modal validates a self-contained draft and writes back only once it holds
 * (see `breaks-fields.svelte`), which is what keeps a half-typed break from
 * stopping the whole tab saving. This is that draft's contract, kept beside the
 * field so the two cannot drift.
 */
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

/** How long a burst of edits coalesces before a save runs. */
export const AUTOSAVE_DEBOUNCE_MS = 800;

/** The quiet feedback the tab shows in place of a Save button. */
export type AutosaveStatus = 'idle' | 'saving' | 'saved';

/** Said when the form will not validate and nothing in it can be pointed at. */
const BLOCKED_FALLBACK = 'Not saved yet — something in your profile needs a look.';

export type ProfileAutosaveDeps<T> = {
	/** The live form: the value to persist, and the string every comparison uses. */
	read: () => { data: T; snapshot: string };
	/**
	 * Validate the live form. `paint: false` must NOT write anything back — a
	 * write-back would read as a fresh edit and re-arm the debounce forever;
	 * `paint: true` forces every error into the form's error store, which is what
	 * makes a field the person never touched say so.
	 */
	validate: (paint: boolean) => Promise<{ valid: boolean; errors: unknown }>;
	/** Persist the profile. Rejecting means nothing was persisted. */
	save: (data: T) => Promise<void>;
	/** What actually landed, once it has. */
	onSaved: (data: T) => void;
	onStatus: (status: AutosaveStatus) => void;
	/** The sticky "this tab is not saving, and here is where" line, or `null`. */
	onBlocked: (notice: string | null) => void;
	/** A save that rejected. The next edit tries again. */
	onError: (e: unknown) => void;
};

/**
 * The Life tab's autosave. Feed it every shape the form takes (`notify`) and
 * the shape it was seeded to (`seed`); it decides when to run, what the run
 * means, and how the page should read while it happens.
 *
 * The rule it exists to hold: **every shape the form reaches gets a pass.** Not
 * "gets a save" — an invalid shape gets a block, an unchanged one gets nothing —
 * but nothing may be dropped without a decision. The old page-local version had
 * a fourth outcome sitting above the three: a pass that arrived while a save was
 * on the wire returned at the door and was never rescheduled, so an edit made
 * during a slow save (trivially reachable on a phone) went to the floor with no
 * notice, no painted errors and no pending save. `finally` below is the whole
 * repair, and the reason this moved out of the component at all: the failure
 * spans several ticks, so only a test that can drive them catches it coming back.
 */
export function createProfileAutosave<T>(deps: ProfileAutosaveDeps<T>) {
	/** The last shape actually persisted; `null` until the profile is seeded. */
	let lastSaved: string | null = null;
	/** True only across the network call — never across validation. */
	let saving = false;
	/** Set by `dispose()`: the page is gone, so stop speaking to it. */
	let disposed = false;
	let timer: ReturnType<typeof setTimeout> | undefined;

	// Every callback into the component goes through these. Once the page is torn
	// down its `autoState` and `blockedNotice` are variables nobody renders, an
	// error store nobody reads, and a toast that would land on whatever page the
	// person opened instead. So after `dispose` nothing is painted or announced on
	// their behalf. The SAVE is deliberately not gated the same way — see `dispose`.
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
		// A save is already out. Standing down here is only safe because the
		// `finally` below re-arms when the form moved while it was out; without
		// that this line IS the data loss, because the debounce that scheduled
		// this pass has already fired and nothing else is coming.
		if (saving) return;
		const { data, snapshot } = deps.read();
		const r = await deps.validate(false);
		const step = autosaveStep({ snapshot, lastSaved, valid: r.valid });
		if (step === 'skip') {
			blocked(null);
			return;
		}
		if (step === 'block') {
			// Now paint them, so the offending field speaks where it happened —
			// unless there is no longer a field to speak on.
			if (!disposed) await deps.validate(true);
			// Drop any pending "Saved" so the two never show together.
			status('idle');
			// The `??` is the floor, not a formality: "invalid with nothing to point
			// at" must still say the tab is unsaved rather than fall silent again.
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
			// return above, so this is the only thing that will ever pick it up.
			//
			// It compares against the snapshot THIS pass attempted, never against
			// `lastSaved`. On a rejected save `lastSaved` is still the older shape,
			// so re-arming off that would re-send a failing request forever with
			// nobody touching the keyboard. Against `attempted`, a re-arm requires
			// an edit that landed during the window — so the chain is exactly as
			// long as the person keeps typing, and stops when they stop.
			if (deps.read().snapshot !== snapshot) arm();
		}
	}

	return {
		/**
		 * The form now holds this shape. Restarts the debounce, which is what
		 * coalesces a burst of typing into one save; an unchanged or pre-seed shape
		 * schedules nothing.
		 */
		notify(snapshot: string): void {
			clearTimeout(timer);
			timer = undefined;
			// Before the seed there is nothing to compare to, and the seed is not an edit.
			if (lastSaved === null) return;
			if (snapshot === lastSaved) {
				// Back at the last-saved shape — they undid the edit that would not
				// validate. Cleared HERE because no pass runs on this branch, and a
				// notice that outlives the problem is its own kind of lie.
				blocked(null);
				return;
			}
			arm();
		},
		/**
		 * Take this shape as the baseline — the profile as loaded, or as reseeded
		 * from the server. Any pass pending for the shape it replaces is dropped
		 * with it.
		 */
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
		 * The page is gone. Cancels a pass that has not started yet, and stops every
		 * callback into the component: nothing paints into a form nobody is looking
		 * at, and no "Couldn't save just now" lands on the page they moved to.
		 *
		 * It does NOT cancel a save already on the wire, or the ONE follow-up that
		 * save owes to an edit typed while it was out — that write can therefore
		 * land a second or so after they leave, and this is a choice rather than an
		 * oversight. The alternative reads tidier and costs more: those words are
		 * the person's whether or not they navigated away in the moment it took to
		 * store them, and dropping them at unmount would be the same silent loss
		 * this whole thing exists to remove, through a door nobody would think to
		 * check. The chain still cannot run on: with the page gone nothing edits the
		 * form again, so the follow-up finds nothing changed and arms nothing.
		 */
		dispose(): void {
			disposed = true;
			clearTimeout(timer);
			timer = undefined;
		}
	};
}
