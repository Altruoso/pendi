import { describe, expect, it } from 'vitest';
import { toJSONSchema } from 'zod/v4/core';
import { CreateCircleRequest } from '@pendi/types';
import { CreateCircleForm, EMOJI_TOO_BIG } from './circle-form.js';

/**
 * The circle emoji box, whose ceiling is measured in a unit its own input cannot
 * show: the box holds ONE GLYPH and the rule is 8 UTF-16 code units, and the two
 * never line up on screen — 👨‍👩‍👧‍👦 is one glyph and 11 units.
 *
 * So what is worth testing is not that a bound exists: it is that this field
 * refuses exactly what the wire refuses, says so once rather than twice, and says
 * so without the count.
 */

const emojiWire = CreateCircleRequest.shape.emoji.unwrap();

const issues = (emoji: string) => {
	const parsed = CreateCircleForm.safeParse({ name: 'Climbing Crew', emoji });
	return parsed.success ? [] : parsed.error.issues.map((i) => i.message);
};

/** One glyph each; the lengths are asserted below, not assumed. */
const FAMILY = '👨‍👩‍👧‍👦'; // 11 units — the paste that started this
const COUPLE = '👩‍❤️‍👨'; // 8 units — an elaborate one that still fits
const FLAG = '🇯🇵'; // 4 units
const PLAIN = '🧡'; // 2 units

describe('the emoji field', () => {
	it('is measured in the units the fixtures claim', () => {
		expect(FAMILY.length).toBe(11);
		expect(COUPLE.length).toBe(8);
		expect(FLAG.length).toBe(4);
		expect(PLAIN.length).toBe(2);
	});

	it('takes every emoji that fits, elaborate or not', () => {
		expect(issues(PLAIN)).toEqual([]);
		expect(issues(FLAG)).toEqual([]);
		expect(issues(COUPLE)).toEqual([]);
		// Padding is not part of what gets sent, so it must not be counted.
		expect(issues(`  ${COUPLE}  `)).toEqual([]);
	});

	it('refuses the family of four in its own words, not the parser’s', () => {
		expect(issues(FAMILY)).toEqual([EMOJI_TOO_BIG]);
	});

	it('speaks its own words at EVERY length past the ceiling, not just the famous one', () => {
		// The only test that can see what reading the bound off the schema buys: a
		// hand-typed `.max(10)` still refuses the same values, because the pipe into
		// the wire catches what it let through — just in zod's voice, for exactly the
		// pastes nobody thinks to try.
		for (const emoji of ['a'.repeat(9), 'a'.repeat(10), PLAIN.repeat(5), FAMILY, 'a'.repeat(40)]) {
			expect(issues(emoji), JSON.stringify(emoji)).toEqual([EMOJI_TOO_BIG]);
		}
	});

	it('says it once — a pipe, not a second ceiling stacked on the wire’s', () => {
		// zod 4 checks do not abort, so a `.max()` LAYERED onto a schema that already
		// has one produces two issues for one paste, and `Form.FieldErrors` renders
		// every entry in that array.
		expect(issues(FAMILY)).toHaveLength(1);
		expect(issues('a'.repeat(40))).toHaveLength(1);
	});

	it('never states the ceiling as a number', () => {
		// "8 characters" is unmappable to anything visible in a box showing one glyph.
		// Reaching for the shared `tooLong` would put the count back.
		expect(EMOJI_TOO_BIG).not.toMatch(/\d/);
	});

	it('agreesWithTheWire: the same emoji the request schema takes', () => {
		// The property that has to hold: the form and the server draw ONE line. A
		// ceiling typed in by hand passes every test above and fails this one.
		const candidates = [
			'',
			PLAIN,
			FLAG,
			COUPLE,
			FAMILY,
			`${PLAIN}${PLAIN}`,
			`${PLAIN}${PLAIN}${PLAIN}${PLAIN}`,
			`${PLAIN}${PLAIN}${PLAIN}${PLAIN}${PLAIN}`,
			'a'.repeat(8),
			'a'.repeat(9)
		];
		for (const emoji of candidates) {
			expect(issues(emoji).length === 0, JSON.stringify(emoji)).toBe(
				emojiWire.safeParse(emoji).success
			);
		}
	});

	it('leaves the emoji optional — a circle never needed one', () => {
		expect(CreateCircleForm.safeParse({ name: 'Climbing Crew' }).success).toBe(true);
	});

	it('keeps the rest of the request exactly as the wire states it', () => {
		// Only `emoji` is re-voiced; extending must not quietly relax a sibling.
		expect(CreateCircleForm.safeParse({ name: '' }).success).toBe(false);
		expect(CreateCircleForm.safeParse({ name: 'x', inviteEmails: ['nope'] }).success).toBe(false);
	});

	it('leaves the document superforms reads the form’s initial values off alone', () => {
		// The hazard `tsc` cannot see: superforms' zod4 adapter derives every default
		// from the JSON Schema rather than the schema, so a pipe that renders
		// differently empties the form, or throws at import, with nothing failing to
		// compile. The options mirror the adapter's own call.
		const opts = { unrepresentable: 'any' } as const;
		expect(toJSONSchema(CreateCircleForm, opts)).toEqual(toJSONSchema(CreateCircleRequest, opts));
	});
});
