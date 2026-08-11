/**
 * The pursuit editor's form contract: what it starts from, and the two payloads
 * it hands the two ports.
 *
 * Out of the component for the reason {@link exam-plan-payload} is: this package
 * mounts nothing in its tests (see `vitest.config.ts`), and the whole of what an
 * emptied box MEANS used to live in an object literal inside `onUpdate` where
 * nothing could read it.
 *
 * **One form, two ports, and only one of them can carry a removal.**
 * `api.createPursuit` takes {@link CreatePursuitRequest} and `api.updatePursuit`
 * takes {@link UpdatePursuitRequest}, which is a MERGE: an absent key leaves the
 * stored value alone. So an emptied target date, an unlinked practice and a
 * cleared appeal chip travelled to the server as silence and changed nothing —
 * the dialog closed, the toast said "Saved.", and reopening it showed the date
 * still sitting there. `null` is the word for "take this off", and these three
 * fields are nullable on the update side precisely so it can be said.
 *
 * The form validates against `CreatePursuitRequest` — the NON-nullable side — on
 * purpose, and that is also what keeps the seeding honest: `sveltekit-superforms`
 * defaults every nullable field to `null`, so a form built on
 * `UpdatePursuitRequest` would open holding `{ targetDate: null, linkedGoalLabel:
 * null, appeal: null }` and submit three clears nobody asked for. The create
 * shape has no nullable field to be defaulted that way, and the clears are
 * assembled HERE instead, where the difference between "untouched" and "emptied"
 * is a decision with a name on it.
 */
import type {
	CreatePursuitRequest,
	Pursuit,
	PursuitKind,
	UpdatePursuitRequest
} from '@pendi/types';
import { natureDefaultsForKind } from '@pendi/engine';

/**
 * The editor's starting data — from the pursuit being edited, from a promote
 * flow's prefill, or blank.
 *
 * **Seeded from the pursuit, field by field**, so an untouched box submits the
 * value that is stored rather than a hole where it used to be. Every clear below
 * reads "the box is empty", and a box that was never filled from the row would
 * be empty for the wrong reason.
 *
 * `imageUrl` is deliberately NOT seeded (and never sent — see
 * {@link pursuitCreatePayload}). On edit the wire value is derived — a presigned
 * custom cover while one is set, a dead url right after removing one — and
 * round-tripping it would poison the stored provider art. The cover preview
 * reads it separately; covers change only through the dedicated cover endpoints.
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

/**
 * The form as `createPursuit` takes it.
 *
 * A new pursuit has nothing to remove, so an empty box is simply silence: every
 * clearable field stays ABSENT rather than saying `null`, which
 * `CreatePursuitRequest` would refuse anyway (see `clearable-fields.test.ts` —
 * the create shapes stay non-nullable on purpose).
 *
 * An eternal practice carries no finish line: the total is stripped in case a
 * kind switch mid-edit left one behind, and the target date never travels.
 */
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
 * The same form as `updatePursuit` takes it — where an emptied box is a
 * STATEMENT, not silence.
 *
 * Three fields the editor lets somebody empty, and all three now say so:
 *
 * - **`targetDate`** — the DateField's own clear button sets it to `undefined`
 *   ("value becomes undefined", by its docs), which on a merge means "I didn't
 *   touch this". Removing a finish line was therefore a gesture the server never
 *   heard.
 * - **`linkedGoalLabel`** — the picker has always offered "None", and choosing
 *   it did nothing at all. `null` unlinks, exactly as
 *   `UpdateProjectRequest.linkedGoalLabel` does for a project.
 * - **`appeal`** — a chip is emptied by DESELECTING it, which is the same
 *   statement an emptied box makes and needs the same word to travel.
 *
 * **And switching a pursuit to `eternal` clears the target date rather than
 * hiding it.** The old code stripped it as `undefined`, so the finish line the
 * dialog now says will never exist ("No finish line, no target date, ever")
 * stayed on the row — invisible in an editor that no longer renders the field,
 * and still the date the engine paced against. The kind and the date now agree
 * on the wire as loudly as they do on screen.
 *
 * None of the three can arrive as `''`: the DateField clears to `undefined`, the
 * practice picker maps its empty option to `undefined`, and the appeal chips are
 * an enum. So `??` is the whole test, and an empty string is not a state to be
 * folded into the clear — it is one that would mean the control had changed.
 */
export function pursuitUpdatePayload(data: CreatePursuitRequest): UpdatePursuitRequest {
	return {
		...pursuitCreatePayload(data),
		targetDate: data.kind === 'eternal' ? null : (data.targetDate ?? null),
		linkedGoalLabel: data.linkedGoalLabel ?? null,
		appeal: data.appeal ?? null
	};
}
