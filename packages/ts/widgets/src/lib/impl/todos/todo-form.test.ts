import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { z } from 'zod';
import { zod4Client } from 'sveltekit-superforms/adapters';
import { CreateTodoRequest, installFormVoice, type Todo } from '@pendi/types';
import {
	TodoForm,
	emptied,
	isoFromLocalDateTime,
	localDateTimeOf,
	offersEmailReminder,
	todoDraft,
	todoFormError,
	todoFormSeed,
	type TodoFormData
} from './todo-form.js';

const REMIND = '2026-08-12T09:00:00.000Z';

/** Every bound this form enforces, read off the request the API enforces. Not
 *  one of these numbers is written here. */
const EST = CreateTodoRequest.shape.estimatedMin.unwrap();
const FIRST_STEP_MAX = CreateTodoRequest.shape.firstStep.unwrap().maxLength;
const IF_THEN_MAX = CreateTodoRequest.shape.ifThen.unwrap().maxLength;
const STEP_MAX = CreateTodoRequest.shape.subtasks.unwrap().element.shape.title.maxLength;

function todo(over: Partial<Todo> = {}): Todo {
	return {
		id: 't1',
		title: 'Register for CAT',
		status: 'open',
		createdAt: '2026-08-01T00:00:00.000Z',
		...over
	} as Todo;
}

function form(over: Partial<TodoFormData> = {}): TodoFormData {
	return { ...todoFormSeed(null), title: 'Register for CAT', ...over };
}

const issuePaths = (input: unknown) =>
	(TodoForm.safeParse(input).error?.issues ?? []).map((i) => i.path.join('.'));

describe('the title', () => {
	it('rejects blank and whitespace-only', () => {
		expect(issuePaths(form({ title: '' }))).toContain('title');
		expect(issuePaths(form({ title: '   ' }))).toContain('title');
	});

	it('is trimmed, never substituted', () => {
		expect(todoDraft(form({ title: '  Register  ' }), false).title).toBe('Register');
	});

	it('says the same thing once, whether the box is empty or full of spaces', () => {
		const msg = (title: string) =>
			(TodoForm.safeParse(form({ title }), { error: todoFormError }).error?.issues ?? []).map(
				(i) => i.message
			);
		expect(msg('')).toEqual(msg('   '));
		expect(msg('')).toHaveLength(1);
		expect(msg('')[0]).toMatch(/Say what needs doing/);
	});
});

describe('the steps', () => {
	it('rejects a step past the 200 the server enforces', () => {
		// The bug: a pasted paragraph left the editor with no error anywhere,
		// because the widget's save was fire-and-forget.
		expect(issuePaths(form({ subtasks: [{ title: 'x'.repeat(201), done: false }] }))).toContain(
			'subtasks.0.title'
		);
		expect(issuePaths(form({ subtasks: [{ title: 'x'.repeat(200), done: false }] }))).toEqual([]);
	});

	it('names the step that is wrong, not just "a step"', () => {
		const paths = issuePaths(
			form({
				subtasks: [
					{ title: 'fine', done: false },
					{ title: 'x'.repeat(201), done: false }
				]
			})
		);
		expect(paths).toContain('subtasks.1.title');
		expect(paths).not.toContain('subtasks.0.title');
	});

	it('rejects a blank step rather than letting it through', () => {
		expect(issuePaths(form({ subtasks: [{ title: '', done: false }] }))).toContain(
			'subtasks.0.title'
		);
		expect(issuePaths(form({ subtasks: [{ title: '   ', done: false }] }))).toContain(
			'subtasks.0.title'
		);
	});

	it('says the same thing once about a blank step, however it was blanked', () => {
		const msg = (title: string) =>
			(
				TodoForm.safeParse(form({ subtasks: [{ title, done: false }] }), { error: todoFormError })
					.error?.issues ?? []
			).map((i) => i.message);
		expect(msg('')).toEqual(msg('   '));
		expect(msg('')).toHaveLength(1);
		expect(msg('')[0]).toMatch(/Give this step a few words/);
	});

	it('does not silently drop a blank step on the way out', () => {
		// It is raised as an error above, so it never reaches a save — but the
		// builder must not be the thing that "fixes" it either: a step somebody
		// is mid-edit on is theirs to finish or remove.
		const draft = todoDraft(form({ subtasks: [{ title: '', done: false }] }), false);
		expect(draft.subtasks).toHaveLength(1);
	});

	it('trims a step, and keeps the whole list when every step is real', () => {
		const draft = todoDraft(
			form({
				subtasks: [
					{ title: '  Find the form ', done: false },
					{ title: 'Pay', done: true }
				]
			}),
			false
		);
		expect(draft.subtasks).toEqual([
			{ title: 'Find the form', done: false },
			{ title: 'Pay', done: true }
		]);
	});

	it('sends no list at all when a NEW to-do has no steps', () => {
		// Nothing to remove on something that does not exist yet, so absence is
		// the honest answer here.
		expect(todoDraft(form({ subtasks: [] }), false).subtasks).toBeUndefined();
	});

	it('sends an EMPTY list when an edit removes the last step', () => {
		// The ninth clear, and the only one not spelled `null`: an empty list
		// already says "none left". Absence would say "I didn't touch the steps",
		// and the step somebody just deleted would come back on the next paint.
		expect(todoDraft(form({ subtasks: [] }), true).subtasks).toEqual([]);
		// Not the same statement as absence — the whole bug is that they looked
		// alike on the wire.
		expect(todoDraft(form({ subtasks: [] }), true).subtasks).not.toBeUndefined();
	});

	it('rejects more steps than the server accepts', () => {
		const many = Array.from({ length: 21 }, (_, i) => ({ title: `s${i}`, done: false }));
		expect(issuePaths(form({ subtasks: many }))).toContain('subtasks');
	});
});

describe('the reminder', () => {
	it('is restated exactly on an untouched edit, not re-derived', () => {
		const seeded = todoFormSeed(todo({ remindAt: REMIND }));
		expect(seeded.remindAt).toBe(REMIND);
		expect(todoDraft(seeded, true).remindAt).toBe(REMIND);
	});

	it('is REMOVED when an edit empties it', () => {
		expect(todoDraft(form({ remindAt: null }), true).remindAt).toBe(null);
		// Absent means "unchanged" on the wire, so an edit must never send it for
		// a field the person can see is empty.
		expect(todoDraft(form({ remindAt: undefined }), true).remindAt).toBe(null);
	});

	it('is simply absent on a new to-do, which has none to remove', () => {
		expect(todoFormSeed(null).remindAt).toBeUndefined();
		expect(todoDraft(form({ remindAt: null }), false).remindAt).toBeUndefined();
	});

	it('clears nothing when an existing to-do never had one', () => {
		expect(todoFormSeed(todo()).remindAt).toBe(null);
	});
});

describe('the time boxes: a wall clock on screen, an instant on the wire', () => {
	// Pinned east of Greenwich for the whole block. At UTC the wall clock and the
	// wire's own text happen to coincide, which is exactly why slicing the stored
	// string looked right for as long as it did — a test that ran only there
	// would pass against the bug.
	const ambient = process.env.TZ;
	beforeAll(() => {
		process.env.TZ = 'Asia/Kolkata';
	});
	afterAll(() => {
		if (ambient === undefined) delete process.env.TZ;
		else process.env.TZ = ambient;
	});

	it('shows the wall clock the person set, not the UTC one', () => {
		// Two in the afternoon in Kolkata is 08:30 the same morning in UTC. The box
		// has to say 14:00; slicing the stored string says 08:30.
		expect(localDateTimeOf('2026-08-12T08:30:00.000Z')).toBe('2026-08-12T14:00');
		expect('2026-08-12T08:30:00.000Z'.slice(0, 16)).not.toBe(
			localDateTimeOf('2026-08-12T08:30:00.000Z')
		);
	});

	it('round-trips an instant through the box unchanged', () => {
		const stored = '2026-08-12T08:30:00.000Z';
		expect(isoFromLocalDateTime(localDateTimeOf(stored))).toBe(stored);
	});

	it('keeps the time when only the day is changed', () => {
		// The failure this pair fixes: the person opens a reminder set for 14:00,
		// moves it to the next day, and never touches the time box.
		const stored = '2026-08-12T08:30:00.000Z';
		const moved = '2026-08-13' + localDateTimeOf(stored).slice(10);
		expect(isoFromLocalDateTime(moved)).toBe('2026-08-13T08:30:00.000Z');
		expect(localDateTimeOf(isoFromLocalDateTime(moved))).toBe('2026-08-13T14:00');
	});

	it('has nothing to show for an absent or unreadable time', () => {
		expect(localDateTimeOf(undefined)).toBe('');
		expect(localDateTimeOf(null)).toBe('');
		expect(localDateTimeOf('')).toBe('');
		expect(localDateTimeOf('not a time')).toBe('');
	});

	it('refuses a box that does not hold a time, instead of throwing', () => {
		// `new Date('not a time').toISOString()` raises a RangeError, and it used to
		// do so inside a bound setter, where a throw has nowhere to go.
		expect(isoFromLocalDateTime('not a time')).toBe(null);
		expect(isoFromLocalDateTime('')).toBe(null);
		// A bare year parses to a real Date, so "did it parse" is not the question.
		expect(isoFromLocalDateTime('2026')).toBe(null);
	});

	it('refuses a day that does not exist rather than rolling it over', () => {
		// V8's lenient parse turns the 31st of February into the 3rd of March.
		expect(isoFromLocalDateTime('2026-02-31T10:00')).toBe(null);
	});
});

describe('the email switch', () => {
	it('is offered on a new to-do, once there is a time to email about', () => {
		expect(offersEmailReminder(form({ remindAt: REMIND }), false)).toBe(true);
		expect(offersEmailReminder(form({ remindAt: undefined }), false)).toBe(false);
	});

	it('is NEVER offered on an edit, however the reminder got there', () => {
		// The update port carries no email flag, so an edit that asked would take
		// the answer and drop it at save.
		expect(offersEmailReminder(todoFormSeed(todo({ remindAt: REMIND })), true)).toBe(false);
		expect(offersEmailReminder(form({ remindAt: REMIND }), true)).toBe(false);
		expect(offersEmailReminder(form({ remindAt: null }), true)).toBe(false);
	});

	it('starts off on every open, new or existing', () => {
		expect(todoFormSeed(null).emailReminder).toBe(false);
		expect(todoFormSeed(todo({ remindAt: REMIND })).emailReminder).toBe(false);
	});

	it('is guarded in the template, not just in the predicate', () => {
		// A scan rather than a behaviour, for the same reason the comparison chart
		// scans its own source: the way this regresses is a one-token edit to an
		// `{#if}`, and the package has no component-rendering harness to catch it
		// (every test here is pure logic; there is no DOM environment). So: the
		// switch's nearest enclosing condition, read off the source.
		const src = readFileSync('src/lib/impl/todos/todo-editor.svelte', 'utf8');
		const at = src.indexOf('bind:checked={$formData.emailReminder}');
		expect(at).toBeGreaterThan(-1);
		const guard = src.slice(0, at).lastIndexOf('{#if ');
		expect(guard).toBeGreaterThan(-1);
		expect(src.slice(guard, at)).toMatch(/^\{#if offersEmailReminder\(/);
	});
});

describe('the scaffold text', () => {
	it('rejects a first step past 200 and an if-then past 240', () => {
		expect(issuePaths(form({ firstStep: 'x'.repeat(201) }))).toContain('firstStep');
		expect(issuePaths(form({ ifThen: 'x'.repeat(241) }))).toContain('ifThen');
		expect(issuePaths(form({ firstStep: 'x'.repeat(200), ifThen: 'x'.repeat(240) }))).toEqual([]);
	});

	it('travels trimmed, and absent when it is only spaces', () => {
		expect(todoDraft(form({ firstStep: '  Open the doc ' }), false).firstStep).toBe('Open the doc');
		expect(todoDraft(form({ ifThen: '   ' }), false).ifThen).toBeUndefined();
	});

	it('is REMOVED when an edit empties it', () => {
		expect(todoDraft(form({ firstStep: '' }), true).firstStep).toBe(null);
		expect(todoDraft(form({ firstStep: '   ' }), true).firstStep).toBe(null);
		expect(todoDraft(form({ ifThen: '' }), true).ifThen).toBe(null);
		expect(todoDraft(form({ ifThen: undefined }), true).ifThen).toBe(null);
	});

	it('is seeded from the to-do, and clears nothing when it never had one', () => {
		expect(todoFormSeed(todo({ firstStep: 'Open the doc' })).firstStep).toBe('Open the doc');
		expect(todoFormSeed(todo()).firstStep).toBe(null);
		expect(todoFormSeed(null).ifThen).toBeUndefined();
	});
});

describe('the appeal chips', () => {
	it('are REMOVED when an edit deselects them', () => {
		// The one on this list a person can already reach: the chip toggles OFF on
		// screen, so an absent key is the control saying "gone" while the row keeps
		// it. `undefined` is what a deselect writes, so the same `emptied` the
		// boxes use fits without a shape of its own.
		expect(todoDraft(form({ appeal: undefined }), true).appeal).toBe(null);
		expect(todoDraft(form({ appeal: null }), true).appeal).toBe(null);
	});

	it('travel as themselves when one is chosen', () => {
		expect(todoDraft(form({ appeal: 'dread' }), true).appeal).toBe('dread');
		expect(todoDraft(form({ appeal: 'love' }), false).appeal).toBe('love');
	});

	it('are simply absent on a new to-do, which has none to remove', () => {
		expect(todoFormSeed(null).appeal).toBeUndefined();
		expect(todoDraft(form({ appeal: undefined }), false).appeal).toBeUndefined();
	});

	it('are seeded from the to-do, and clear nothing when it never had one', () => {
		expect(todoFormSeed(todo({ appeal: 'dread' })).appeal).toBe('dread');
		expect(todoFormSeed(todo()).appeal).toBe(null);
	});
});

describe('an emptied box', () => {
	// The one rule every clearable control shares, tested once where it lives
	// rather than five times where it is used.
	it('is a REMOVAL on an edit and an absence on a create', () => {
		expect(emptied('', true)).toBe(null);
		expect(emptied('', false)).toBeUndefined();
		expect(emptied(undefined, true)).toBe(null);
		expect(emptied(null, true)).toBe(null);
		expect(emptied(undefined, false)).toBeUndefined();
	});

	it('leaves a real answer alone', () => {
		expect(emptied('2026-09-01', true)).toBe('2026-09-01');
		expect(emptied(30, true)).toBe(30);
	});

	it('does not read a zero as an empty box', () => {
		// `0` is a number somebody typed, and the schema refuses it out loud
		// (`estimatedMin` starts at 5). "Wrong" and "removed" are different
		// answers, and a falsy check would silently give the second.
		expect(emptied(0, true)).toBe(0);
		expect(emptied(0, false)).toBe(0);
	});
});

describe('the notes', () => {
	it('are seeded from the to-do, and start blank on a new one', () => {
		expect(todoFormSeed(todo({ notes: 'Photo under 100kb' })).notes).toBe('Photo under 100kb');
		expect(todoFormSeed(null).notes).toBeUndefined();
		// An existing to-do with no notes starts at `null`, which removes nothing.
		expect(todoFormSeed(todo()).notes).toBe(null);
	});

	it('travel trimmed, and are REMOVED when an edit empties them', () => {
		expect(todoDraft(form({ notes: '  Bring ID ' }), true).notes).toBe('Bring ID');
		expect(todoDraft(form({ notes: '' }), true).notes).toBe(null);
		expect(todoDraft(form({ notes: '   ' }), true).notes).toBe(null);
		expect(todoDraft(form({ notes: undefined }), true).notes).toBe(null);
	});

	it('are simply absent on a new to-do, which has none to remove', () => {
		expect(todoDraft(form({ notes: '' }), false).notes).toBeUndefined();
		expect(todoDraft(form({ notes: 'Bring ID' }), false).notes).toBe('Bring ID');
	});
});

describe('the estimate', () => {
	it('rejects one outside the 5–480 the server enforces, and a fractional minute', () => {
		expect(issuePaths(form({ estimatedMin: 4 }))).toContain('estimatedMin');
		expect(issuePaths(form({ estimatedMin: 481 }))).toContain('estimatedMin');
		expect(issuePaths(form({ estimatedMin: 30.5 }))).toContain('estimatedMin');
		expect(issuePaths(form({ estimatedMin: 5 }))).toEqual([]);
		expect(issuePaths(form({ estimatedMin: 480 }))).toEqual([]);
	});

	it('is restated exactly on an untouched edit', () => {
		const seeded = todoFormSeed(todo({ estimatedMin: 45 }));
		expect(seeded.estimatedMin).toBe(45);
		expect(todoDraft(seeded, true).estimatedMin).toBe(45);
	});

	it('is REMOVED when an edit empties it', () => {
		// The shared `Input type="number"` coerces an emptied box to `undefined`,
		// which on the wire means "unchanged" — so this is the whole of whether a
		// person can take an estimate back off.
		expect(todoDraft(form({ estimatedMin: undefined }), true).estimatedMin).toBe(null);
		expect(todoDraft(form({ estimatedMin: null }), true).estimatedMin).toBe(null);
	});

	it('is simply absent on a new to-do, which has none to remove', () => {
		expect(todoFormSeed(null).estimatedMin).toBeUndefined();
		expect(todoDraft(form({ estimatedMin: undefined }), false).estimatedMin).toBeUndefined();
	});
});

describe('the deadline and the not-before gate', () => {
	it('are REMOVED when an edit empties them', () => {
		// Chat could clear both and the form could only ever set them, which is the
		// same gate as a missing control pointed the other way.
		expect(todoDraft(form({ deadline: '' }), true).deadline).toBe(null);
		expect(todoDraft(form({ deadline: undefined }), true).deadline).toBe(null);
		expect(todoDraft(form({ notBefore: '' }), true).notBefore).toBe(null);
		expect(todoDraft(form({ notBefore: undefined }), true).notBefore).toBe(null);
	});

	it('travel unchanged when they hold a real answer', () => {
		expect(todoDraft(form({ deadline: '2026-09-01' }), true).deadline).toBe('2026-09-01');
		expect(todoDraft(form({ notBefore: REMIND }), true).notBefore).toBe(REMIND);
	});

	it('are simply absent on a new to-do, which has nothing to remove', () => {
		expect(todoDraft(form({ deadline: '' }), false).deadline).toBeUndefined();
		expect(todoDraft(form({ notBefore: '' }), false).notBefore).toBeUndefined();
		expect(todoFormSeed(null).deadline).toBeUndefined();
		expect(todoFormSeed(null).notBefore).toBeUndefined();
	});

	it('are seeded from the to-do, and clear nothing when it never had one', () => {
		expect(todoFormSeed(todo({ deadline: '2026-09-01' })).deadline).toBe('2026-09-01');
		expect(todoFormSeed(todo()).deadline).toBe(null);
		expect(todoFormSeed(todo()).notBefore).toBe(null);
	});
});

describe('the controls the tool used to have to itself', () => {
	it('are in the template, bound to the fields the draft carries', () => {
		// A scan rather than a behaviour, for the reason the email switch's own
		// guard is scanned: the way this regresses is a deleted block in a
		// `.svelte` file, and the package has no component-rendering harness (every
		// test here is pure logic; there is no DOM environment). The payload above
		// proves what the fields MEAN; this proves a person can reach them.
		const src = readFileSync('src/lib/impl/todos/todo-editor.svelte', 'utf8');
		expect(src).toContain('$formData.notes');
		expect(src).toContain('$formData.estimatedMin');
		expect(src).toContain('name="notes"');
		expect(src).toContain('name="estimatedMin"');
	});

	it('put no `maxlength` on any box on the form', () => {
		// House rule: a hard stop is invisible while typing and truncates a paste
		// in silence. The schema refuses and the form says so.
		//
		// The ATTRIBUTE, not the word — the file talks about `maxlength` twice in
		// comments explaining why it isn't here, and a scan that cannot tell the
		// prose from the markup fails on the sentence that documents the rule.
		const src = readFileSync('src/lib/impl/todos/todo-editor.svelte', 'utf8');
		expect(src).not.toMatch(/maxlength\s*=/i);
	});

	it('leave the estimate in the open rather than behind the fold', () => {
		// It is the field the planner reads ("find me a slot … (~30 min)"), so it
		// sits with the deadline and the reminder. A control nobody can find is not
		// the manual path the rule asks for.
		const src = readFileSync('src/lib/impl/todos/todo-editor.svelte', 'utf8');
		const estimate = src.indexOf('name="estimatedMin"');
		const firstFold = src.indexOf('<Collapsible.Root');
		expect(estimate).toBeGreaterThan(-1);
		expect(firstFold).toBeGreaterThan(-1);
		expect(estimate).toBeLessThan(firstFold);
	});
});

describe('the priority', () => {
	it('rejects one outside P0–P3', () => {
		expect(issuePaths(form({ priority: 4 }))).toContain('priority');
		expect(issuePaths(form({ priority: -1 }))).toContain('priority');
	});

	it('falls back to the normal one rather than sending nothing', () => {
		expect(todoDraft(form({ priority: undefined }), false).priority).toBe(2);
	});
});

/**
 * What the editor SAYS, once the client shell has booted.
 *
 * Every bound on this form other than the two blanks {@link todoFormError}
 * words used to answer as a parser — "Too big: expected number to be <=480" on
 * the estimate, "Too big: expected string to have <=200 characters" on a step —
 * because `todoFormError` returns undefined for everything it does not own and
 * there was nothing underneath it. There is now: `@pendi/types`' `form-voice.ts`,
 * installed by `initRuntime` at client boot.
 *
 * These run the WHOLE stack the editor runs — the same `zod4Client(TodoForm, {
 * error: todoFormError })` the component hands superforms — because the claim is
 * about composition. A per-parse map and a global map are two sources of one
 * message, and a form is only as warm as the sentence that actually arrives.
 */
describe('the sentences the editor shows once a client has booted', () => {
	const STOCK_ZOD = /^Too (big|small)\b|^Invalid input\b/i;

	beforeAll(() => installFormVoice());
	// Process-wide, so it must not outlive this file: the API parses these same
	// shapes and keeps zod's precision by never asking for the voice.
	afterAll(() => z.config({ customError: undefined }));

	/** The message superforms would put under one field, through the editor's own
	 *  validator rather than a re-implementation of it. */
	const said = async (over: Partial<TodoFormData>, path: string) => {
		const result = await zod4Client(TodoForm, { error: todoFormError }).validate(
			form(over) as never
		);
		return result.success
			? undefined
			: result.issues.find((i) => (i.path ?? []).join('.') === path)?.message;
	};

	const CASES = [
		{
			what: 'a to-do estimated at a minute',
			over: { estimatedMin: EST.minValue! - 1 },
			path: 'estimatedMin',
			says: `${EST.minValue} minutes is the shortest stretch worth setting aside.`
		},
		{
			what: 'a to-do estimated at more than a working day',
			over: { estimatedMin: EST.maxValue! + 1 },
			path: 'estimatedMin',
			says: 'Eight hours is as long as one sitting goes — longer than that wants to be more than one to-do.'
		},
		{
			what: 'an activation step written out in full',
			over: { firstStep: 'x'.repeat(FIRST_STEP_MAX! + 1) },
			path: 'firstStep',
			says: `That first step is a little long — ${FIRST_STEP_MAX} characters or fewer.`
		},
		{
			what: 'an if-then plan written out in full',
			over: { ifThen: 'x'.repeat(IF_THEN_MAX! + 1) },
			path: 'ifThen',
			says: `That if-then plan is a little long — ${IF_THEN_MAX} characters or fewer.`
		},
		{
			what: 'one checklist row that is really a paragraph',
			over: { subtasks: [{ title: 'x'.repeat(STEP_MAX! + 1), done: false }] },
			path: 'subtasks.0.title',
			says: `That step is a little long — ${STEP_MAX} characters or fewer.`
		}
	] as const;

	for (const c of CASES) {
		it(`answers ${c.what} in Pendi's words`, async () => {
			const message = await said(c.over as Partial<TodoFormData>, c.path);
			expect(message).toBe(c.says);
			expect(message).not.toMatch(STOCK_ZOD);
		});
	}

	it('still lets this form word the two blanks only it can place', () => {
		// `title` and `subtasks.n.title` are both a `min(1)` on a string, and they
		// are not the same request to a reader. The per-parse map outranks the
		// global one, which is what keeps that distinction possible at all.
		const messages = (input: unknown) =>
			(TodoForm.safeParse(input, { error: todoFormError }).error?.issues ?? []).map(
				(i) => i.message
			);
		expect(messages(form({ title: '' }))[0]).toMatch(/Say what needs doing/);
		expect(messages(form({ subtasks: [{ title: '', done: false }] }))[0]).toMatch(
			/Give this step a few words/
		);
	});

	it('reads every ceiling off the request rather than out of this file', () => {
		// The bounds above are read from `CreateTodoRequest`, so a ceiling that
		// moves on the wire fails here instead of leaving a green test asserting a
		// number nothing enforces any more.
		for (const bound of [EST.minValue, EST.maxValue, FIRST_STEP_MAX, IF_THEN_MAX, STEP_MAX]) {
			expect(bound).toEqual(expect.any(Number));
		}
	});
});
