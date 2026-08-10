import { describe, expect, it } from 'vitest';
import {
	CreateTimeSliceRequest,
	UpdateTimeSliceRequest,
	type NatureTag,
	type Weekday
} from '@pendi/types';
import { sliceBody, sliceDays, sliceTarget, type SliceDraft } from './time-slice-payload.js';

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
