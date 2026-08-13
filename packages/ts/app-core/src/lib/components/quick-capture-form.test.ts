import { describe, expect, it } from 'vitest';
import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
import {
	destinationOf,
	isPast,
	isoFromLocalDateTime,
	QuickCaptureForm,
	type QuickCaptureFormData
} from './quick-capture-form.js';

function fields(over: Partial<QuickCaptureFormData> = {}): QuickCaptureFormData {
	return { kind: 'todo', title: 'Water the plants', remindAt: '', ...over };
}

const issuePaths = (d: QuickCaptureFormData) => {
	const parsed = QuickCaptureForm.safeParse(d);
	return parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.'));
};

describe('isoFromLocalDateTime', () => {
	it('reads a wall-clock field as the wall clock, not as UTC', () => {
		// Whatever zone the machine running this is in, 14:00 local is 14:00 local.
		const iso = isoFromLocalDateTime('2026-08-10T14:00');
		expect(iso).not.toBeNull();
		expect(new Date(iso!).getHours()).toBe(14);
		expect(new Date(iso!).getDate()).toBe(10);
	});

	it('refuses what the modal used to swallow', () => {
		expect(isoFromLocalDateTime('')).toBeNull();
		expect(isoFromLocalDateTime('   ')).toBeNull();
		expect(isoFromLocalDateTime('not a time')).toBeNull();
		expect(isoFromLocalDateTime('2026-08-10T99:00')).toBeNull();
	});

	it('refuses a day that does not exist rather than rolling it forward', () => {
		// V8's lenient fallback turns the 31st of February into the 3rd of March —
		// a parse that succeeds while moving the reminder to a different date.
		expect(new Date('2026-02-31T10:00').getTime()).not.toBeNaN();
		expect(isoFromLocalDateTime('2026-02-31T10:00')).toBeNull();
		expect(isoFromLocalDateTime('2026-04-31T10:00')).toBeNull();
		expect(isoFromLocalDateTime('2026-02-28T10:00')).not.toBeNull();
	});

	it('refuses a bare year, which JavaScript would happily call a date', () => {
		// `new Date('2026')` is the first of January. A parse test alone lets that
		// through as somebody's reminder; the shape test is what stops it.
		expect(new Date('2026').getTime()).not.toBeNaN();
		expect(isoFromLocalDateTime('2026')).toBeNull();
		expect(isoFromLocalDateTime('2026-08-10')).toBeNull();
	});

	it('accepts the seconds some browsers append', () => {
		expect(isoFromLocalDateTime('2026-08-10T14:00:00')).not.toBeNull();
	});
});

describe('the form schema', () => {
	it('accepts a named to-do', () => {
		expect(issuePaths(fields())).toEqual([]);
	});

	it('asks for a title rather than counting characters', () => {
		const parsed = QuickCaptureForm.safeParse(fields({ title: '   ' }));
		expect(parsed.success ? null : parsed.error.issues[0]?.message).toBe('Say what it is.');
	});

	it('requires a time on a reminder, and says it is missing rather than wrong', () => {
		const d = fields({ kind: 'reminder' });
		expect(issuePaths(d)).toEqual(['remindAt']);
		const parsed = QuickCaptureForm.safeParse(d);
		expect(parsed.success ? null : parsed.error.issues[0]?.message).toBe(
			'A reminder needs a time.'
		);
	});

	it('refuses a reminder time it cannot read, rather than returning silently', () => {
		const d = fields({ kind: 'reminder', remindAt: 'whenever' });
		const parsed = QuickCaptureForm.safeParse(d);
		expect(parsed.success ? null : parsed.error.issues[0]?.message).toBe(
			"That isn't a date and time Pendi can read."
		);
	});

	it('accepts a reminder with a real time', () => {
		expect(issuePaths(fields({ kind: 'reminder', remindAt: '2026-08-10T14:00' }))).toEqual([]);
	});

	it('ignores the time field on the kinds that have no time', () => {
		// The input is off screen for a to-do and an event, so junk left behind by
		// a switched-away reminder must not refuse the form.
		expect(issuePaths(fields({ kind: 'todo', remindAt: 'junk' }))).toEqual([]);
		expect(issuePaths(fields({ kind: 'event', remindAt: 'junk' }))).toEqual([]);
	});

	it('survives the superforms adapters it is handed to', async () => {
		expect(zod4(QuickCaptureForm).defaults).toMatchObject({ kind: 'todo' });
		const result = await zod4Client(QuickCaptureForm).validate(
			fields({ kind: 'reminder', remindAt: '' }) as never
		);
		expect(result.success).toBe(false);
	});
});

describe('destinationOf', () => {
	it('sends a to-do to the plate', () => {
		expect(destinationOf(fields())).toEqual({
			kind: 'todo',
			request: { title: 'Water the plants', emailReminder: false }
		});
	});

	it('trims the title on the way', () => {
		const d = destinationOf(fields({ title: '  Return the parcel  ' }));
		expect(d.kind === 'todo' && d.request.title).toBe('Return the parcel');
	});

	it('carries a reminder as a to-do with a time, dated by the local day', () => {
		const d = destinationOf(fields({ kind: 'reminder', remindAt: '2026-08-10T23:30' }));
		expect(d.kind).toBe('todo');
		// The wire instant may fall on the 11th in UTC; the deadline is the day the
		// person picked.
		expect(d.kind === 'todo' && d.request.deadline).toBe('2026-08-10');
		expect(d.kind === 'todo' && d.request.remindAt).toBe(
			new Date('2026-08-10T23:30').toISOString()
		);
	});

	it('hands an event to Today rather than writing a to-do', () => {
		expect(destinationOf(fields({ kind: 'event', title: 'Dentist' }))).toEqual({
			kind: 'today',
			title: 'Dentist'
		});
	});

	it('refuses an unreadable reminder time WITH a reason', () => {
		// The bug this replaces: `if (Number.isNaN(d.getTime())) return;` — modal
		// open, button live, nothing said.
		expect(destinationOf(fields({ kind: 'reminder', remindAt: 'soon' }))).toEqual({
			kind: 'refused',
			reason: "That isn't a date and time Pendi can read."
		});
	});

	it('refuses a missing reminder time with the reason it is missing', () => {
		expect(destinationOf(fields({ kind: 'reminder', remindAt: '' }))).toEqual({
			kind: 'refused',
			reason: 'A reminder needs a time.'
		});
	});

	it('refuses an empty title on every kind, event included', () => {
		for (const kind of ['todo', 'reminder', 'event'] as const) {
			expect(destinationOf(fields({ kind, title: ' ', remindAt: '2026-08-10T14:00' }))).toEqual({
				kind: 'refused',
				reason: 'Say what it is.'
			});
		}
	});

	it('never returns without saying where it went', () => {
		// Total by construction — the property the silent `return` broke.
		const cases: QuickCaptureFormData[] = [
			fields(),
			fields({ title: '' }),
			fields({ kind: 'event' }),
			fields({ kind: 'reminder' }),
			fields({ kind: 'reminder', remindAt: 'x' }),
			fields({ kind: 'reminder', remindAt: '2026-08-10T14:00' })
		];
		for (const c of cases) {
			expect(['todo', 'today', 'refused']).toContain(destinationOf(c).kind);
		}
	});
});

describe('isPast', () => {
	const now = new Date('2026-08-10T12:00:00.000Z');

	it('spots a time already gone by, so the form can say what will happen', () => {
		expect(isPast(new Date('2026-08-10T00:00:00.000Z').toISOString().slice(0, 16), now)).toBe(true);
	});

	it('says nothing about a time still ahead', () => {
		const ahead = new Date(now.getTime() + 60 * 60 * 1000);
		const local = `${ahead.getFullYear()}-${String(ahead.getMonth() + 1).padStart(2, '0')}-${String(ahead.getDate()).padStart(2, '0')}T${String(ahead.getHours()).padStart(2, '0')}:${String(ahead.getMinutes()).padStart(2, '0')}`;
		expect(isPast(local, now)).toBe(false);
	});

	it('says nothing about a time it cannot read', () => {
		expect(isPast('whenever', now)).toBe(false);
		expect(isPast('', now)).toBe(false);
	});
});
