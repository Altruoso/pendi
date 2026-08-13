import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { zod4 } from 'sveltekit-superforms/adapters';
import {
	TrackerForm,
	foldKeepsUnit,
	trackerCreatePayload,
	trackerFormDefaults,
	trackerFormError,
	trackerFormSeed,
	trackerUpdatePayload,
	type TrackerFormData
} from './tracker-form.js';
import {
	CreateTrackerRequest,
	TrackerAggregate,
	TrackerSignalSpec,
	UpdateTrackerRequest
} from '@pendi/types';

const SIGNAL: TrackerSignalSpec = { system: 'plan', metric: 'personalMin', aggregate: 'sum' };

/** A filled-in, valid form; each test perturbs one field. */
function form(over: Partial<TrackerFormData> = {}): TrackerFormData {
	return { ...trackerFormSeed({ name: 'Water', source: 'manual', unit: 'cups' }), ...over };
}

const issuePaths = (input: unknown) =>
	(TrackerForm.safeParse(input).error?.issues ?? []).map((i) => i.path.join('.'));

// ── The daily goal ──────────────────────────────────────────────────────────
// Four states the form has to keep apart: a goal it was given, a goal of zero,
// a goal the person removed, and no goal at all.
describe('the daily goal', () => {
	it('is what superforms would clear on its own, which is why the form is seeded', () => {
		// Not a preference — a fact about the adapter that the seeding exists to
		// defuse. If this ever stops being `null`, `target` stopped being nullable
		// and "remove my goal" went with it.
		expect(zod4(TrackerForm).defaults.target).toBe(null);
	});

	it('survives an untouched form: opening the editor does not remove a goal', () => {
		const untouched = trackerFormDefaults({ name: 'Water', source: 'manual', target: 8 }).data;
		expect(untouched.target).toBe(8);
		expect(trackerUpdatePayload(untouched).target).toBe(8);
	});

	it('stays absent on an untouched form for a tracker that never had one', () => {
		const untouched = trackerFormDefaults({ name: 'Water', source: 'manual' }).data;
		// `null` removes a goal that is not there, which removes nothing.
		expect(untouched.target).toBe(null);
		expect(trackerCreatePayload(untouched).target).toBeUndefined();
	});

	it('is REMOVED when the field is emptied — not left standing as unchanged', () => {
		// The headline: `undefined` here means "unchanged" under the update's merge
		// semantics, so the old goal used to quietly survive every attempt to
		// delete it.
		expect(trackerUpdatePayload(form({ target: null })).target).toBe(null);
	});

	it('keeps a goal of zero, which is a goal and not an empty field', () => {
		// An abstinence goal ("none today"). It is stored, it travels to a
		// comparison, and it blocks that comparison's shared default — none of
		// which happens if the form reads it as "nothing entered".
		expect(trackerUpdatePayload(form({ target: 0 })).target).toBe(0);
		expect(trackerCreatePayload(form({ target: 0 })).target).toBe(0);
	});

	it('rejects a negative instead of clamping it to an abstinence goal', () => {
		expect(issuePaths(form({ target: -2 }))).toContain('target');
		// And the payload builder does not "help": a `-2` that reached it stays
		// `-2` for the validator to refuse. `Math.max(0, …)` here would turn a
		// typo into a goal of zero AND into a refusal of the group's default.
		expect(trackerUpdatePayload(form({ target: -2 })).target).toBe(-2);
		expect(trackerCreatePayload(form({ target: -2 })).target).toBe(-2);
	});

	it('accepts a plain number', () => {
		expect(issuePaths(form({ target: 8 }))).toEqual([]);
		expect(trackerUpdatePayload(form({ target: 8 })).target).toBe(8);
	});

	it('says why a negative is wrong in words, including the blank/zero choice', () => {
		const msg = TrackerForm.safeParse(form({ target: -2 }), { error: trackerFormError }).error
			?.issues[0].message;
		expect(msg).toMatch(/less than zero/);
		expect(msg).toMatch(/blank/);
		expect(msg).toMatch(/0/);
		// And it renames nothing it doesn't own.
		expect(
			TrackerForm.safeParse(form({ name: 'x'.repeat(81) }), { error: trackerFormError }).error
				?.issues[0].message
		).not.toMatch(/daily goal/i);
	});
});

// ── The name ────────────────────────────────────────────────────────────────
describe('the name', () => {
	it('rejects blank and whitespace-only rather than inventing one', () => {
		expect(issuePaths(form({ name: '' }))).toContain('name');
		expect(issuePaths(form({ name: '   ' }))).toContain('name');
	});

	it('rejects a name past the length the server enforces', () => {
		expect(issuePaths(form({ name: 'x'.repeat(81) }))).toContain('name');
		expect(issuePaths(form({ name: 'x'.repeat(80) }))).toEqual([]);
	});

	it('says the same thing once, whether the box is empty or full of spaces', () => {
		const msg = (name: string) =>
			(TrackerForm.safeParse(form({ name }), { error: trackerFormError }).error?.issues ?? []).map(
				(i) => i.message
			);
		// Two stacked sentences about one empty box is a worse answer than either.
		expect(msg('')).toEqual(msg('   '));
		expect(msg('')).toHaveLength(1);
		expect(msg('')[0]).toMatch(/Give it a name/);
	});

	it('trims but never substitutes', () => {
		expect(trackerCreatePayload(form({ name: '  Water  ' })).name).toBe('Water');
		// A blank that somehow reaches the builder stays blank; the form's job is
		// to say so, not to name somebody's tracker for them.
		expect(trackerCreatePayload(form({ name: '   ' })).name).toBe('');
	});
});

// ── The ambient signal ──────────────────────────────────────────────────────
describe('the ambient signal', () => {
	it('is required for a derived tracker', () => {
		expect(issuePaths(form({ source: 'derived', signal: undefined }))).toContain('signal');
	});

	it('is satisfied once the picker resolves to one', () => {
		expect(issuePaths(form({ source: 'derived', signal: SIGNAL }))).toEqual([]);
	});

	it('is irrelevant to a self-logged or external tracker', () => {
		expect(issuePaths(form({ source: 'manual', signal: undefined }))).toEqual([]);
		expect(issuePaths(form({ source: 'external', signal: undefined }))).toEqual([]);
	});

	it('only travels on a derived tracker', () => {
		expect(trackerCreatePayload(form({ source: 'derived', signal: SIGNAL })).signal).toEqual(
			SIGNAL
		);
		expect(trackerCreatePayload(form({ source: 'manual', signal: SIGNAL })).signal).toBeUndefined();
	});

	// ── and dropping it ───────────────────────────────────────────────────────
	//
	// "Stop deriving this — I'll log it myself" is a whole sentence somebody says
	// by moving one radio, and it had no way to travel: the payload spread
	// `signal: undefined`, `JSON.stringify` dropped the key on its way out of the
	// browser, and the server read the silence as "I didn't touch this". The
	// tracker went on holding a live description of an ambient signal its owner
	// had walked away from — and on a derived tracker the spec IS the series, so
	// nothing about the switch appeared to take.

	it('is what the form must NOT default on its own, which is why it takes the create shape', () => {
		// The trap, stated from both ends. Superforms defaults every nullable
		// field to `null`, so a form built on the bare update schema would submit
		// a removal for a spec nobody touched — and a spec is not a caption, it is
		// the whole series. `TrackerForm` therefore keeps the create side's
		// `.optional()` and converts once, on the way out.
		expect(zod4(UpdateTrackerRequest).defaults.signal).toBe(null);
		expect(zod4(TrackerForm).defaults.signal).toBeUndefined();
	});

	it('survives an untouched form: opening the editor does not stop a tracker deriving', () => {
		const untouched = trackerFormDefaults({
			name: 'Anime',
			source: 'derived',
			signal: SIGNAL
		}).data;
		expect(untouched.signal).toEqual(SIGNAL);
		expect(trackerUpdatePayload(untouched, 'episodes').signal).toEqual(SIGNAL);
	});

	it('is REMOVED when the tracker switches to self-logged — not left standing', () => {
		// The headline. `undefined` means "unchanged" under the update's merge
		// semantics, so the old spec used to survive every attempt to leave it.
		expect(trackerUpdatePayload(form({ source: 'manual', signal: undefined })).signal).toBeNull();
		// Even with the chips still filled in, which is the real gesture: the
		// picker keeps its state while you flip between surfaces, so the source is
		// the only thing that says whether the spec is wanted.
		expect(trackerUpdatePayload(form({ source: 'manual', signal: SIGNAL })).signal).toBeNull();
		expect(trackerUpdatePayload(form({ source: 'external', signal: SIGNAL })).signal).toBeNull();
	});

	it('replaces the spec with the one the picker resolved to', () => {
		expect(trackerUpdatePayload(form({ source: 'derived', signal: SIGNAL }), 'min').signal).toEqual(
			SIGNAL
		);
	});

	it('stays merely ABSENT on a create, where there is nothing to remove', () => {
		// A null on the create door is a caller confused about which door they are
		// at — `CreateTrackerRequest.signal` is not nullable.
		expect(trackerCreatePayload(form({ source: 'manual', signal: SIGNAL })).signal).toBeUndefined();
		expect(CreateTrackerRequest.safeParse({ name: 'Anime', signal: null }).success).toBe(false);
	});

	it('sends a clear the request type carries, all the way to the wire shape', () => {
		// `null` is only a removal if the DTO admits it, and only survives the trip
		// if the key is really there — `JSON.stringify` drops an `undefined` and
		// the server would keep the spec. This is also the contract the optimistic
		// cache reads on the other side of the call (`applyTrackerPatch` in
		// @pendi/app-core deletes the key on a null).
		const parsed = UpdateTrackerRequest.parse(
			trackerUpdatePayload(form({ source: 'manual', signal: SIGNAL }))
		);
		expect(parsed.signal).toBeNull();
		expect('signal' in parsed).toBe(true);
		expect(JSON.parse(JSON.stringify(parsed))).toHaveProperty('signal', null);
	});

	it('drops the spec, the unit and the goal together when a tracker stops deriving', () => {
		// The whole gesture on one wire: an ambient tracker turned self-logged
		// with an empty unit box and an empty goal box. Three nullable fields, one
		// save — and the `source` that explains all three travelling beside them,
		// because nothing infers any of it from anything else.
		const patch = trackerUpdatePayload(
			form({ source: 'manual', signal: SIGNAL, unit: '', target: null })
		);
		expect(patch.source).toBe('manual');
		expect(patch.signal).toBeNull();
		expect(patch.unit).toBeNull();
		expect(patch.target).toBeNull();
		expect(UpdateTrackerRequest.safeParse(patch).success).toBe(true);
	});
});

// ── The unit ────────────────────────────────────────────────────────────────
//
// Not a caption. `sameUnit` matches a comparison's members by it, so a word left
// standing after somebody emptied the box changes who is measured against whose
// goal: a tracker that explicitly names a DIFFERENT unit from the comparison's
// gets no shared default (`memberCriterion` rule 3), while one that names
// nothing is compatible with everybody.
describe('the unit', () => {
	it('is the typed one for a self-logged tracker, trimmed, and absent when blank', () => {
		expect(trackerCreatePayload(form({ source: 'manual', unit: '  cups ' })).unit).toBe('cups');
		expect(trackerCreatePayload(form({ source: 'manual', unit: '   ' })).unit).toBeUndefined();
	});

	it("is the catalog signal's own for an ambient tracker", () => {
		const data = form({ source: 'derived', signal: SIGNAL, unit: 'cups' });
		expect(trackerCreatePayload(data, 'min').unit).toBe('min');
		// A signal with no unit of its own leaves the tracker with none, and the
		// form must not fall back to the one typed for some other surface. (The
		// other way a signal's unit stops applying is the fold — see below.)
		expect(trackerCreatePayload(data, '').unit).toBeUndefined();
	});

	it('survives an untouched form: opening the editor does not remove a unit', () => {
		const untouched = trackerFormDefaults({ name: 'Water', source: 'manual', unit: 'cups' }).data;
		expect(untouched.unit).toBe('cups');
		expect(trackerUpdatePayload(untouched).unit).toBe('cups');
	});

	it('is REMOVED when the box is emptied — not left standing as unchanged', () => {
		// The headline: `undefined` means "unchanged" under the update's merge
		// semantics, so the old word used to survive every attempt to delete it.
		expect(trackerUpdatePayload(form({ source: 'manual', unit: '' })).unit).toBeNull();
		expect(trackerUpdatePayload(form({ source: 'manual', unit: '   ' })).unit).toBeNull();
	});

	it('is REMOVED when the tracker switches to a signal that has no unit of its own', () => {
		// Same statement, different gesture: the numbers stop being counted in the
		// thing the old word named, so the word has to go with them.
		const data = form({ source: 'derived', signal: SIGNAL, unit: 'cups' });
		expect(trackerUpdatePayload(data).unit).toBeNull();
		expect(trackerUpdatePayload(data, '').unit).toBeNull();
	});

	it('replaces it with a typed one, and with the signal’s own', () => {
		expect(trackerUpdatePayload(form({ source: 'manual', unit: ' litres ' })).unit).toBe('litres');
		expect(
			trackerUpdatePayload(form({ source: 'derived', signal: SIGNAL, unit: 'cups' }), 'min').unit
		).toBe('min');
	});

	it('stays merely ABSENT on a create, where there is nothing to remove', () => {
		// A null on the create door is a caller confused about which door they are
		// at — `CreateTrackerRequest.unit` is not nullable.
		expect(trackerCreatePayload(form({ source: 'manual', unit: '' })).unit).toBeUndefined();
		expect(CreateTrackerRequest.safeParse({ name: 'Water', unit: null }).success).toBe(false);
	});

	it('sends a clear the request type carries, all the way to the wire shape', () => {
		// `null` is only a removal if the DTO admits it. This is also the contract
		// the optimistic cache reads on the other side of the request
		// (`applyTrackerPatch` in @pendi/app-core deletes the key on a null).
		const parsed = UpdateTrackerRequest.parse(
			trackerUpdatePayload(form({ source: 'manual', unit: '' }))
		);
		expect(parsed.unit).toBeNull();
		expect('unit' in parsed).toBe(true);
	});

	it('clears the goal and the unit together when both are emptied', () => {
		// The two nullable fields of one form, and they travel as a pair: a unit
		// and a goal only mean anything together (12 is not a goal, 12 cups is).
		const patch = trackerUpdatePayload(form({ source: 'manual', unit: '', target: null }));
		expect(patch.unit).toBeNull();
		expect(patch.target).toBeNull();
		expect(UpdateTrackerRequest.safeParse(patch).success).toBe(true);
	});
});

// ── The fold ────────────────────────────────────────────────────────────────
//
// An ambient tracker stores what the FOLD produced, not what one source counts,
// so the signal's own unit only survives the folds that leave the quantity
// alone. Every case here turns on the SPEC's `aggregate` — the one the editor
// saves and a reader reads back — and never on the picker's chips, which is the
// half that used to be missing: the editor knew not to LABEL a "How many" in
// minutes and saved it in minutes anyway.
describe('a fold that changes what the number means', () => {
	/** An ambient tracker under one fold, with a stale 'cups' left in the box. */
	const folded = (aggregate: TrackerAggregate) =>
		form({ source: 'derived', signal: { ...SIGNAL, aggregate }, unit: 'cups' });

	it('keeps the signal’s unit for the folds that only combine the numbers', () => {
		// A total of minutes is minutes, and so is the biggest of them.
		expect(trackerCreatePayload(folded('sum'), 'min').unit).toBe('min');
		expect(trackerCreatePayload(folded('max'), 'min').unit).toBe('min');
	});

	it('drops it for the folds that produce a different quantity', () => {
		// "Did any" is a 0/1 flag counted in nothing at all; "How many" counts
		// SOURCES, and three shows are not three minutes.
		expect(trackerCreatePayload(folded('any'), 'min').unit).toBeUndefined();
		expect(trackerCreatePayload(folded('distinct'), 'min').unit).toBeUndefined();
	});

	it('never falls back to a unit typed for another surface', () => {
		// 'cups' is sitting in the form because somebody typed it while the tracker
		// was self-logged. Dropping the signal's word must not resurrect that one.
		expect(trackerCreatePayload(folded('distinct'), 'min').unit).not.toBe('cups');
		expect(trackerUpdatePayload(folded('distinct'), 'min').unit).not.toBe('cups');
	});

	it('REMOVES the old word on an update rather than leaving it standing', () => {
		// The gesture is "I switched this tracker to How many". Under the update's
		// merge semantics an `undefined` reads as "I didn't touch this", so the old
		// word would go on standing beside a count of shows — and `sameUnit` would
		// go on excluding this tracker from the shared goal of every comparison
		// that counts minutes.
		expect(trackerUpdatePayload(folded('any'), 'min').unit).toBeNull();
		expect(trackerUpdatePayload(folded('distinct'), 'min').unit).toBeNull();
		expect(trackerUpdatePayload(folded('max'), 'min').unit).toBe('min');
	});

	it('is the fold’s doing alone, never the number of sources’', () => {
		// `foldSeries` takes its single-source fast path only for `sum`, so a group
		// that happens to hold one member still yields 0/1 under "Did any". The
		// editor's own chips already refuse to fold a lone ref; the payload does
		// not get to assume that, because it is handed a spec and not a picker.
		const lone: TrackerSignalSpec = { ...SIGNAL, aggregate: 'any', groupId: 'g1' };
		expect(trackerCreatePayload(form({ source: 'derived', signal: lone }), 'min').unit).toBe(
			undefined
		);
	});

	it('has an answer for every fold the type admits', () => {
		// Driven off the enum, so a fifth fold fails HERE rather than quietly
		// inheriting whichever answer it happens to land on. (It also stops
		// compiling — `foldKeepsUnit` is a switch with no `default` — which is the
		// other half of the same guard, and the half `tsc` can enforce.)
		const expected: Record<TrackerAggregate, boolean> = {
			sum: true,
			max: true,
			any: false,
			distinct: false
		};
		expect(Object.keys(expected).sort()).toEqual([...TrackerAggregate.options].sort());
		for (const fold of TrackerAggregate.options) expect(foldKeepsUnit(fold)).toBe(expected[fold]);
	});

	it('is spelled once — the editor’s label asks the predicate, not the fold names', () => {
		// A scan rather than a behaviour, for the same reason the todo editor scans
		// its own source: this package has no component-rendering harness (every
		// test here is pure logic, no DOM), and the way this regresses is somebody
		// re-inlining the list of unit-changing folds beside the label. That
		// duplicate spelling is exactly how the label and the SAVED unit came to
		// disagree — the editor already refused to print "min" over a "How many"
		// while sending "min" to the server.
		const src = readFileSync('src/lib/impl/heatmap/config.svelte', 'utf8');
		expect(src).toMatch(/foldKeepsUnit\(effectiveFold\)/);
		expect(src).not.toMatch(/===\s*'(any|distinct)'/);
	});

	it('reads an absent fold as the schema’s own default, which is a plain total', () => {
		// Not a guess about a missing field — the schema fills it in with `sum`,
		// and this is the assertion that keeps the two readings the same one.
		expect(TrackerSignalSpec.parse({ system: 'plan', metric: 'personalMin' }).aggregate).toBe(
			'sum'
		);
		expect(foldKeepsUnit(undefined)).toBe(true);
	});
});
