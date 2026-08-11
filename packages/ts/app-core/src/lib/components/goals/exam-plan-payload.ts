/**
 * Assembling `CreateExamPlanRequest` / `UpdateExamPlanRequest` from the flat
 * fields the exam form holds — and the bounded fields it holds them in.
 *
 * Pure, and in its own module, because this is where the form used to LOSE
 * things. `CreateExamPlanRequest` carries a `.refine()` (pass `examId` or
 * `label`), so it cannot be `.omit()`ed or `.partial()`ed into a form schema
 * without throwing at module evaluation — the form therefore collects flat
 * fields and assembles the wire shape here, the same way `hangout-form` does
 * for its recurrence union.
 */
import { z } from 'zod';
import { CreateExamPlanRequest } from '@pendi/types';
import type { ExamCoaching, ExamSlot, Weekday } from '@pendi/types';
import { capped } from '../../form-copy.js';

/**
 * What the exam is called.
 *
 * Out here with the other bounded fields so its sentences can be tested, and
 * with its ceiling READ off `CreateExamPlanRequest` rather than copied: the
 * number the server enforces and the number the person is told are then the
 * same number by construction. (`.shape` is reachable on this request even
 * though it carries a `.refine()` — it is `.omit()`/`.pick()`/`.partial()` that
 * throw, which is why the form below assembles rather than derives.)
 */
export const ExamLabelField = capped(
	z.string().trim().min(1, 'Give it a name — “CAT”, “AWS SAA”, “thesis defense”.'),
	CreateExamPlanRequest.shape.label.unwrap(),
	'name'
);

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
 * These two spell their bounds out rather than reading them off the DTO the way
 * `ExamLabelField` does, and the sentences are why: the number IS the words
 * ("Eight hours", "Seven is every day of the week"), so there is no version of
 * this that takes the ceiling from the request and still says something a person
 * would want to read. What the server enforces is what the person is told, in
 * the field, before a round trip spends their time — and the tests pin each
 * bound to the DTO's at every edge, so a ceiling that moves on the wire fails
 * here rather than drifting quietly out of step with the words.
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

/**
 * What to send for `examDate` when CREATING a plan.
 *
 * The form's `examDate` is a plain `z.string()` whose own refinement calls `''`
 * a real answer ("or a date like 2026-05-14"), because the date genuinely may
 * not be known yet. A plan being made has nothing to remove, so not knowing is
 * simply absence.
 */
export function examDateCreate(examDate: string): string | undefined {
	return examDate === '' ? undefined : examDate;
}

/**
 * What to send for `examDate` when UPDATING a plan — where an emptied box is a
 * STATEMENT, not silence.
 *
 * `UpdateExamPlanRequest` is a MERGE, so the three answers are the same three
 * {@link coachingUpdate} spells: absent leaves the stored date, `null` REMOVES
 * it, a date replaces it. The dialog used to send `d.examDate || undefined`,
 * which folded the first two into one — so clearing a date entered by mistake
 * went out as "I didn't touch this", the plan kept pacing to a day that was
 * wrong, and reopening the dialog showed the date still in the box.
 *
 * Only two of those three are REACHABLE here, and that is deliberate rather than
 * an omission: the box is always seeded from the plan (`plan.examDate ?? ''`),
 * so it is empty only because somebody emptied it — there is no state in which
 * this field has nothing to say. It is the same reasoning `trackerUpdatePayload`
 * gives for a daily goal, and the reason `null` is safe on a plan that never had
 * a date: clearing what is not there removes nothing.
 *
 * A non-empty value that is not a date cannot arrive: the form refuses it out
 * loud under the field, and `onUpdate` returns before this on `!f.valid`.
 */
export function examDateUpdate(examDate: string): string | null {
	return examDate === '' ? null : examDate;
}
