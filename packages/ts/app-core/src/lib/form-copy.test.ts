/**
 * The shared copy layer, checked against the real zod that raises the issues —
 * the codes it keys on ("too_small", "invalid_format", "invalid_type" with an
 * `expected` of "int") are zod's, not ours, so a version that renamed one would
 * silently drop every sentence keyed on it. These cases are what would notice.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { capped, cappedCopy, formIssues, issuesFrom, tooLong, type CopyMap } from './form-copy.js';

const Wire = z.object({
	title: z.string().min(1).max(10),
	minutes: z.number().int().min(15),
	when: z.iso.date()
});

const COPY: CopyMap = {
	'title:too_small': 'Give it a name.',
	'when:invalid_format': 'Pick a day for it.'
};

const messages = (candidate: unknown) =>
	formIssues(Wire, candidate, COPY).map((i) => `${i.path.join('.')}: ${i.message}`);

const good = { title: 'Walk', minutes: 30, when: '2026-08-10' };

describe('formIssues', () => {
	it('says nothing about a payload the schema accepts', () => {
		expect(formIssues(Wire, good, COPY)).toEqual([]);
	});

	it('replaces the parser describing itself with the sentence for that rule', () => {
		expect(messages({ ...good, title: '' })).toEqual(['title: Give it a name.']);
		expect(messages({ ...good, when: '' })).toEqual(['when: Pick a day for it.']);
	});

	it('leaves a bound zod already words well enough alone', () => {
		// Deliberate: hand-writing a sentence per bound across the app is the debt
		// a single shared error map erases at once. Only the fields where one
		// specific sentence beats any general one are keyed above.
		expect(messages({ ...good, minutes: 5 })).toEqual([
			'minutes: Too small: expected number to be >=15'
		]);
	});

	it('asks an empty field to be filled in, whatever type it wanted', () => {
		expect(messages({ title: 'Walk', when: '2026-08-10' })).toEqual(['minutes: Fill this in.']);
		expect(messages({ minutes: 30, when: '2026-08-10' })).toEqual(['title: Fill this in.']);
	});

	it('does not call a fraction an empty field', () => {
		// zod reports `90.5` as a type error against `int`, the same code an absent
		// value raises — "Fill this in." on a filled-in field would be a lie.
		expect(messages({ ...good, minutes: 90.5 })).toEqual(['minutes: Whole numbers only.']);
	});

	it('names what a number field got instead of a number', () => {
		expect(messages({ ...good, minutes: Number.NaN })).toEqual(["minutes: That isn't a number."]);
	});

	it('reports every problem, not just the first', () => {
		expect(messages({ title: '', minutes: 5, when: 'nope' }).length).toBe(3);
	});

	it('addresses an issue to the field the form actually renders', () => {
		// The remap is how a union's `recurrence.everyNDays` reaches the input the
		// form calls `everyNDays` — an issue on a path with no input refuses the
		// submit while showing nothing.
		const Nested = z.object({ inner: z.object({ name: z.string().min(1) }) });
		const issues = formIssues(
			Nested,
			{ inner: { name: '' } },
			{ 'name:too_small': 'Give it a name.' },
			(path) => (path[0] === 'inner' ? path.slice(1) : path).map(String)
		);
		expect(issues).toEqual([{ path: ['name'], message: 'Give it a name.' }]);
	});

	it('keys the copy on the FORM path, so a remapped field keeps its sentence', () => {
		// The same rule with the copy keyed on the wire path instead: unkeyed, so
		// zod's own words come through. This is what pins the lookup order.
		const Nested = z.object({ inner: z.object({ name: z.string().min(1) }) });
		const issues = formIssues(
			Nested,
			{ inner: { name: '' } },
			{ 'inner.name:too_small': 'Give it a name.' },
			(path) => (path[0] === 'inner' ? path.slice(1) : path).map(String)
		);
		expect(issues[0]?.message).not.toBe('Give it a name.');
	});
});

describe('issuesFrom', () => {
	it('re-voices issues already pulled off a failure', () => {
		const parsed = Wire.safeParse({ ...good, title: '' });
		expect(parsed.success).toBe(false);
		expect(parsed.success ? [] : issuesFrom(parsed.error.issues, { title: '' }, COPY)).toEqual([
			{ path: ['title'], message: 'Give it a name.' }
		]);
	});
});

/**
 * The two routes a sentence takes to the screen, held to ONE sentence.
 *
 * This is the case that would have caught what actually happened: the forms
 * that compose their own schema reached for `capped`, the forms that validate
 * the wire shape directly had nothing to reach for and wrote their own — so one
 * kind of field ended up with two sentences and two hand-typed ceilings. The
 * assertion below is not that either wording is right; it is that a person
 * meets the same words either way.
 */
describe('one sentence, whichever route it takes', () => {
	const wire = z.string().min(1).max(80);

	it('says the same thing through the schema and through the copy map', () => {
		const throughSchema = capped(z.string().trim(), wire, 'name').safeParse('a'.repeat(81));
		expect(throughSchema.success).toBe(false);
		const schemaSaid = throughSchema.success ? null : throughSchema.error.issues[0]?.message;

		const Shape = z.object({ name: wire });
		const copySaid = formIssues(
			Shape,
			{ name: 'a'.repeat(81) },
			cappedCopy('name', wire, 'name')
		)[0]?.message;

		expect(schemaSaid).toBe(copySaid);
		expect(copySaid).toBe(tooLong('name', 80));
	});

	it('reads the ceiling off the wire rather than being told one', () => {
		// The number in the sentence is the schema's, so a bound that moves takes
		// the copy with it — the failure mode this replaces was a literal "80" in
		// a form and an 80 in the request that were free to stop matching.
		expect(cappedCopy('name', z.string().max(3), 'name')['name:too_big']).toBe(tooLong('name', 3));
	});

	it('offers no sentence for a refusal that cannot happen', () => {
		// No `.max()` on the wire means no `too_big` issue will ever be raised, so
		// an entry for one would be copy for a rule nothing enforces.
		expect(cappedCopy('name', z.string(), 'name')).toEqual({});
		// And the schema route leaves the field exactly as it found it.
		expect(capped(z.string().trim(), z.string(), 'name').safeParse('a'.repeat(500)).success).toBe(
			true
		);
	});
});
