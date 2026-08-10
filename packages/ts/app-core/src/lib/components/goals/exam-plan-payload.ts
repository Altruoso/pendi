/**
 * Assembling `CreateExamPlanRequest` / `UpdateExamPlanRequest` from the flat
 * fields the exam form holds — and the bounded number fields it holds them in.
 *
 * Pure, and in its own module, because this is where the form used to LOSE
 * things. `CreateExamPlanRequest` carries a `.refine()` (pass `examId` or
 * `label`), so it cannot be `.omit()`ed or `.partial()`ed into a form schema
 * without throwing at module evaluation — the form therefore collects flat
 * fields and assembles the wire shape here, the same way `hangout-form` does
 * for its recurrence union.
 */
import { z } from 'zod';
import type { ExamCoaching, ExamSlot, Weekday } from '@pendi/types';

/**
 * How long one self-study session runs, and how many of them a week.
 *
 * Every check carries its own sentence, and the fields live out here beside the
 * assembly rather than inline in the dialog so that those sentences can be
 * tested: this package's vitest deliberately mounts nothing (see
 * `vitest.config.ts`), and a schema declared inside a `.svelte` file has no way
 * of being held to its copy.
 *
 * The words are needed because these bounds are reachable by ordinary typing,
 * not just by a malformed request. `Stepper` commits what is typed UNCLAMPED and
 * only clamps on blur, so `9999` or `3.5` followed by Enter — implicit submit,
 * no blur — is a thing a person does, and zod's own answer to it is "Too big:
 * expected number to be <=480" or "Invalid input: expected int, received
 * number". `1e999` is worse still: it arrives as `Infinity` and reads "Invalid
 * input: expected number, received number".
 *
 * The bounds themselves are copied from `CreateExamPlanRequest` on purpose:
 * what the server enforces is what the person is told, in the field, before a
 * round trip spends their time.
 */
export const DurationMinField = z
	.number({ error: 'Say how long a study session is, in whole minutes.' })
	.int('Whole minutes only — 45, not 45.5.')
	.min(15, 'Fifteen minutes is the shortest session worth settling into.')
	.max(480, 'Eight hours is as long as one session goes — spread the rest across more days.');

/** @see {@link DurationMinField} — same field, same reasons, counted per week. */
export const CadencePerWeekField = z
	.number({ error: 'Say how many study sessions a week, as a whole number.' })
	.int('Whole sessions only — 3 or 4, not 3.5.')
	.min(1, 'Practice needs at least one session a week.')
	.max(7, 'Seven is every day of the week — there are no more days to add.');

/** One candidate sitting window, exactly as the two `TimeField`s hold it. */
export type WindowDraft = { start: string; end: string };

/** The coaching block of the form, flat. `on` is the switch, nothing else. */
export type CoachingDraft = {
	on: boolean;
	days: readonly Weekday[];
	start: string;
	end: string;
};

/** A friendly label from the start hour (the confirm dropdown shows these). */
export function windowLabel(start: string): string {
	const h = Number(start.slice(0, 2));
	if (h < 12) return 'Morning';
	if (h < 16) return 'Afternoon';
	if (h < 20) return 'Evening';
	return 'Night';
}

/**
 * Every window on screen, in the shape the API wants.
 *
 * It maps and never filters, and that is the whole of it. Dropping rows whose
 * start was blank meant a window the person could see in front of them was not
 * in what got saved, with nothing said — and, if it was the only row, the
 * request went out with `windows: []`, which `CreateExamPlanRequest.windows`
 * rejects (`.min(1)`) as a generic failure with no field attached to it.
 *
 * Both halves of that are now the form's job: `ClockTime` on each end and
 * `.min(1)` on the array live in the form schema, so an incomplete window is a
 * message under the windows, and by the time anything reaches here every row is
 * a real one.
 */
export function windowsPayload(windows: readonly WindowDraft[]): ExamSlot[] {
	return windows.map((w) => ({ label: windowLabel(w.start), start: w.start, end: w.end }));
}

/**
 * What to send for `coaching` when CREATING a plan.
 *
 * `undefined` means "self-study only", which is what the switch being off says.
 * The switch being ON with no class days is not a state the form can submit any
 * more (it is a field error on the days), so the second half of the guard is a
 * belt on top of braces rather than a path anyone walks.
 */
export function coachingCreate(c: CoachingDraft): ExamCoaching | undefined {
	if (!c.on || c.days.length === 0) return undefined;
	return { days: [...c.days], start: c.start, end: c.end };
}

/**
 * What to send for `coaching` when UPDATING a plan — three answers, not two.
 *
 * `UpdateExamPlanRequest.coaching` is `ExamCoaching | null | undefined`, and
 * each of those means something different: the object sets it, `null` DROPS it,
 * and absent leaves whatever is stored alone. Collapsing that to two answers is
 * what destroyed people's data: the old form sent `coachingPayload() ?? null`,
 * and `coachingPayload()` returned `undefined` both when the switch was off AND
 * when it was on with no days ticked. Untick your last class day on a plan that
 * already had coaching and the save deleted the coaching — the switch still
 * reading "on", nothing warning you, nothing to undo it with.
 *
 * So: off is a deliberate `null`, on-with-days is the object, and on-with-no-
 * days is `undefined` — the honest answer to a question the form cannot read,
 * and the only one of the three that changes nothing. (The form now stops that
 * submit with a message on the days, so this branch is the floor under the
 * validation rather than the thing standing in for it.)
 */
export function coachingUpdate(c: CoachingDraft): ExamCoaching | null | undefined {
	if (!c.on) return null;
	if (c.days.length === 0) return undefined;
	return { days: [...c.days], start: c.start, end: c.end };
}
