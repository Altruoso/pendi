/**
 * Assembling `CreateTimeSliceRequest` / `UpdateTimeSliceRequest` from the flat
 * fields the "what your committed time goes to" form holds.
 *
 * Pure, and in its own module, for the same reason `exam-plan-payload` is:
 * `TimeSliceTarget` is a discriminated union, so the form collects `for` +
 * `label` + `project` flatly and the union is built here on submit (the
 * `hangout-form` pattern). `days` is the other half — its create/edit asymmetry
 * is a rule about erasure, and a rule about erasure deserves a test.
 */
import { z } from 'zod';
import { TimeSliceTarget } from '@pendi/types';
import type { NatureTag, TimeSliceContainer, Weekday } from '@pendi/types';
import { capped } from '../../text-bounds.js';

/**
 * The ceiling on an `open` split's name, read off the arm that carries it.
 *
 * The name IS the target for an `open` split, so the bound lives inside the
 * discriminated union rather than on a top-level field. It is found by its
 * discriminant instead of by position: `options[0]` is the open arm only until
 * somebody reorders the union, and a positional read would then quietly bound
 * this name by a different arm's rules.
 *
 * A union with no open arm at all leaves the field uncapped rather than throwing
 * at module scope — no ceiling known is the honest answer, and the server still
 * has its own. Emptiness is NOT checked here: a `project` split has no name of
 * its own, so "required" is a question only the form (which knows which arm is
 * selected) can ask.
 */
const openLabelWire = TimeSliceTarget.options.find(
	(o): o is (typeof TimeSliceTarget.options)[0] => o.shape.kind.value === 'open'
)?.shape.label;

export const SliceLabelField = openLabelWire
	? capped(z.string().trim(), openLabelWire, 'name')
	: z.string().trim();

/**
 * How long a split runs on the days it runs.
 *
 * Out here with the assembly for the same reason the exam form's number fields
 * are (see `exam-plan-payload`): a sentence shown to a person should be a
 * sentence a test can hold to account, and this package's vitest mounts nothing.
 *
 * `DurationField` is a `Stepper`, which commits what is typed UNCLAMPED and only
 * clamps on blur — so `37.5` or `9999` answered with Enter reaches this schema
 * exactly as typed, and every check needs words of its own rather than zod's.
 */
export const MinutesPerDayField = z
	.number({ error: 'Say how long this takes on the days it runs.' })
	.int('Whole minutes only — 45, not 45.5.')
	.min(5, 'Five minutes is the smallest stretch worth splitting out.')
	.max(1440, "A day only has 24 hours' worth of minutes in it.");

/** The form's fields, flat, exactly as the controls hold them. */
export type SliceDraft = {
	/** The commitment whose hours this splits. */
	inside: string;
	/** Which arm of the target union the person picked. */
	for: 'open' | 'project';
	/** The name, when the target is `open` — the name IS the target there. */
	label: string;
	/** The project id, when the target is `project`. */
	project: string;
	minutesPerDay: number;
	days: readonly Weekday[];
	natures: readonly NatureTag[];
};

/**
 * The union arm the person picked.
 *
 * The label is trimmed here rather than trusted: `TimeSliceTarget`'s `open` arm
 * requires `label.min(1)`, and "   " passes a truthiness check on the way in.
 */
export function sliceTarget(d: Pick<SliceDraft, 'for' | 'label' | 'project'>): TimeSliceTarget {
	return d.for === 'open'
		? { kind: 'open', label: d.label.trim() }
		: { kind: 'project', id: d.project };
}

/**
 * What to send for `days`, given "nothing picked" means "every day it runs".
 *
 * On CREATE that is simply unset, which is also the better row: an unset slice
 * keeps following the commitment if its own days change later.
 *
 * On an existing row it is an explicit `null`. `UpdateTimeSliceRequest.days` is
 * nullable precisely so a merge can reach "unset" from a narrowed state — an
 * `undefined` does not survive JSON, so it would leave the stored days
 * outliving the person who cleared them. This once wrote the commitment's full
 * day set instead, which says the same thing TODAY and a different thing
 * tomorrow: it freezes the current answer, so the same gesture produced a
 * following row on create and a frozen one on edit. One gesture, one row.
 */
export function sliceDays(
	days: readonly Weekday[],
	editing: boolean
): Weekday[] | null | undefined {
	if (days.length) return [...days];
	return editing ? null : undefined;
}

/** Everything both requests carry, whichever call is about to be made. */
export type SliceBody = {
	container: TimeSliceContainer;
	target: TimeSliceTarget;
	minutesPerDay: number;
	natures?: NatureTag[];
};

/**
 * The shared body of the create and update calls.
 *
 * `natures` is sent even when EMPTY, and that is the point. Gating on
 * `natures.length` made unticking every tag unsaveable: the key dropped out,
 * the merge kept the old set, and the person's clearing gesture did nothing.
 * `natures` is a plain array here (not the transforming `NatureTags`), and
 * every consumer guards with `?.length`, so `[]` reads identically to absent —
 * "no override, follow the container".
 *
 * Only an `open` split carries its own tags: it has no entity behind it to
 * inherit from. A project target keeps the register declared on the project,
 * and sending anything here would silently override it.
 */
export function sliceBody(d: SliceDraft): SliceBody {
	return {
		container: { kind: 'commitment', id: d.inside },
		target: sliceTarget(d),
		minutesPerDay: d.minutesPerDay,
		...(d.for === 'open' ? { natures: [...d.natures] } : {})
	};
}
