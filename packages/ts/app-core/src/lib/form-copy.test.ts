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

	it("leaves a rule NOBODY has worded in zod's own words", () => {
		// The last resort, and the thing this file should be honest about: a bound
		// with no entry here AND no entry in the house map still answers as a
		// parser. `minutes` is not a field Pendi has a sentence for, so this is
		// what somebody would read — which is the argument for adding one to
		// `@pendi/types`' `form-voice.ts` rather than to a form.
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

	// Both fixtures below word their entry as something no other route could
	// produce. `name:too_small` has a house sentence now — "Give it a name." —
	// and a fixture that reached for the same words would pass whether the
	// `CopyMap` was consulted or not.
	it('addresses an issue to the field the form actually renders', () => {
		// The remap is how a union's `recurrence.everyNDays` reaches the input the
		// form calls `everyNDays` — an issue on a path with no input refuses the
		// submit while showing nothing.
		const Nested = z.object({ inner: z.object({ name: z.string().min(1) }) });
		const issues = formIssues(
			Nested,
			{ inner: { name: '' } },
			{ 'name:too_small': 'This form wrote this.' },
			(path) => (path[0] === 'inner' ? path.slice(1) : path).map(String)
		);
		expect(issues).toEqual([{ path: ['name'], message: 'This form wrote this.' }]);
	});

	it('keys the copy on the FORM path, so a wire-path entry is never consulted', () => {
		// The same rule with the copy keyed on the wire path instead. What comes
		// through is the HOUSE sentence for `name:too_small` — which is keyed on
		// the wire path, because a rule's wording belongs to the rule. The two
		// lookups read different paths on purpose, and this is what pins that.
		const Nested = z.object({ inner: z.object({ name: z.string().min(1) }) });
		const issues = formIssues(
			Nested,
			{ inner: { name: '' } },
			{ 'inner.name:too_small': 'This form wrote this.' },
			(path) => (path[0] === 'inner' ? path.slice(1) : path).map(String)
		);
		expect(issues[0]?.message).not.toBe('This form wrote this.');
		expect(issues[0]?.message).toBe('Give it a name.');
	});
});

/**
 * The third route in, and the one that scales: a sentence per RULE, kept in
 * `@pendi/types` beside the rule, reached by every form that has not written one
 * of its own.
 *
 * This is what closed the hole `say()` used to leave open — `issue.message` came
 * back for any code with no entry, so a person who typed `-3` into "Every
 * (days)" read "Too small: expected number to be >=1". No form had done anything
 * wrong; there was simply nowhere to put the sentence that one form's `CopyMap`
 * was not the wrong place for.
 */
describe('the house sentence, for the rules no form has worded', () => {
	const STOCK_ZOD = /^Too (big|small)\b|^Invalid input\b/i;
	const Note = z.object({ note: z.string().max(4) });

	it('answers a shared rule without the form knowing it exists', () => {
		const said = formIssues(Note, { note: 'abcde' }, {})[0]?.message;
		// Spelled out rather than built with `tooLong`, so a change to the shared
		// sentence cannot move both sides of this comparison at once.
		expect(said).toBe('That note is a little long — 4 characters or fewer.');
		expect(said).not.toMatch(STOCK_ZOD);
		expect(said).toBe(tooLong('note', 4));
	});

	it("yields to the form's own entry, which knows which box it is under", () => {
		// A form that has written one has said something the shared sentence
		// cannot: it knows which of the fields on ITS screen the rule landed on.
		expect(
			formIssues(Note, { note: 'abcde' }, { 'note:too_big': 'Keep the note to a line.' })[0]
				?.message
		).toBe('Keep the note to a line.');
	});

	it('keys on the WIRE path, so a remapped field still finds its sentence', () => {
		// The two lookups read different paths on purpose. A `CopyMap` entry is
		// keyed on the FORM's path, because it exists to be shown under one input;
		// the house sentence is keyed on the rule, which lives in the wire schema
		// and does not know what the form calls it.
		const Nested = z.object({ inner: z.object({ note: z.string().max(4) }) });
		const issues = formIssues(Nested, { inner: { note: 'abcde' } }, {}, (path) =>
			(path[0] === 'inner' ? path.slice(1) : path).map(String)
		);
		expect(issues).toEqual([{ path: ['note'], message: tooLong('note', 4) }]);
	});

	it('still asks an empty field to be filled in, which no error map could', () => {
		// The reason both mechanisms stay. An absent value and a wrong one are one
		// code in zod, and telling them apart needs the CANDIDATE — which the
		// global map never sees. So the house sentence is the fallback, not the
		// front of the queue.
		expect(messages({ title: 'Walk', when: '2026-08-10' })).toEqual(['minutes: Fill this in.']);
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
