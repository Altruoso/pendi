// The tracker editor's form contract, kept OUT of the component so the goal's
// four distinct states — absent, `0`, a number, and REMOVED — can be tested
// without mounting a modal.
//
// The editor writes through two different ports (`createTracker` takes
// {@link CreateTrackerRequest}, `updateTracker` takes {@link UpdateTrackerRequest})
// but it is ONE form, so its schema is composed field-by-field out of those two
// DTOs rather than restated. A limit typed here could drift from the one the
// server enforces; a limit BORROWED from the DTO's own field schema cannot.
import { z } from 'zod';
import { defaults } from 'sveltekit-superforms';
import { zod4 } from 'sveltekit-superforms/adapters';
import {
	CreateTrackerRequest,
	UpdateTrackerRequest,
	type Tracker,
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
 * `target` takes the UPDATE side's shape on purpose. It is the one field whose
 * "the person emptied it" state has to survive the trip: `.optional()` alone
 * cannot tell an untouched goal from a removed one, because absent and cleared
 * look identical on the wire — which is exactly how a daily goal became
 * something you could set and never remove. Absent leaves the stored goal
 * alone, `null` REMOVES it, a number replaces it.
 *
 * **Absent and `0` are different statements and a form must not blur them:**
 * absent lets a comparison's shared default apply; `0` deliberately blocks it —
 * an abstinence goal, stored and travelling, which can never be a denominator.
 * So nothing here maps one onto the other, and a negative is REJECTED rather
 * than clamped: `Math.max(0, …)` on a typed `-2` invents an abstinence goal
 * nobody chose, and with it a refusal of the group's default nobody asked for.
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
		// `min(1)` admits "   ", and the editor used to paper over the result with
		// `fName.trim() || signalDef?.label || 'Tracker'` — a tracker named by the
		// form rather than by its owner. Say so instead. Only for a name that HAS
		// characters: an empty one already fails `min(1)`, and two stacked
		// sentences about one empty box is a worse answer than either alone —
		// {@link trackerFormError} gives that one this same wording.
		if (typeof v?.name === 'string' && v.name.length > 0 && v.name.trim().length === 0)
			ctx.issues.push({
				code: 'custom',
				input: v.name,
				path: ['name'],
				message: BLANK_NAME
			});
		// An ambient tracker must resolve to SOMETHING: a signal narrowed to
		// "Pick some" with nothing picked (or a group left unset) derives an empty
		// series, and a signal that needs a subject can't run whole-system at all.
		// This was a disabled Save button, which is a refusal with no reason on it.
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
 * typo. Say the rule instead, including the part that is genuinely surprising:
 * blank and `0` are both available and they mean different things. Everything
 * else falls through to Zod's message, so this renames nothing it doesn't own.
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
 * `target` is seeded to `null` for a tracker that has no goal, and that is
 * safe: an update carrying `null` for a goal that does not exist removes
 * nothing. What it must never be is the SCHEMA's `null` standing in for a goal
 * the person actually has — see {@link trackerFormDefaults}.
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
 * there submits a CLEAR for a goal nobody touched, which is the precise
 * accident this whole function exists to make impossible.
 */
export function trackerFormDefaults(t?: TrackerSeed | null) {
	return defaults(trackerFormSeed(t), zod4(TrackerForm));
}

/** The unit the tracker carries when it is being MADE: whatever the person typed
 *  for a self-logged or external tracker, the catalog signal's own unit for an
 *  ambient one (which is reference data, not something the form owns). Nothing
 *  to remove on a create, so an empty box is simply absence. */
function unitCreate(data: TrackerFormData, signalUnit?: string): string | undefined {
	return (data.source === 'derived' ? signalUnit : data.unit?.trim()) || undefined;
}

/**
 * The same word on the UPDATE path, where its absence is a STATEMENT.
 *
 * Two gestures land here and neither used to travel. Emptying the unit box on a
 * self-logged tracker, and switching one to an ambient signal that has no unit
 * of its own: both say "there is no word for these numbers any more", and both
 * went out as `undefined`, which a merge reads as "I didn't touch this". The old
 * word stayed standing beside numbers it no longer described.
 *
 * **A tracker's unit is not a caption.** {@link sameUnit} matches a comparison's
 * members by it, so a stale word does not merely mislabel a chart — it changes
 * who is measured against whose goal. A tracker that explicitly names a
 * different unit from the comparison's gets no shared default (`memberCriterion`
 * rule 3); one that names nothing is compatible with everybody. Leaving a
 * removed unit in place therefore keeps somebody excluded from a fallback they
 * had just made themselves eligible for.
 *
 * `undefined` is not among the answers, and that is deliberate: the editor
 * always renders the unit seeded from the tracker, so an empty box is only ever
 * a box somebody emptied. `null` on a tracker that never had a unit removes
 * nothing — the same reasoning `target` above is built on.
 */
function unitUpdate(data: TrackerFormData, signalUnit?: string): string | null {
	return unitCreate(data, signalUnit) ?? null;
}

/**
 * The tracker's meta as `createTracker` takes it.
 *
 * A NEW tracker has no stored goal, so an empty field is simply no goal — there
 * is nothing to remove and `null` would be noise. `0` is a goal OF zero and
 * survives untouched.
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
		signal: data.source === 'derived' ? data.signal : undefined,
		target: typeof data.target === 'number' ? data.target : undefined
	};
}

/**
 * The same meta as `updateTracker` takes it — where an empty field is a
 * STATEMENT, not silence.
 *
 * Two of them, and they are the two {@link UpdateTrackerRequest} made nullable.
 * The goal: the editor always renders it seeded from the tracker, so it is only
 * ever empty because somebody emptied it — `null`, which removes it. `0` stays
 * `0` (an abstinence goal), and a negative is passed through unchanged for the
 * schema to reject; clamping it here is the silent repair this function was
 * rewritten to delete. The unit says the same thing for the same reason — see
 * {@link unitUpdate}, which is the half a `Tracker`'s READERS care about.
 */
export function trackerUpdatePayload(
	data: TrackerFormData,
	signalUnit?: string
): UpdateTrackerRequest {
	return {
		...trackerCreatePayload(data, signalUnit),
		unit: unitUpdate(data, signalUnit),
		target: typeof data.target === 'number' ? data.target : null
	};
}

/** Re-export for the editor's own typing of the signal it builds from the chips. */
export type { TrackerSignalSpec, TrackerSource };
