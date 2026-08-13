import { describe, expect, it } from 'vitest';
import type { OnboardingProfile } from '@pendi/types';
import {
	ACT1_FIELDS,
	ACT1_REQUIRED,
	ACT1_STEPS,
	WIZARD_START,
	finishRefusal,
	missingAnswer,
	missingAnswerOn,
	subFor
} from './onboarding-wizard-nav.js';

/**
 * The failure these cover, in one line: the wizard's own Finish submitted a form
 * whose `onUpdate` returns on `!f.valid`, from an act that renders no fields —
 * so an invalid answer four screens back produced a button that did nothing and
 * said nothing.
 *
 * What can be tested here is the DECISION: whether Finish may submit at all, and
 * given what came back wrong, which screen owns it. The wiring — Finish calling
 * this, the sentence appearing, the act changing — lives in markup, and this
 * package's vitest mounts nothing, so that half is stated in the component's
 * comments rather than pretended at with a test that cannot fail.
 *
 * `ACT_COUNT` is what both shells pass. The last act is the sample-day preview.
 */
const ACT_COUNT = 4;

/** The act-1 micro-step numbers the wizard renders, by name, so a test says
 *  which SCREEN it means rather than an index. */
const SCREEN = {
	name: 1,
	rhythm: 2,
	birth: 3,
	location: 4,
	extras: 5
} as const;

/** A profile that answers everything act 1 insists on beyond the schema, so a
 *  test about routing is only ever about routing. */
const ANSWERED: Partial<OnboardingProfile> = { dob: '2000-01-01' };

/** A refused Finish: the form did not validate, and every extra question is
 *  answered unless a test says otherwise. */
const refuse = (errors: unknown, actCount = ACT_COUNT, data = ANSWERED) =>
	finishRefusal({ valid: false, errors, data, actCount });

/** Where a refusal puts the person. */
const stopOf = (errors: unknown, actCount = ACT_COUNT, data = ANSWERED) =>
	refuse(errors, actCount, data)?.stop;

describe('finishRefusal — where a refusal puts the person', () => {
	it('sends a too-long bio to the screen that renders it, not to the start', () => {
		// The reachable case: `bio` is act 1's LAST screen and is not one of the
		// fields Continue gates on, so nothing before act 4 ever looks at it.
		expect(stopOf({ bio: ['Too big: expected string to have <=500 characters'] })) //
			.toEqual({ act: 1, sub: SCREEN.extras });
	});

	it('sends each act-1 field to its own micro-step', () => {
		expect(stopOf({ name: ['Fill this in.'] })).toEqual({ act: 1, sub: SCREEN.name });
		expect(stopOf({ wake: ['HH:MM'] })).toEqual({ act: 1, sub: SCREEN.rhythm });
		expect(stopOf({ sex: ['Fill this in.'] })).toEqual({ act: 1, sub: SCREEN.birth });
		expect(stopOf({ location: { label: ['Fill this in.'] } })).toEqual({
			act: 1,
			sub: SCREEN.location
		});
		expect(stopOf({ cycle: { avgCycleLength: ['Too big'] } })).toEqual({
			act: 1,
			sub: SCREEN.extras
		});
	});

	it('sends `age` to the birth screen, the only place it can be repaired', () => {
		// Nothing asks for an age: it is derived from the date of birth by the
		// field itself while that screen is mounted. Any other screen would be a
		// dead end wearing a message.
		expect(stopOf({ age: ['Too small: expected number to be >=13'] })).toEqual({
			act: 1,
			sub: SCREEN.birth
		});
	});

	it('sends what you do to act 2 and what you have to act 3', () => {
		expect(stopOf({ commitments: [{ label: ['Fill this in.'] }] })).toEqual({ act: 2, sub: 1 });
		expect(stopOf({ goals: [{ durationMin: ['Whole numbers only.'] }] })).toEqual({
			act: 2,
			sub: 1
		});
		expect(stopOf({ amenities: { _errors: ['Too many'] } })).toEqual({ act: 3, sub: 1 });
	});

	it('picks the earliest screen when several are wrong, so the walk is forward', () => {
		const acrossActs = { bio: ['Too long'], commitments: [{ label: ['Fill this in.'] }] };
		expect(stopOf(acrossActs)).toEqual({ act: 1, sub: SCREEN.extras });
		const acrossScreens = { location: { label: ['Fill this in.'] }, name: ['Fill this in.'] };
		expect(stopOf(acrossScreens)).toEqual({ act: 1, sub: SCREEN.name });
		const acrossLaterActs = { amenities: { _errors: ['Too many'] }, goals: [{ label: ['x'] }] };
		expect(stopOf(acrossLaterActs)).toEqual({ act: 2, sub: 1 });
	});

	it('never sends anyone to the preview act, whatever the act count', () => {
		// The act it would otherwise name is the one with no fields on it — the
		// dead end this whole module exists to avoid.
		expect(stopOf({ amenities: { _errors: ['Too many'] } }, 3)).toEqual({ act: 2, sub: 1 });
		expect(stopOf({ commitments: [{ label: ['x'] }] }, 2)).toEqual({ act: 1, sub: 1 });
		expect(stopOf({ goals: [{ label: ['x'] }] }, 1)).toEqual({ act: 1, sub: 1 });
	});

	it('falls back to the start for a field no screen asks about', () => {
		// Breaks, quotas and Pendi's own read of the user are all set elsewhere in
		// the app. There is no screen that would paint them, so the sentence the
		// caller shows is what stops the refusal being silent — and the start is
		// where the answers that CAN be fixed are.
		expect(stopOf({ essentials: { breaks: [{ label: ['Fill this in.'] }] } })) //
			.toEqual(WIZARD_START);
		expect(stopOf({ quotas: { sleepMin: ['Too small'] } })).toEqual(WIZARD_START);
		expect(stopOf({ _errors: ['Invalid input'] })).toEqual(WIZARD_START);
	});

	it('falls back to the start when a refusal has nothing to point at', () => {
		expect(stopOf({})).toEqual(WIZARD_START);
		expect(stopOf(undefined)).toEqual(WIZARD_START);
		// An error store that has been emptied rather than deleted: superforms
		// leaves the key with no messages under it, which is not a failure.
		expect(stopOf({ bio: [] })).toEqual(WIZARD_START);
	});
});

describe('finishRefusal — whether Finish may submit at all', () => {
	it('lets a valid form through only when act 1 has its answers too', () => {
		expect(finishRefusal({ valid: true, errors: {}, data: ANSWERED, actCount: ACT_COUNT })) //
			.toBeNull();
	});

	it('refuses a schema-valid profile that never answered a question act 1 asks', () => {
		// `dob` is optional on `OnboardingProfile` for the profiles that predate it,
		// so nothing in the schema refuses an empty picker. Continue does. If Finish
		// did not, the two gates in front of one save would disagree about what a
		// finished profile is — and act 1's gate only runs for someone who walked
		// through act 1, which `initialAct` is allowed to skip.
		const refusal = finishRefusal({ valid: true, errors: {}, data: {}, actCount: ACT_COUNT });
		expect(refusal?.stop).toEqual({ act: 1, sub: SCREEN.birth });
		expect(refusal?.missing?.field).toBe('dob');
		expect(refusal?.missing?.message).toBe('Please enter your date of birth.');
	});

	it('hands back the question to paint, because the schema left no error to show', () => {
		// The caller paints this itself: a whole-form validate has just repainted
		// every field FROM the schema, and the schema has nothing to say here.
		expect(refuse({ bio: ['Too long'] }, ACT_COUNT, {})?.missing?.field).toBe('dob');
		expect(refuse({ bio: ['Too long'] })?.missing).toBeNull();
	});

	it('weighs an unanswered question against an invalid value by screen order', () => {
		// Later than the question: the question wins, because it comes first.
		expect(stopOf({ amenities: { _errors: ['Too many'] } }, ACT_COUNT, {})).toEqual({
			act: 1,
			sub: SCREEN.birth
		});
		// Earlier than the question: the value wins — but the question is still
		// handed back, so its field is painted for when they reach it.
		const earlier = refuse({ name: ['Fill this in.'] }, ACT_COUNT, {});
		expect(earlier?.stop).toEqual({ act: 1, sub: SCREEN.name });
		expect(earlier?.missing?.field).toBe('dob');
	});
});

describe('the questions act 1 asks that the schema will not', () => {
	it('names the first unanswered one, or nothing', () => {
		expect(missingAnswer({})?.field).toBe('dob');
		expect(missingAnswer(ANSWERED)).toBeNull();
	});

	it('asks each one only on the screen that gates it', () => {
		// Continue's per-screen check: the person meets the question where the
		// field is, not at the end of the act.
		expect(missingAnswerOn(SCREEN.birth, {})?.field).toBe('dob');
		expect(missingAnswerOn(SCREEN.name, {})).toBeNull();
		expect(missingAnswerOn(SCREEN.extras, {})).toBeNull();
		expect(missingAnswerOn(SCREEN.birth, ANSWERED)).toBeNull();
		// A `sub` from a resumed draft that no longer exists asks nothing rather
		// than reading past the end of the list.
		expect(missingAnswerOn(99, {})).toBeNull();
	});

	it('only asks for fields act 1 actually gates, so walking it answers them all', () => {
		for (const r of ACT1_REQUIRED) {
			expect(ACT1_FIELDS).toContain(r.field);
		}
	});
});

describe('subFor', () => {
	it('answers with the screen that owns the field, nested paths included', () => {
		expect(subFor('name')).toBe(SCREEN.name);
		expect(subFor('sleep')).toBe(SCREEN.rhythm);
		expect(subFor('dob')).toBe(SCREEN.birth);
		expect(subFor('location.label')).toBe(SCREEN.location);
		expect(subFor('bio')).toBe(SCREEN.extras);
	});

	it('answers with the first screen for a field it does not know', () => {
		// The caller assigns this straight to `sub`, and `ACT1_STEPS[sub - 1]` is
		// read on the very next render: a 0 here would be a crash, not a misroute.
		expect(subFor('essentials')).toBe(1);
	});
});

describe('the act-1 screens', () => {
	it('gates only fields the screen it gates on actually owns', () => {
		for (const step of ACT1_STEPS) {
			for (const gate of step.gates) {
				expect(step.owns as readonly string[]).toContain(gate.split('.')[0]);
			}
		}
	});

	it('gives every field exactly one owning screen', () => {
		const owned = ACT1_STEPS.flatMap((s) => [...s.owns]);
		expect(new Set(owned).size).toBe(owned.length);
	});

	it('gates the required answers, in the order the screens are shown', () => {
		expect([...ACT1_FIELDS]).toEqual(['name', 'wake', 'sleep', 'dob', 'sex', 'location.label']);
		// Which is the order the screens themselves run in — the whole-act safety
		// validate reports the earliest unanswered question, not an arbitrary one.
		const subs = ACT1_FIELDS.map((f) => subFor(f));
		expect(subs).toEqual([...subs].sort((a, b) => a - b));
	});
});
