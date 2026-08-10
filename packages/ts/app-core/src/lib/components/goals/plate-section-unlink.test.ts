import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { UpdateTodoRequest } from '@pendi/types';

/**
 * The plate's hobby menu offers "Unlink", and for as long as it sent
 * `{ goalLabel: undefined }` it removed nothing: the patch is a MERGE,
 * `JSON.stringify` drops an undefined value before the request leaves the
 * browser, and the server was asked to change nothing. The menu item worked, the
 * toast never fired, and the goal chip stayed exactly where it was.
 *
 * A scan rather than a behaviour, for the reason the to-do editor's own guards
 * are scanned: the argument lives in an `onclick` in a `.svelte` file, this
 * package has no component-rendering harness, and the way it regresses is
 * somebody typing the word `undefined` back in. The first test below is the real
 * predicate underneath it — that `null` is a thing the request type accepts and
 * `undefined` is not the same statement.
 */
const SRC = 'src/lib/components/goals/plate-section.svelte';
const src = () => readFileSync(SRC, 'utf8');

describe('unlinking a to-do from its practice', () => {
	it('is a statement the request type can carry, and absence is not', () => {
		expect(UpdateTodoRequest.safeParse({ goalLabel: null }).success).toBe(true);
		// The two spell different things, which is the whole point: absent leaves
		// the stored goal, null removes it.
		expect(UpdateTodoRequest.parse({ goalLabel: null })).toHaveProperty('goalLabel', null);
		expect('goalLabel' in UpdateTodoRequest.parse({})).toBe(false);
	});

	it('sends `null` from the menu item, not `undefined`', () => {
		const s = src();
		const at = s.indexOf('>Unlink<');
		expect(at).toBeGreaterThan(-1);
		const item = s.slice(s.lastIndexOf('<DropdownMenu.Item', at), at);
		expect(item).toContain('linkToHobby(t, null)');
	});

	it('leaves no caller passing `undefined` for a goal', () => {
		// The linking items pass a real label; the only other caller is the unlink.
		expect(src()).not.toMatch(/linkToHobby\(\s*t\s*,\s*undefined\s*\)/);
	});
});
