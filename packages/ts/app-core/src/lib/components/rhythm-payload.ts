/**
 * The rhythm editor's form contract: what it starts from, and the two payloads
 * it hands the two ports.
 *
 * Out of the component for the reason `pursuit-payload` is: this package mounts
 * nothing in its tests (see `vitest.config.ts`), and what an emptied box MEANS
 * is worth saying somewhere a test can read it.
 *
 * **One form, two ports, and only one of them can carry a removal.**
 * `api.createRhythm` takes {@link CreateRhythmRequest}; `api.updateRhythm` takes
 * {@link UpdateRhythmRequest}, which is a MERGE — an absent key leaves the
 * stored value alone. The editor used to post `f.data` to both, so emptying the
 * last-done date, the ideal gap or the notes said nothing at all: the modal
 * closed, the toast said "Saved.", and every one of them was still there on
 * reopening.
 *
 * `cadenceDays` is the one that matters most, and the one whose absence is not
 * nothing: absent means "use the gentle per-category default", so removing a
 * number you regret is the ONLY way back to that default. A field that could be
 * set and never unset made the default unreachable for good.
 *
 * The form validates against `CreateRhythmRequest` — the non-nullable side —
 * which is also what keeps the seeding honest: `sveltekit-superforms` defaults
 * every nullable field to `null`, so a form built on `UpdateRhythmRequest` would
 * open holding `{ lastDoneAt: null, cadenceDays: null, notes: null }` and submit
 * three clears nobody asked for. The clears are assembled HERE instead, where
 * "untouched" and "emptied" are told apart on purpose.
 */
import type { CreateRhythmRequest, Rhythm, UpdateRhythmRequest } from '@pendi/types';

/**
 * The editor's starting data — from the rhythm being edited, from a seeded
 * amenity/practice's prefill, or blank.
 *
 * **Seeded from the rhythm, field by field**, so an untouched box submits the
 * value that is stored rather than a hole where it used to be. Every clear below
 * reads "the box is empty", which is only an answer if the box was filled from
 * the row to begin with.
 *
 * `category`, `tags` and `archived` are seeded for a related reason:
 * {@link UpdateRhythmRequest} deliberately strips their `.default()`s so an
 * absent key means absent, and restating what is stored is how a patch that
 * changes the notes leaves the category, the tags and the archive flag alone.
 */
export function rhythmFormSeed(
	rhythm: Rhythm | null,
	prefill: Partial<CreateRhythmRequest> | null
): CreateRhythmRequest {
	return {
		label: rhythm?.label ?? prefill?.label ?? '',
		category: rhythm?.category ?? prefill?.category ?? 'other',
		lastDoneAt: rhythm?.lastDoneAt ?? prefill?.lastDoneAt,
		cadenceDays: rhythm?.cadenceDays ?? prefill?.cadenceDays,
		tags: rhythm?.tags ?? prefill?.tags ?? [],
		amenityLabel: rhythm?.amenityLabel ?? prefill?.amenityLabel,
		notes: rhythm?.notes ?? prefill?.notes,
		archived: rhythm?.archived ?? false
	};
}

/**
 * The form as `createRhythm` takes it.
 *
 * A rhythm being made has nothing to remove, so an empty box stays ABSENT rather
 * than saying `null` — which {@link CreateRhythmRequest} would refuse anyway
 * (see `clearable-fields.test.ts`: the create shapes stay non-nullable).
 *
 * The notes are trimmed because trimming is normalisation — "  in the garage  "
 * and "in the garage" are the same sentence — and a textarea somebody typed in
 * and emptied again holds `''`, not `undefined`. Storing that empty string would
 * be a note that exists and says nothing.
 */
export function rhythmCreatePayload(data: CreateRhythmRequest): CreateRhythmRequest {
	return { ...data, notes: data.notes?.trim() || undefined };
}

/**
 * The same form as `updateRhythm` takes it — where an emptied box is a
 * STATEMENT, not silence.
 *
 * Three fields the editor lets somebody empty, and all three now say so:
 *
 * - **`lastDoneAt`** — the DateField's clear button sets it to `undefined` ("value
 *   becomes undefined", by its docs). `null` un-logs the rhythm back to "never
 *   done yet", which is the correction for a tick that was somebody else's day.
 * - **`cadenceDays`** — the Stepper keeps an optional number genuinely blank
 *   (`allowEmpty`, never coerced to 0). `null` drops the explicit gap and hands
 *   the category default back. A typed `0` is NOT this: it fails the schema's
 *   `min(1)` out loud, because "wrong" and "removed" are different answers.
 * - **`notes`** — an emptied textarea holds `''`, and `''` is how a person spells
 *   "there is nothing to remember here any more".
 */
export function rhythmUpdatePayload(data: CreateRhythmRequest): UpdateRhythmRequest {
	return {
		...rhythmCreatePayload(data),
		lastDoneAt: data.lastDoneAt ?? null,
		cadenceDays: data.cadenceDays ?? null,
		notes: data.notes?.trim() || null
	};
}
