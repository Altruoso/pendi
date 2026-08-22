// The tracker editor's form contract, kept OUT of the component so the goal's
// four distinct states — absent, `0`, a number, and REMOVED — can be tested
// without mounting a modal.
//
// The editor writes through two ports ({@link CreateTrackerRequest} and
// {@link UpdateTrackerRequest}) but it is ONE form, so its schema is composed
// field-by-field out of those two DTOs rather than restated: a limit BORROWED
// from a DTO's own field schema cannot drift from the one the server enforces.
import { z } from 'zod';
import { defaults } from 'sveltekit-superforms';
import { zod4 } from 'sveltekit-superforms/adapters';
import {
	CreateTrackerRequest,
	UpdateTrackerRequest,
	type Tracker,
	type TrackerAggregate,
	type TrackerSignalSpec,
	type TrackerSource
} from '@pendi/types';

/** A new tracker's starting icon/colour — the editor's own defaults, not the
 *  schema's (the DTO is happy with neither). */
export const NEW_TRACKER_EMOJI = '📊';
export const NEW_TRACKER_COLOR = 'clementine';

/** Said by the schema for a name of only spaces, and by {@link trackerFormError}
 *  for one with nothing in it — the same mistake, so the same sentence. */
const BLANK_NAME = 'Give it a name — whatever you would recognise it by.';

/**
 * What the tracker editor holds while it is being filled in.
 *
 * `target` takes the UPDATE side's shape, because it is the one field whose
 * "the person emptied it" state has to survive the trip: absent leaves the
 * stored goal alone, `null` REMOVES it, a number replaces it. `.optional()`
 * alone cannot tell an untouched goal from a cleared one.
 *
 * **Absent and `0` are different statements and a form must not blur them:**
 * absent lets a comparison's shared default apply; `0` deliberately blocks it —
 * an abstinence goal, stored and travelling, which can never be a denominator.
 * So a negative is REJECTED rather than clamped: `Math.max(0, …)` on a typed
 * `-2` invents an abstinence goal nobody chose, and with it a refusal of the
 * group's default nobody asked for.
 *
 * `unit` and `signal` are nullable on {@link UpdateTrackerRequest} too, and
 * deliberately take the CREATE side's shape here anyway. A removed goal is a
 * state the person TYPES; a removed unit or signal is INFERRED from what the
 * form holds (an empty box, a surface no longer `derived`), so nothing would
 * ever write `null` into either. Nullable here would only arm the trap
 * {@link trackerFormDefaults} disarms — superforms defaults every nullable
 * field to `null`. The conversion happens once, on the way out, in
 * {@link unitUpdate} and {@link signalUpdate}.
 */
export const TrackerForm = z
	.object({
		name: CreateTrackerRequest.shape.name,
		emoji: CreateTrackerRequest.shape.emoji,
		color: CreateTrackerRequest.shape.color,
		unit: CreateTrackerRequest.shape.unit,
		source: CreateTrackerRequest.shape.source,
		signal: CreateTrackerRequest.shape.signal,
		target: UpdateTrackerRequest.shape.target
	})
	.check((ctx) => {
		const v = ctx.value;
		// `min(1)` admits "   ", and a tracker named by the form rather than by its
		// owner is not a repair. Only for a name that HAS characters: an empty one
		// already fails `min(1)`, and two stacked sentences about one empty box is
		// worse than either alone — {@link trackerFormError} gives that one this
		// same wording.
		if (typeof v?.name === 'string' && v.name.length > 0 && v.name.trim().length === 0)
			ctx.issues.push({
				code: 'custom',
				input: v.name,
				path: ['name'],
				message: BLANK_NAME
			});
		// An ambient tracker must resolve to SOMETHING: a signal narrowed to
		// "Pick some" with nothing picked (or a group left unset) derives an empty
		// series, and a signal that needs a subject cannot run whole-system at all.
		// An error rather than a disabled Save — a refusal with a reason on it.
		if (v?.source === 'derived' && !v.signal)
			ctx.issues.push({
				code: 'custom',
				input: v?.signal,
				path: ['signal'],
				message: 'Pick what to track, and at least one thing to track it on.'
			});
	});
export type TrackerFormData = z.infer<typeof TrackerForm>;

/**
 * Zod's own word for a `nonnegative` failure is "Too small: expected number to
 * be >=0" — a sentence about a schema, on the one field a person reaches by
 * typo. Everything else falls through to Zod, so this renames nothing it does
 * not own.
 */
export const trackerFormError: z.core.$ZodErrorMap = (issue) => {
	if (issue.code !== 'too_small') return undefined;
	const path = issue.path ?? [];
	if (path[0] === 'target')
		return "A daily goal can't be less than zero. Leave it blank for no goal — or set it to 0 if “none today” is the goal.";
	if (path.length === 1 && path[0] === 'name') return BLANK_NAME;
	return undefined;
};

/** The parts of a saved tracker the editor reads back in. Structural so the
 *  Life › You listing can seed from a tracker it holds without a whole entity. */
export type TrackerSeed = Partial<
	Pick<Tracker, 'name' | 'emoji' | 'color' | 'unit' | 'source' | 'signal' | 'target'>
>;

/**
 * The editor's starting data — from a saved tracker, or blank for a new one.
 *
 * `target` is seeded to `null` for a tracker that has no goal, which is safe:
 * an update carrying `null` for a goal that does not exist removes nothing.
 * What it must never be is the SCHEMA's `null` standing in for a goal the
 * person actually has — see {@link trackerFormDefaults}.
 *
 * `signal` is seeded for the same reason: it is what tells the payload builder
 * that the tracker the editor opened on was already ambient. A seed that
 * dropped it opens every derived tracker with an empty picker and saves a clear
 * for a spec nobody touched — hard to notice, because the tracker keeps its
 * name and its shelf position and only its days go blank.
 */
export function trackerFormSeed(t?: TrackerSeed | null): TrackerFormData {
	return {
		name: t?.name ?? '',
		emoji: t?.emoji ?? NEW_TRACKER_EMOJI,
		color: t?.color ?? NEW_TRACKER_COLOR,
		unit: t?.unit ?? '',
		source: t?.source ?? 'derived',
		signal: t?.signal,
		target: t?.target ?? null
	};
}

/**
 * The form's initial state, seeded from the tracker being edited.
 *
 * **The seed goes FIRST.** `defaults(data, adapter, options?)` is the real
 * signature; written adapter-first the second argument is read as
 * `SuperSchemaOptions` and the seed is silently discarded, leaving the form on
 * the schema's own defaults — and superforms defaults any NULLABLE field to
 * `null`, so `zod4(TrackerForm).defaults.target` is `null`. A form started
 * there submits a CLEAR for a goal nobody touched.
 */
export function trackerFormDefaults(t?: TrackerSeed | null) {
	return defaults(trackerFormSeed(t), zod4(TrackerForm));
}

/**
 * Does the signal's own unit still describe the number after the fold?
 *
 * An ambient tracker stores what the FOLD produced, not what one source counts,
 * and two of the four folds produce a different QUANTITY than the signal
 * measures (`foldSeries` in `@pendi/engine` computes each):
 *
 *  - **sum** — the sources added up. Minutes plus minutes are minutes. Keeps it.
 *  - **max** — the biggest that day. The peak of some minutes is minutes. Keeps.
 *  - **any** — `1` if any source moved that day, else `0`. A presence flag,
 *    counted in nothing at all.
 *  - **distinct** — how many of the sources moved. A count OF SOURCES, so "3"
 *    here is three shows and not three minutes.
 *
 * The answer turns on the fold ALONE, never on how many sources it was given —
 * `any` over a group of one is still a 0/1 flag, and `foldSeries` takes its
 * single-source fast path only for `sum`.
 *
 * **A unit is not a caption**, which is why this is worth a function.
 * {@link sameUnit} matches a comparison's members by it, so "min" left standing
 * on a count of shows changes who is measured against whose goal, and the
 * fractional axis then divides by a denominator in the wrong unit.
 *
 * No `default` on the switch, so a fifth fold added to `TrackerAggregate` stops
 * compiling here rather than inheriting an answer. An absent fold is the
 * schema's own `sum`, which keeps the unit.
 */
export function foldKeepsUnit(aggregate?: TrackerAggregate): boolean {
	switch (aggregate) {
		case 'any':
		case 'distinct':
			return false;
		case 'sum':
		case 'max':
		case undefined:
			return true;
	}
}

/** The ambient signal a tracker carries when it is being MADE: the picker's spec
 *  for an ambient tracker, nothing for a self-logged or external one — the chips
 *  stay filled in while you flip between surfaces, and a spec on a manual
 *  tracker would describe something nothing reads. Nothing to remove on a
 *  create, so a surface carrying no signal is simply absence. */
function signalCreate(data: TrackerFormData): TrackerSignalSpec | undefined {
	return data.source === 'derived' ? data.signal : undefined;
}

/**
 * The same spec on the UPDATE path, where its absence is a STATEMENT.
 *
 * "Stop deriving this — I'll log it myself" is a sentence a person says by
 * moving one radio, and `undefined` cannot carry it: `JSON.stringify` drops the
 * key and the server reads the silence as "I didn't touch this", leaving the
 * tracker holding a live spec its owner walked away from.
 *
 * So `undefined` is not among the answers. The editor always renders the
 * surface seeded from the tracker, so a form carrying no signal is only ever one
 * somebody moved off `derived` — or one that was never on it, where `null`
 * removes nothing. Switching to self-logged drops the spec and the unit that
 * came with it together ({@link unitUpdate}).
 */
function signalUpdate(data: TrackerFormData): TrackerSignalSpec | null {
	return signalCreate(data) ?? null;
}

/** The unit the tracker carries when it is being MADE: whatever the person typed
 *  for a self-logged or external tracker, the catalog signal's own unit for an
 *  ambient one — and for that one only where the fold leaves the unit describing
 *  the number ({@link foldKeepsUnit}).
 *
 *  CALLERS HAND OVER THE CATALOG'S WORD UNCONDITIONALLY, because the fold that
 *  settles it is `data.signal`'s and this already holds it. A rule spelled at
 *  each call site is a rule a call site can forget, and forgetting it ships a
 *  "Did any" 0/1 tracker labelled in minutes. Nothing to remove on a create, so
 *  an empty box is simply absence. */
function unitCreate(data: TrackerFormData, signalUnit?: string): string | undefined {
	const ambient = foldKeepsUnit(data.signal?.aggregate) ? signalUnit : undefined;
	return (data.source === 'derived' ? ambient : data.unit?.trim()) || undefined;
}

/**
 * The same word on the UPDATE path, where its absence is a STATEMENT.
 *
 * Three gestures say "there is no word for these numbers any more": emptying
 * the unit box on a self-logged tracker, switching one to an ambient signal
 * with no unit of its own, and folding an ambient signal by "Did any" or "How
 * many" ({@link foldKeepsUnit}). `undefined` carries none of them — a merge
 * reads it as "I didn't touch this" and the old word stays standing beside
 * numbers it no longer describes.
 *
 * **A tracker's unit is not a caption.** {@link sameUnit} matches a
 * comparison's members by it: a tracker naming a different unit from the
 * comparison's gets no shared default (`memberCriterion` rule 3), one naming
 * nothing is compatible with everybody. So a stale word keeps somebody excluded
 * from a fallback they had just made themselves eligible for.
 *
 * `undefined` is therefore not among the answers: the editor always renders the
 * unit seeded from the tracker, so an empty box is only ever a box somebody
 * emptied, and `null` on a tracker that never had a unit removes nothing.
 */
function unitUpdate(data: TrackerFormData, signalUnit?: string): string | null {
	return unitCreate(data, signalUnit) ?? null;
}

/**
 * The tracker's meta as `createTracker` takes it. A NEW tracker has no stored
 * goal, so an empty field is simply no goal — nothing to remove, and `null`
 * would be noise. `0` is a goal OF zero and survives untouched.
 */
export function trackerCreatePayload(
	data: TrackerFormData,
	signalUnit?: string
): CreateTrackerRequest {
	return {
		// Trimmed, never substituted: a blank name is an error the form raises,
		// not a hole the form fills.
		name: data.name.trim(),
		emoji: data.emoji || undefined,
		color: data.color,
		unit: unitCreate(data, signalUnit),
		source: data.source,
		signal: signalCreate(data),
		target: typeof data.target === 'number' ? data.target : undefined
	};
}

/**
 * The same meta as `updateTracker` takes it — where an empty field is a
 * STATEMENT, not silence. Three of them, the three
 * {@link UpdateTrackerRequest} made nullable.
 *
 * The goal is only ever empty because somebody emptied it, so it goes as `null`.
 * `0` stays `0` (an abstinence goal) and a negative passes through unchanged for
 * the schema to reject — clamping here would be a silent repair. The unit is the
 * same statement ({@link unitUpdate}) and the signal is the person changing
 * their mind about the whole tracker ({@link signalUpdate}).
 */
export function trackerUpdatePayload(
	data: TrackerFormData,
	signalUnit?: string
): UpdateTrackerRequest {
	return {
		...trackerCreatePayload(data, signalUnit),
		signal: signalUpdate(data),
		unit: unitUpdate(data, signalUnit),
		target: typeof data.target === 'number' ? data.target : null
	};
}

/** Re-export for the editor's own typing of the signal it builds from the chips. */
export type { TrackerSignalSpec, TrackerSource };
