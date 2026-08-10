import { describe, expect, it } from 'vitest';
import {
	CreateTimeSliceRequest,
	TimeSliceTarget,
	UpdateTimeSliceRequest,
	type NatureTag,
	type Weekday
} from '@pendi/types';
import {
	MinutesPerDayField,
	SliceLabelField,
	sliceBody,
	sliceDays,
	sliceTarget,
	type SliceDraft
} from './time-slice-payload.js';

/** Zod's own words, which this field may never show a person. */
const STOCK_ZOD = /^Too (big|small)\b|^Invalid input\b/i;

/** The sentence the field answers `v` with, or `''` if it accepted it. */
function refusal(v: unknown): string {
	const r = MinutesPerDayField.safeParse(v);
	return r.success ? '' : (r.error.issues[0]?.message ?? '');
}

const draft = (over: Partial<SliceDraft> = {}): SliceDraft => ({
	inside: 'commitment:work',
	for: 'open',
	label: 'Marketing',
	project: 'project:site',
	minutesPerDay: 120,
	days: [],
	natures: ['obligation'] as NatureTag[],
	...over
});

describe('sliceTarget', () => {
	it('builds the `open` arm from the name', () => {
		expect(sliceTarget(draft())).toEqual({ kind: 'open', label: 'Marketing' });
	});

	it('builds the `project` arm from the id, and never carries the name along', () => {
		// The two arms are exclusive: a project target's name is the project's, and
		// smuggling the open label into it would be a second name for one thing.
		expect(sliceTarget(draft({ for: 'project' }))).toEqual({
			kind: 'project',
			id: 'project:site'
		});
	});

	it('trims the name, because `TimeSliceTarget` requires a real one', () => {
		expect(sliceTarget(draft({ label: '  Marketing  ' }))).toEqual({
			kind: 'open',
			label: 'Marketing'
		});
	});

	it('does not let a whitespace-only name pass as a name', () => {
		// "   " satisfies a truthiness check on the way in and fails `.min(1)` on
		// the way out — a server refusal for something the form could see. The
		// form's own schema trims before it asks, so this is the floor under it.
		expect(sliceTarget(draft({ label: '   ' }))).toEqual({ kind: 'open', label: '' });
		expect(CreateTimeSliceRequest.safeParse(sliceBody(draft({ label: '   ' }))).success).toBe(
			false
		);
	});
});

describe('sliceDays', () => {
	it('sends the picked days on either call', () => {
		const days = ['MO', 'WE'] as Weekday[];
		expect(sliceDays(days, false)).toEqual(['MO', 'WE']);
		expect(sliceDays(days, true)).toEqual(['MO', 'WE']);
	});

	it('leaves `days` unset on CREATE, so the row keeps following the commitment', () => {
		expect(sliceDays([], false)).toBeUndefined();
	});

	/**
	 * On an existing row, "nothing picked" has to travel as an explicit `null`.
	 * `undefined` does not survive JSON, so the stored narrowing would outlive the
	 * person who cleared it — the same gesture producing a following row on create
	 * and a frozen one on edit.
	 */
	it('clears `days` with an explicit null on EDIT', () => {
		const out = sliceDays([], true);
		expect(out).toBeNull();
		expect(out).not.toBeUndefined();
	});

	it('copies rather than aliasing the form’s own array', () => {
		const days: Weekday[] = ['MO'];
		const out = sliceDays(days, false);
		days.push('TU');
		expect(out).toEqual(['MO']);
	});
});

describe('sliceBody', () => {
	it('carries the tags for an `open` split, which has nothing to inherit from', () => {
		expect(sliceBody(draft({ natures: ['personal', 'leisure'] as NatureTag[] })).natures).toEqual([
			'personal',
			'leisure'
		]);
	});

	/**
	 * Sent even when EMPTY. Gating on `natures.length` made unticking every tag
	 * unsaveable: the key dropped out, the merge kept the old set, and the
	 * clearing gesture did nothing at all.
	 */
	it('sends an empty tag list rather than dropping the key', () => {
		const body = sliceBody(draft({ natures: [] }));
		expect('natures' in body).toBe(true);
		expect(body.natures).toEqual([]);
	});

	/**
	 * A project keeps the register declared ON the project. Sending tags here
	 * would silently override it with whatever the chips happened to be showing.
	 */
	it('sends no tags at all for a project split', () => {
		const body = sliceBody(draft({ for: 'project', natures: ['personal'] as NatureTag[] }));
		expect('natures' in body).toBe(false);
	});

	it('assembles into something CreateTimeSliceRequest accepts', () => {
		const days = sliceDays(['MO'] as Weekday[], false);
		const parsed = CreateTimeSliceRequest.safeParse({
			...sliceBody(draft()),
			...(days ? { days } : {})
		});
		expect(parsed.success).toBe(true);
	});

	it('assembles into an update patch whose cleared days survive as null', () => {
		const days = sliceDays([], true);
		const parsed = UpdateTimeSliceRequest.parse({
			...sliceBody(draft({ for: 'project' })),
			...(days !== undefined ? { days } : {})
		});
		expect(parsed.days).toBeNull();
		expect(parsed.target).toEqual({ kind: 'project', id: 'project:site' });
	});
});

/**
 * The length field, and the sentences it refuses with.
 *
 * `DurationField` is a `Stepper`, which commits what is typed UNCLAMPED and
 * clamps only on blur — so `37.5` or `9999` answered with Enter (implicit
 * submit, no blur) is what reaches this schema. Zod's own text for those is not
 * something to hand a person mid-form.
 */
describe('MinutesPerDayField', () => {
	it('accepts the lengths a split can honestly have', () => {
		for (const v of [5, 60, 1440]) expect(MinutesPerDayField.safeParse(v).success).toBe(true);
	});

	it('answers a typed-in value longer than a day in its own words', () => {
		const m = refusal(9999);
		expect(m).not.toMatch(STOCK_ZOD);
		expect(m).toMatch(/24 hours/i);
	});

	it('answers a fractional value in its own words', () => {
		const m = refusal(37.5);
		expect(m).not.toMatch(STOCK_ZOD);
		expect(m).toMatch(/whole minutes/i);
	});

	it('answers a value below the bound in its own words', () => {
		const m = refusal(1);
		expect(m).not.toMatch(STOCK_ZOD);
		expect(m).toMatch(/five minutes/i);
	});

	it('answers a blank or unreadable field in its own words', () => {
		// `1e999` is not a hypothetical: `Number('1e999')` is `Infinity`, which the
		// stepper commits happily and zod calls "expected number, received number".
		for (const v of [undefined, Number('1e999')]) {
			const m = refusal(v);
			expect(m).not.toMatch(STOCK_ZOD);
			expect(m).toMatch(/how long/i);
		}
	});

	it('draws its bounds where `TimeSlice` draws them, not somewhere kinder', () => {
		// A field that refuses at a number the server accepts is its own kind of
		// lie; one that accepts what the server refuses spends a round trip saying
		// so. `minutesPerDay` is the only number in the body, so the parity is
		// checked through the assembled request itself.
		for (const v of [4, 5, 1440, 1441, 60.5]) {
			const parsed = CreateTimeSliceRequest.safeParse(sliceBody(draft({ minutesPerDay: v })));
			expect(MinutesPerDayField.safeParse(v).success).toBe(parsed.success);
		}
	});
});

/**
 * The name on an `open` split, whose ceiling is READ off the union arm that
 * carries it rather than restated in the form. The number is not written in this
 * file either — a test that hardcoded it would be one more copy of the thing the
 * field exists to stop copying.
 */
describe('SliceLabelField', () => {
	/** The open arm's own ceiling, found the way the field finds it. */
	const MAX =
		TimeSliceTarget.options.find(
			(o): o is (typeof TimeSliceTarget.options)[0] => o.shape.kind.value === 'open'
		)?.shape.label.maxLength ?? 0;

	const refuse = (v: unknown) => {
		const r = SliceLabelField.safeParse(v);
		return r.success ? '' : (r.error.issues[0]?.message ?? '');
	};

	it('finds the open arm at all, so the ceiling is real and not a silent zero', () => {
		expect(MAX).toBeGreaterThan(0);
	});

	it('bounds the name where `TimeSliceTarget` bounds it', () => {
		expect(SliceLabelField.safeParse('a'.repeat(MAX)).success).toBe(true);
		expect(SliceLabelField.safeParse('a'.repeat(MAX + 1)).success).toBe(false);
		// The same edge, through the assembled request: the form and the wire must
		// refuse the same name, or one of them is spending a round trip to say so.
		const viaWire = (n: string) =>
			CreateTimeSliceRequest.safeParse(sliceBody(draft({ label: n }))).success;
		expect(viaWire('a'.repeat(MAX))).toBe(true);
		expect(viaWire('a'.repeat(MAX + 1))).toBe(false);
	});

	it('names the field and the ceiling instead of showing zod’s words', () => {
		const m = refuse('a'.repeat(MAX + 1));
		expect(m).toBe(`That name is a little long — ${MAX} characters or fewer.`);
		expect(m).not.toMatch(STOCK_ZOD);
	});

	/**
	 * Emptiness is deliberately NOT this field's question. A `project` split has
	 * no name of its own, so "required" is asked by the form's `superRefine`,
	 * which is the only place that knows which arm is selected.
	 */
	it('accepts an empty name, leaving "required" to the form that knows the arm', () => {
		expect(SliceLabelField.safeParse('').success).toBe(true);
		expect(SliceLabelField.parse('  Marketing  ')).toBe('Marketing');
	});
});
