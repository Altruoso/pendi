import { describe, expect, it } from 'vitest';
import {
	ACT1_FIELDS,
	ACT1_STEPS,
	WIZARD_START,
	finishStop,
	subFor
} from './onboarding-wizard-nav.js';

/**
 * The failure these cover, in one line: the wizard's own Finish submitted a form
 * whose `onUpdate` returns on `!f.valid`, from an act that renders no fields —
 * so an invalid answer four screens back produced a button that did nothing and
 * said nothing.
 *
 * What can be tested here is the DECISION: given what came back invalid, which
 * screen owns it. The wiring — Finish calling this, the sentence appearing, the
 * act changing — lives in markup, and this package's vitest mounts nothing, so
 * that half is stated in the component's comments rather than pretended at with
 * a test that cannot fail.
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

describe('finishStop', () => {
	it('sends a too-long bio to the screen that renders it, not to the start', () => {
		// The reachable case: `bio` is act 1's LAST screen and is not one of the
		// fields Continue gates on, so nothing before act 4 ever looks at it.
		expect(finishStop({ bio: ['Too big: expected string to have <=500 characters'] }, ACT_COUNT)) //
			.toEqual({ act: 1, sub: SCREEN.extras });
	});

	it('sends each act-1 field to its own micro-step', () => {
		expect(finishStop({ name: ['Fill this in.'] }, ACT_COUNT)).toEqual({
			act: 1,
			sub: SCREEN.name
		});
		expect(finishStop({ wake: ['HH:MM'] }, ACT_COUNT)).toEqual({ act: 1, sub: SCREEN.rhythm });
		expect(finishStop({ sex: ['Fill this in.'] }, ACT_COUNT)).toEqual({
			act: 1,
			sub: SCREEN.birth
		});
		expect(finishStop({ location: { label: ['Fill this in.'] } }, ACT_COUNT)).toEqual({
			act: 1,
			sub: SCREEN.location
		});
		expect(finishStop({ cycle: { avgCycleLength: ['Too big'] } }, ACT_COUNT)).toEqual({
			act: 1,
			sub: SCREEN.extras
		});
	});

	it('sends `age` to the birth screen, the only place it can be repaired', () => {
		// Nothing asks for an age: it is derived from the date of birth by the
		// field itself while that screen is mounted. Any other screen would be a
		// dead end wearing a message.
		expect(finishStop({ age: ['Too small: expected number to be >=13'] }, ACT_COUNT)).toEqual({
			act: 1,
			sub: SCREEN.birth
		});
	});

	it('sends what you do to act 2 and what you have to act 3', () => {
		expect(finishStop({ commitments: [{ label: ['Fill this in.'] }] }, ACT_COUNT)).toEqual({
			act: 2,
			sub: 1
		});
		expect(finishStop({ goals: [{ durationMin: ['Whole numbers only.'] }] }, ACT_COUNT)).toEqual({
			act: 2,
			sub: 1
		});
		expect(finishStop({ amenities: { _errors: ['Too many'] } }, ACT_COUNT)).toEqual({
			act: 3,
			sub: 1
		});
	});

	it('picks the earliest screen when several are wrong, so the walk is forward', () => {
		const acrossActs = { bio: ['Too long'], commitments: [{ label: ['Fill this in.'] }] };
		expect(finishStop(acrossActs, ACT_COUNT)).toEqual({ act: 1, sub: SCREEN.extras });
		const acrossScreens = { location: { label: ['Fill this in.'] }, name: ['Fill this in.'] };
		expect(finishStop(acrossScreens, ACT_COUNT)).toEqual({ act: 1, sub: SCREEN.name });
		const acrossLaterActs = { amenities: { _errors: ['Too many'] }, goals: [{ label: ['x'] }] };
		expect(finishStop(acrossLaterActs, ACT_COUNT)).toEqual({ act: 2, sub: 1 });
	});

	it('never sends anyone to the preview act, whatever the act count', () => {
		// The act it would otherwise name is the one with no fields on it — the
		// dead end this whole module exists to avoid.
		expect(finishStop({ amenities: { _errors: ['Too many'] } }, 3)).toEqual({ act: 2, sub: 1 });
		expect(finishStop({ commitments: [{ label: ['x'] }] }, 2)).toEqual({ act: 1, sub: 1 });
		expect(finishStop({ goals: [{ label: ['x'] }] }, 1)).toEqual({ act: 1, sub: 1 });
	});

	it('falls back to the start for a field no screen asks about', () => {
		// Breaks, quotas and Pendi's own read of the user are all set elsewhere in
		// the app. There is no screen that would paint them, so the sentence the
		// caller shows is what stops the refusal being silent — and the start is
		// where the answers that CAN be fixed are.
		expect(finishStop({ essentials: { breaks: [{ label: ['Fill this in.'] }] } }, ACT_COUNT)) //
			.toEqual(WIZARD_START);
		expect(finishStop({ quotas: { sleepMin: ['Too small'] } }, ACT_COUNT)).toEqual(WIZARD_START);
		expect(finishStop({ _errors: ['Invalid input'] }, ACT_COUNT)).toEqual(WIZARD_START);
	});

	it('falls back to the start when there is nothing to point at', () => {
		expect(finishStop({}, ACT_COUNT)).toEqual(WIZARD_START);
		expect(finishStop(undefined, ACT_COUNT)).toEqual(WIZARD_START);
		// An error store that has been emptied rather than deleted: superforms
		// leaves the key with no messages under it, which is not a failure.
		expect(finishStop({ bio: [] }, ACT_COUNT)).toEqual(WIZARD_START);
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
