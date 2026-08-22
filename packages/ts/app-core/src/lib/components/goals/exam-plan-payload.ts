/**
 * Assembling `CreateExamPlanRequest` / `UpdateExamPlanRequest` from the flat
 * fields the exam form holds, and the bounded fields it holds them in.
 *
 * `CreateExamPlanRequest` carries a `.refine()`, so it cannot be `.omit()`ed or
 * `.partial()`ed into a form schema without throwing at module evaluation: the
 * form collects flat fields and assembles the wire shape here, the same way
 * `hangout-form` does for its recurrence union.
 */
import { z } from 'zod';
import { CreateExamPlanRequest } from '@pendi/types';
import type { ExamCoaching, ExamSlot, Weekday } from '@pendi/types';
import { capped } from '../../form-copy.js';

/** Its ceiling is READ off the request rather than copied, so the number the
 *  server enforces and the number the person is told are the same one by
 *  construction. (`.shape` is reachable despite the `.refine()`; it is
 *  `.omit()`/`.pick()`/`.partial()` that throw.) */
export const ExamLabelField = capped(
	z.string().trim().min(1, 'Give it a name — “CAT”, “AWS SAA”, “thesis defense”.'),
	CreateExamPlanRequest.shape.label.unwrap(),
	'name'
);

/**
 * Every check carries its own sentence because these bounds are reachable by
 * ordinary typing: `Stepper` commits what is typed UNCLAMPED and clamps only on
 * blur, so `9999`, `3.5` or `1e999` plus Enter — implicit submit, no blur —
 * otherwise reaches a person as zod's "Too big: expected number to be <=480".
 *
 * Unlike {@link ExamLabelField} these spell their bounds out, because here the
 * number IS the words. The tests pin each to the DTO's at every edge, so a
 * ceiling that moves on the wire fails rather than drifting out of step.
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

export type CoachingDraft = {
	on: boolean;
	days: readonly Weekday[];
	start: string;
	end: string;
};

export function windowLabel(start: string): string {
	const h = Number(start.slice(0, 2));
	if (h < 12) return 'Morning';
	if (h < 16) return 'Afternoon';
	if (h < 20) return 'Evening';
	return 'Night';
}

/** It maps and never filters: `ClockTime` on each end and `.min(1)` on the array
 *  are the form schema's job, so every row that reaches here is a real one. */
export function windowsPayload(windows: readonly WindowDraft[]): ExamSlot[] {
	return windows.map((w) => ({ label: windowLabel(w.start), start: w.start, end: w.end }));
}

/** `undefined` is "self-study only", which is what the switch being off says. The
 *  switch ON with no class days is a field error the form will not submit, so the
 *  second half of the guard is a belt on top of braces. */
export function coachingCreate(c: CoachingDraft): ExamCoaching | undefined {
	if (!c.on || c.days.length === 0) return undefined;
	return { days: [...c.days], start: c.start, end: c.end };
}

/**
 * Three answers, not two: the object SETS `coaching`, `null` DROPS it, and absent
 * leaves whatever is stored alone. So off is a deliberate `null`, on-with-days is
 * the object, and on-with-no-days is `undefined` — the honest answer to a question
 * the form cannot read, and the only one of the three that changes nothing.
 * Collapse it to two and unticking a last class day silently deletes coaching a
 * plan already had, with the switch still reading "on".
 */
export function coachingUpdate(c: CoachingDraft): ExamCoaching | null | undefined {
	if (!c.on) return null;
	if (c.days.length === 0) return undefined;
	return { days: [...c.days], start: c.start, end: c.end };
}

/** `''` is a real answer on the form, because the date genuinely may not be known
 *  yet — and a plan being made has nothing to remove, so not knowing is simply
 *  absence. */
export function examDateCreate(examDate: string): string | undefined {
	return examDate === '' ? undefined : examDate;
}

/**
 * An emptied box is a STATEMENT, not silence. `UpdateExamPlanRequest` is a MERGE,
 * so the answers are the three {@link coachingUpdate} spells — and only two are
 * REACHABLE here, deliberately: the box is always seeded from the plan
 * (`plan.examDate ?? ''`), so it is empty only because somebody emptied it, and
 * `null` on a plan that never had a date removes nothing.
 */
export function examDateUpdate(examDate: string): string | null {
	return examDate === '' ? null : examDate;
}
