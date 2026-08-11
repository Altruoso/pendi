/**
 * The meetup modal's fields, and the sentences its refusals now carry.
 *
 * Bound straight to `ProposeMeetupRequest`, this form answered a cleared date
 * with "Invalid ISO date" and an empty title with "Too small: expected string to
 * have >=1 characters" — the parser talking about itself, on the very surface
 * whose original bug was that clearing the date said nothing at all.
 */
import { describe, expect, it } from 'vitest';
import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
import { ProposeMeetupRequest } from '@pendi/types';
import { tooLong } from '../form-copy.js';
import { MeetupForm, meetupRequestOf, type MeetupFormData } from './meetup-form.js';

/** A form that would send, so each case changes exactly one thing. */
function fields(over: Partial<MeetupFormData> = {}): MeetupFormData {
	return {
		friendUserId: 'user1',
		date: '2026-08-10',
		start: '17:00',
		durationMin: 90,
		title: 'Coffee',
		...over
	};
}

const refusal = (over: Partial<MeetupFormData>, path: string) => {
	const checked = meetupRequestOf(fields(over));
	return checked.ok ? null : checked.issues.find((i) => i.path.join('.') === path)?.message;
};

describe('meetupRequestOf', () => {
	it('sends the invite the fields describe', () => {
		const checked = meetupRequestOf(fields());
		expect(checked.ok && checked.request).toEqual({
			friendUserId: 'user1',
			date: '2026-08-10',
			start: '17:00',
			durationMin: 90,
			title: 'Coffee'
		});
	});

	it('trims the title, so a name of nothing but spaces is no name', () => {
		expect(meetupRequestOf(fields({ title: '  Dinner  ' }))).toEqual({
			ok: true,
			request: { ...fields(), title: 'Dinner' }
		});
		expect(refusal({ title: '   ' }, 'title')).toBe('Say what the two of you will do.');
	});

	// ── The headline bug, and the wording it used to answer with ─────────────
	it('says which day is missing rather than "Invalid ISO date"', () => {
		expect(refusal({ date: '' }, 'date')).toBe('Pick a day for it.');
		expect(refusal({ date: '10/08/2026' }, 'date')).toBe('Pick a day for it.');
	});

	it('asks for a start time in words', () => {
		expect(refusal({ start: '' }, 'start')).toBe('A start time, like 17:00.');
		expect(refusal({ start: '25:00' }, 'start')).toBe('A start time, like 17:00.');
	});

	it('says how long a meetup may be rather than counting bounds', () => {
		expect(refusal({ durationMin: 5 }, 'durationMin')).toBe('Give it at least 15 minutes.');
		expect(refusal({ durationMin: 1000 }, 'durationMin')).toBe(
			'Twelve hours is the longest one of these can be.'
		);
	});

	it('says a title is too long in the words every other long name gets', () => {
		// Neither the sentence nor the number is written here. The sentence is the
		// shared one — the point of the assertion is that this surface does NOT
		// have wording of its own — and the ceiling is read off the request, so a
		// title bound that moves on the wire moves this case with it instead of
		// leaving a green test asserting a stale number.
		const max = ProposeMeetupRequest.shape.title.maxLength ?? 0;
		expect(max).toBeGreaterThan(0);
		expect(refusal({ title: 'a'.repeat(max + 1) }, 'title')).toBe(tooLong('name', max));
		// `null` is `refusal`'s "the whole form was accepted", so this pins the
		// boundary itself: the ceiling is inclusive, not off by one.
		expect(refusal({ title: 'a'.repeat(max) }, 'title')).toBeNull();
	});

	it('does not read a fraction as an empty field', () => {
		expect(refusal({ durationMin: 90.5 }, 'durationMin')).toBe('Whole numbers only.');
	});

	it('leaves the duration to the wire default when the field is cleared', () => {
		// `ProposeMeetupRequest.durationMin` defaults to 90 and the assistant's path
		// gets the same 90 by omitting it — the form does not invent a second rule.
		const checked = meetupRequestOf(fields({ durationMin: undefined }));
		expect(checked.ok && checked.request.durationMin).toBe(90);
	});

	it('reports every problem at once, each against its own field', () => {
		const checked = meetupRequestOf(fields({ date: '', title: '', durationMin: 2 }));
		expect(checked.ok).toBe(false);
		expect(new Set(checked.ok ? [] : checked.issues.map((i) => i.path.join('.')))).toEqual(
			new Set(['date', 'title', 'durationMin'])
		);
	});

	it('sends nothing the wire schema would refuse', () => {
		const checked = meetupRequestOf(fields());
		expect(checked.ok && ProposeMeetupRequest.safeParse(checked.request).success).toBe(true);
	});
});

describe('the schema behind the fields', () => {
	// A schema carrying a check has to survive superforms' JSON-Schema
	// introspection, and that failure is a THROW at component setup — invisible
	// to `svelte-check`, and it takes the whole page with it.
	it('survives the superforms adapters the modal hands it to', async () => {
		expect(zod4(MeetupForm).defaults).toBeTruthy();
		const result = await zod4Client(MeetupForm).validate(fields({ date: '' }) as never);
		expect(result.success).toBe(false);
		expect(result.success ? [] : result.issues.map((i) => i.message)).toEqual([
			'Pick a day for it.'
		]);
	});

	it('accepts a form with nothing wrong with it', () => {
		expect(MeetupForm.safeParse(fields()).success).toBe(true);
	});

	it('reports the same issues the assembly does, on the same paths', () => {
		const bad = fields({ date: '', title: '' });
		const parsed = MeetupForm.safeParse(bad);
		const seen = parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.'));
		const checked = meetupRequestOf(bad);
		expect(new Set(seen)).toEqual(
			new Set(checked.ok ? [] : checked.issues.map((i) => i.path.join('.')))
		);
	});
});
