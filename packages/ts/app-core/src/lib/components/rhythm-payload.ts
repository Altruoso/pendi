/**
 * The rhythm editor's form contract, out of the component so a test can read it
 * (this package mounts nothing — see `vitest.config.ts`).
 *
 * **One form, two ports, and only one of them can carry a removal.**
 * {@link UpdateRhythmRequest} is a MERGE, so an absent key leaves the stored
 * value alone and an emptied box says nothing at all. `cadenceDays` is the one
 * whose absence is itself an answer — it means "use the gentle per-category
 * default" — so clearing it is the ONLY way back to that default.
 *
 * The form validates against {@link CreateRhythmRequest}, the non-nullable side,
 * because `sveltekit-superforms` defaults every nullable field to `null`: built
 * on the update shape it would open holding three clears nobody asked for. They
 * are assembled HERE instead, where "untouched" and "emptied" are told apart.
 */
import type { CreateRhythmRequest, Rhythm, UpdateRhythmRequest } from '@pendi/types';

/**
 * Seeded from the rhythm FIELD BY FIELD, so an untouched box submits the value
 * that is stored rather than a hole where it used to be — every clear below
 * reads "the box is empty", which is only an answer if the box was filled first.
 *
 * `category`, `tags` and `archived` are restated for the same reason:
 * {@link UpdateRhythmRequest} strips their `.default()`s so an absent key means
 * absent, and a patch that changes the notes must leave all three alone.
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

/** A rhythm being made has nothing to remove, so an empty box stays ABSENT
 *  rather than `null`, which the create shape refuses anyway. The notes are
 *  trimmed because a textarea somebody typed in and emptied holds `''`, and
 *  storing that is a note that exists and says nothing. */
export function rhythmCreatePayload(data: CreateRhythmRequest): CreateRhythmRequest {
	return { ...data, notes: data.notes?.trim() || undefined };
}

/**
 * The same form as `updateRhythm` takes it, where an emptied box is a STATEMENT
 * and each of the three spells its emptiness differently:
 *
 * - **`lastDoneAt`** — the DateField's clear button sets `undefined`; `null`
 *   un-logs the rhythm back to "never done yet".
 * - **`cadenceDays`** — the Stepper keeps an optional number genuinely blank
 *   (`allowEmpty`, never coerced to 0); `null` hands the category default back.
 *   A typed `0` is NOT this — it fails the schema's `min(1)` out loud, because
 *   "wrong" and "removed" are different answers.
 * - **`notes`** — an emptied textarea holds `''`.
 */
export function rhythmUpdatePayload(data: CreateRhythmRequest): UpdateRhythmRequest {
	return {
		...rhythmCreatePayload(data),
		lastDoneAt: data.lastDoneAt ?? null,
		cadenceDays: data.cadenceDays ?? null,
		notes: data.notes?.trim() || null
	};
}
