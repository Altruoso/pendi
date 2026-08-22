/**
 * The pursuit editor's form contract, out of the component for the reason
 * {@link exam-plan-payload} is: this package mounts nothing in its tests.
 *
 * **One form, two ports, and only one can carry a removal.**
 * {@link UpdatePursuitRequest} is a MERGE, so `null` is the only word for "take
 * this off". The form nonetheless validates against `CreatePursuitRequest` — the
 * NON-nullable side — because `sveltekit-superforms` defaults every nullable
 * field to `null`, and a form built on the update shape would open holding three
 * clears nobody asked for. They are assembled HERE instead.
 */
import type {
	CreatePursuitRequest,
	Pursuit,
	PursuitKind,
	UpdatePursuitRequest
} from '@pendi/types';
import { natureDefaultsForKind } from '@pendi/engine';

/**
 * Seeded field by field, because every clear below reads "the box is empty" and a
 * box never filled from the row would be empty for the wrong reason.
 *
 * `imageUrl` is deliberately NOT seeded and never sent: on edit the wire value is
 * DERIVED — a presigned custom cover while one is set, a dead url right after
 * removing one — so round-tripping it would poison the stored provider art.
 */
export function pursuitFormSeed(
	pursuit: Pursuit | null,
	prefill: Partial<CreatePursuitRequest> | null
): CreatePursuitRequest {
	const kind: PursuitKind = pursuit?.kind ?? prefill?.kind ?? 'finish-game';
	return {
		title: pursuit?.title ?? prefill?.title ?? '',
		kind,
		nature: pursuit?.nature ?? prefill?.nature ?? natureDefaultsForKind(kind),
		progress: pursuit?.progress ??
			prefill?.progress ?? { unit: 'hours', current: 0, minPerUnit: 60 },
		mediaId: pursuit?.mediaId ?? prefill?.mediaId,
		targetDate: pursuit?.targetDate ?? prefill?.targetDate,
		linkedGoalLabel: pursuit?.linkedGoalLabel ?? prefill?.linkedGoalLabel,
		appeal: pursuit?.appeal
	};
}

/** A new pursuit has nothing to remove, so an empty box is simply silence: every
 *  clearable field stays ABSENT rather than saying `null`, which
 *  `CreatePursuitRequest` would refuse anyway (`clearable-fields.test.ts`). The
 *  total is stripped for an eternal practice in case a kind switch mid-edit left
 *  one behind. */
export function pursuitCreatePayload(data: CreatePursuitRequest): CreatePursuitRequest {
	const eternal = data.kind === 'eternal';
	return {
		...data,
		progress: eternal ? { ...data.progress, total: undefined } : data.progress,
		targetDate: eternal ? undefined : data.targetDate,
		// Never written by this editor, belt-and-braces with the seed: covers go
		// through the cover endpoints, and the value on the wire is derived.
		imageUrl: undefined
	};
}

/**
 * The same form as `updatePursuit` takes it, where an emptied box is a STATEMENT.
 * All three controls clear to `undefined`, which a merge reads as "I didn't touch
 * this"; none can arrive as `''`, so `??` is the whole test.
 *
 * **Switching to `eternal` clears the target date rather than hiding it**, or an
 * editor that has stopped rendering the field leaves the engine pacing against a
 * date the dialog says will never exist.
 */
export function pursuitUpdatePayload(data: CreatePursuitRequest): UpdatePursuitRequest {
	return {
		...pursuitCreatePayload(data),
		targetDate: data.kind === 'eternal' ? null : (data.targetDate ?? null),
		linkedGoalLabel: data.linkedGoalLabel ?? null,
		appeal: data.appeal ?? null
	};
}
