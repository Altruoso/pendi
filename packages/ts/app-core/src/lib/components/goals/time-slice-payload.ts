/**
 * Assembling `CreateTimeSliceRequest` / `UpdateTimeSliceRequest` from the flat
 * fields the "what your committed time goes to" form holds. `TimeSliceTarget` is
 * a discriminated union, so the form collects `for` + `label` + `project` flatly
 * and the union is built here on submit (the `hangout-form` pattern).
 */
import { z } from 'zod';
import { TimeSliceTarget } from '@pendi/types';
import type { NatureTag, TimeSliceContainer, Weekday } from '@pendi/types';
import { capped } from '../../form-copy.js';

/**
 * The ceiling on an `open` split's name. Found by its DISCRIMINANT and not by
 * position: `options[0]` is the open arm only until somebody reorders the union,
 * and a positional read would then bound this name by a different arm's rules. A
 * union with no open arm leaves the field uncapped rather than throwing at module
 * scope.
 *
 * Emptiness is NOT checked here: a `project` split has no name of its own, so
 * "required" is a question only the form can ask.
 */
const openLabelWire = TimeSliceTarget.options.find(
	(o): o is (typeof TimeSliceTarget.options)[0] => o.shape.kind.value === 'open'
)?.shape.label;

export const SliceLabelField = openLabelWire
	? capped(z.string().trim(), openLabelWire, 'name')
	: z.string().trim();

/** `DurationField` is a `Stepper`, which commits what is typed UNCLAMPED and only
 *  clamps on blur — so `37.5` or `9999` answered with Enter reaches this schema
 *  exactly as typed, and every check needs words of its own. */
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

/** The union arm the person picked. The label is trimmed rather than trusted:
 *  `TimeSliceTarget`'s `open` arm requires `label.min(1)`, and "   " passes a
 *  truthiness check on the way in. */
export function sliceTarget(d: Pick<SliceDraft, 'for' | 'label' | 'project'>): TimeSliceTarget {
	return d.for === 'open'
		? { kind: 'open', label: d.label.trim() }
		: { kind: 'project', id: d.project };
}

/**
 * What to send for `days`, given "nothing picked" means "every day it runs".
 *
 * On CREATE simply unset, which is also the better row: an unset slice keeps
 * following the commitment if its own days change. On an existing row an explicit
 * `null`, because `undefined` does not survive JSON and would leave the stored
 * days outliving the person who cleared them. Writing the commitment's full day
 * set instead says the same thing TODAY and a different thing tomorrow.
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
 * `natures` is sent even when EMPTY: gating on `natures.length` drops the key,
 * the merge keeps the old set, and the person's clearing gesture does nothing.
 * Every consumer guards with `?.length`, so `[]` reads identically to absent.
 *
 * Only an `open` split carries its own tags, having no entity behind it to
 * inherit from; sending any for a project target would override the register
 * declared on the project.
 */
export function sliceBody(d: SliceDraft): SliceBody {
	return {
		container: { kind: 'commitment', id: d.inside },
		target: sliceTarget(d),
		minutesPerDay: d.minutesPerDay,
		...(d.for === 'open' ? { natures: [...d.natures] } : {})
	};
}
