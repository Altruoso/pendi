import { describe, expect, it } from 'vitest';
import { todoRequest, type TodoDraft } from './todo-draft.js';

const draft = (over: Partial<TodoDraft> = {}): TodoDraft => ({
	title: 'Clean the desk',
	remindOpen: false,
	remindAt: '',
	remindEmail: false,
	...over
});

describe('todoRequest', () => {
	it('adds a plain to-do when the bell was never opened', () => {
		const out = todoRequest(draft());
		expect(out).toEqual({
			ok: true,
			scheduled: false,
			request: { title: 'Clean the desk', emailReminder: false }
		});
	});

	it('trims the title', () => {
		const out = todoRequest(draft({ title: '  Call mom  ' }));
		expect(out.ok && out.request.title).toBe('Call mom');
	});

	it('refuses an empty line with a sentence rather than a dead button', () => {
		const out = todoRequest(draft({ title: '   ' }));
		expect(out.ok).toBe(false);
		if (out.ok) return;
		expect(out.field).toBe('title');
		expect(out.message.length).toBeGreaterThan(0);
	});

	it('carries the reminder when the bell is open and a time is picked', () => {
		const out = todoRequest(
			draft({ remindOpen: true, remindAt: '2026-05-14T09:30', remindEmail: true })
		);
		expect(out.ok).toBe(true);
		if (!out.ok) return;
		expect(out.scheduled).toBe(true);
		expect(out.request.emailReminder).toBe(true);
		expect(out.request.remindAt).toBe(new Date('2026-05-14T09:30').toISOString());
	});

	it('takes the deadline from the LOCAL day the person picked', () => {
		// Never `toISOString().slice(0, 10)`: west of UTC an evening reminder is
		// the next day in UTC, and the deadline would land on a day nobody chose.
		const out = todoRequest(draft({ remindOpen: true, remindAt: '2026-05-14T23:30' }));
		expect(out.ok && out.request.deadline).toBe('2026-05-14');
	});

	/** Nothing may be created here: a result that succeeded WITHOUT the reminder
	 *  leaves a to-do indistinguishable from one nobody wanted a reminder on. */
	it('refuses the whole add when the bell is open with no time, rather than adding it without one', () => {
		const out = todoRequest(draft({ remindOpen: true, remindAt: '' }));
		expect(out.ok).toBe(false);
		if (out.ok) return;
		// The row marks the control the person has to touch.
		expect(out.field).toBe('remindAt');
		expect(out.message).toMatch(/time/i);
	});

	it('refuses the same way when the time cannot be read', () => {
		const out = todoRequest(draft({ remindOpen: true, remindAt: 'not-a-time' }));
		expect(out.ok).toBe(false);
		expect(out.ok === false && out.field).toBe('remindAt');
	});

	/**
	 * A `datetime-local` that degrades to a text box, or an autofill, or a paste, can
	 * hand this a value `new Date` parses happily and the field cannot describe: the
	 * reminder passes and the DERIVED deadline ("1/5/2026 1") is not a date. The
	 * schema then fails on `deadline`, a field the composer does not show at all.
	 */
	it('blames the reminder, not the title, when a parseable time yields an impossible deadline', () => {
		const out = todoRequest(draft({ remindOpen: true, remindAt: '1/5/2026 10:00' }));
		expect(out.ok).toBe(false);
		if (out.ok) return;
		expect(out.field).toBe('remindAt');
		expect(out.message).toMatch(/reminder time/i);
	});

	it('adds it plainly once the bell is closed again', () => {
		// The message's own advice has to actually work.
		const out = todoRequest(draft({ remindOpen: false, remindAt: '' }));
		expect(out.ok).toBe(true);
		if (!out.ok) return;
		expect(out.scheduled).toBe(false);
		expect(out.request.remindAt).toBeUndefined();
		expect(out.request.deadline).toBeUndefined();
	});

	it('never reports `scheduled` for a request that carries no reminder', () => {
		// `scheduled` drives the reminders refetch, so a true with no `remindAt` is
		// the same lie one layer down.
		for (const d of [
			draft(),
			draft({ remindOpen: true, remindAt: '2026-05-14T09:30' }),
			draft({ remindOpen: true, remindAt: '' })
		]) {
			const out = todoRequest(d);
			if (!out.ok) continue;
			expect(out.scheduled).toBe(out.request.remindAt != null);
		}
	});
});
