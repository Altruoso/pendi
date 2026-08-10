import { describe, it, expect } from 'vitest';
import type { Todo } from '@pendi/types';
import {
	TodoForm,
	todoDraft,
	todoFormError,
	todoFormSeed,
	type TodoFormData
} from './todo-form.js';

const REMIND = '2026-08-12T09:00:00.000Z';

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

	it('sends no list at all when there are no steps', () => {
		expect(todoDraft(form({ subtasks: [] }), false).subtasks).toBeUndefined();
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
