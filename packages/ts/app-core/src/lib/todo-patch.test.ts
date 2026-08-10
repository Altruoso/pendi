import { describe, expect, it } from 'vitest';
import { CreateTodoRequest, Todo, UpdateTodoRequest } from '@pendi/types';
import type { WidgetContext } from '@pendi/widgets';
import {
	applyTodoPatch,
	normalizeTodoPatch,
	todoCreateInput,
	type TodoAddOptions,
	type TodoPatchInput
} from './todo-patch.js';

/**
 * The to-do has TWO write doors — create and patch — and the bug this file was
 * written for lived in exactly one of them. `update` spread its patch, so a new
 * field reached the wire the moment the type allowed one; `add` named its nine
 * fields, so `notes` and `estimatedMin` were accepted by the signature and
 * dropped on the floor, green in `tsc` the whole way. Testing the door that
 * spreads twice would have proved nothing about the door that enumerates.
 *
 * The port types are IMPORTED rather than restated, so these are also
 * compile-time assertions: if `WidgetContext.todos.add` stops carrying a field,
 * the annotation below stops compiling, and `check` fails before a test runs.
 */
type PortAddOptions = NonNullable<Parameters<WidgetContext['todos']['add']>[1]>;
type PortPatch = Parameters<WidgetContext['todos']['update']>[1];
/** Every field the port lets a person TAKE OFF, asked of the port rather than
 *  remembered — the list only grows, and a test holding a stale copy of it is a
 *  test that stops covering the field somebody just made clearable. */
type Clearable = {
	[K in keyof PortPatch]-?: null extends PortPatch[K] ? K : never;
}[keyof PortPatch];

const BASE: Todo = {
	id: 't1',
	title: 'Register for CAT',
	status: 'open',
	deadline: '2026-09-01',
	remindAt: '2026-08-12T09:00:00.000Z',
	notBefore: '2026-08-11T00:00:00.000Z',
	notes: 'Photo must be under 100kb',
	estimatedMin: 30,
	createdAt: '2026-08-01T00:00:00.000Z'
};

describe('the create door', () => {
	it('carries EVERY option it was handed to the wire', () => {
		// The general form of the bug, not five spot checks: anything the caller
		// can set has to arrive. A field list that forgets one fails this without
		// anybody remembering to add an assertion for the field they forgot.
		const opts: Required<Omit<TodoAddOptions, 'emailReminder'>> = {
			deadline: '2026-09-01',
			remindAt: '2026-08-12T09:00:00.000Z',
			priority: 0,
			notBefore: '2026-08-11T00:00:00.000Z',
			notes: 'Photo must be under 100kb',
			estimatedMin: 30,
			firstStep: 'Open the form',
			ifThen: 'When I finish lunch, I will open the file',
			subtasks: [{ title: 'Find the form', done: false }],
			appeal: 'dread'
		};
		const input = todoCreateInput('Register for CAT', opts) as Record<string, unknown>;
		for (const [key, value] of Object.entries(opts)) expect(input[key]).toEqual(value);
	});

	it('sends the two fields the editor had no controls for', () => {
		// Named as well as covered by the sweep above, because these two are the
		// gate this pass exists to close: chat could write them and the form could
		// not, so a to-do created by hand could never carry either.
		const input = todoCreateInput('Register for CAT', { notes: 'Bring ID', estimatedMin: 45 });
		expect(input.notes).toBe('Bring ID');
		expect(input.estimatedMin).toBe(45);
	});

	it('builds something the API schema accepts', () => {
		const parsed = CreateTodoRequest.safeParse(
			todoCreateInput('Register for CAT', { notes: 'Bring ID', estimatedMin: 45 })
		);
		expect(parsed.success).toBe(true);
	});

	it('answers "nobody asked me" about the email flag with no', () => {
		expect(todoCreateInput('Register').emailReminder).toBe(false);
		expect(todoCreateInput('Register', { emailReminder: true }).emailReminder).toBe(true);
	});

	it('accepts everything the widget port offers it', () => {
		// The annotation is the assertion: `TodoAddOptions` has to stay a superset
		// of what a widget can pass, or the store silently narrows the door.
		const fromPort: PortAddOptions = {
			notes: 'Bring ID',
			estimatedMin: 45,
			deadline: '2026-09-01'
		};
		const opts: TodoAddOptions = fromPort;
		expect(todoCreateInput('Register', opts).estimatedMin).toBe(45);
	});
});

describe('the patch door', () => {
	it('leaves a field the patch never mentions', () => {
		const next = applyTodoPatch(BASE, { title: 'Register for CAT 2026' });
		expect(next.title).toBe('Register for CAT 2026');
		expect(next.deadline).toBe('2026-09-01');
		expect(next.notes).toBe('Photo must be under 100kb');
		expect(next.estimatedMin).toBe(30);
	});

	it('REMOVES the key on a null rather than storing one', () => {
		// Every clearable field at once, and the LIST is the port's rather than
		// mine: `Record<Clearable, null>` will not compile until this object names
		// every nullable field on the patch, so a ninth one added to the port and
		// forgotten in the merge fails here rather than in production.
		const cleared: Record<Clearable, null> = {
			deadline: null,
			remindAt: null,
			notBefore: null,
			notes: null,
			estimatedMin: null,
			firstStep: null,
			ifThen: null,
			appeal: null
		};
		// Through the real path: a port patch has subtask rows that may lack ids,
		// so `normalizeTodoPatch` is what turns one into something the cache can
		// take — and `tsc` refuses to skip the step.
		const next = applyTodoPatch(BASE, normalizeTodoPatch(cleared));
		for (const key of Object.keys(cleared) as Clearable[]) {
			expect(key in next).toBe(false);
			expect(next[key]).toBeUndefined();
		}
	});

	it('leaves a row that still parses as a Todo', () => {
		// The type's own answer rather than a hand-written one: `deadline` is a
		// date string or nothing, so a stored null is a row the schema rejects —
		// which is exactly what a plain spread produces.
		const next = applyTodoPatch(BASE, { deadline: null, estimatedMin: null, notes: null });
		expect(Todo.safeParse(next).success).toBe(true);
	});

	it('replaces a value with the new one', () => {
		const next = applyTodoPatch(BASE, { notes: 'Photo under 50kb', estimatedMin: 60 });
		expect(next.notes).toBe('Photo under 50kb');
		expect(next.estimatedMin).toBe(60);
	});

	it('keeps an empty note as a note somebody wrote, not as a clear', () => {
		// `''` is not the eraser here: `null` is, and the form decides which one a
		// blank box means before it ever reaches this function.
		const next = applyTodoPatch(BASE, { notes: '' });
		expect(next.notes).toBe('');
		expect('notes' in next).toBe(true);
	});

	it('takes everything the widget port can send, and the API schema takes it back', () => {
		const fromPort: PortPatch = { deadline: null, notes: null, estimatedMin: null, title: 'New' };
		const patch: TodoPatchInput = fromPort;
		const wire = normalizeTodoPatch(patch);
		expect(UpdateTodoRequest.safeParse(wire).success).toBe(true);
		expect(applyTodoPatch(BASE, wire).deadline).toBeUndefined();
	});

	it('mints an id for a step the editor never gave one, and keeps the ones it did', () => {
		const wire = normalizeTodoPatch({
			subtasks: [
				{ title: 'Find the form', done: false },
				{ id: 's2', title: 'Pay', done: true }
			]
		});
		expect(wire.subtasks?.[0].id).toMatch(/.+/);
		expect(wire.subtasks?.[1].id).toBe('s2');
		// The cached row and the wire carry the SAME list — an id minted twice is
		// two different lists that both look right.
		expect(applyTodoPatch(BASE, wire).subtasks).toEqual(wire.subtasks);
	});

	it('treats a key written with `undefined` in it as untouched, not as a clear', () => {
		// The shape a caller produces by spreading an optional field. A plain
		// spread reads it as an instruction and blanks the stored value.
		const next = applyTodoPatch(BASE, { title: 'Renamed', remindAt: undefined, notes: undefined });
		expect(next.title).toBe('Renamed');
		expect(next.remindAt).toBe('2026-08-12T09:00:00.000Z');
		expect(next.notes).toBe('Photo must be under 100kb');
	});

	it('leaves the subtask list alone when the patch has none', () => {
		const withSteps: Todo = { ...BASE, subtasks: [{ id: 's1', title: 'Find it', done: false }] };
		expect(applyTodoPatch(withSteps, normalizeTodoPatch({ title: 'x' })).subtasks).toEqual(
			withSteps.subtasks
		);
	});
});
