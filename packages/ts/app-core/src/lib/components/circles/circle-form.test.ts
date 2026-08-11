import { describe, expect, it } from 'vitest';
import { toJSONSchema } from 'zod/v4/core';
import { CreateCircleRequest } from '@pendi/types';
import { CreateCircleForm, EMOJI_TOO_BIG } from './circle-form.js';

/**
 * The circle emoji box, which is the one field in this package whose ceiling is
 * measured in a unit its own input cannot show.
 *
 * The box holds ONE GLYPH; the rule is 8 UTF-16 code units. Those two facts
 * never line up on screen — 👨‍👩‍👧‍👦 is one glyph and 11 units — which is why the
 * field carried `maxlength={8}` for so long: the attribute made the mismatch
 * invisible by quietly keeping the first 8 units, so a pasted family of four
 * became a family of three and nobody was told. Removing it means the rule has
 * to be SAID, and said without the number, because the number is the part
 * nobody can check.
 *
 * What is worth testing, then, is not that a bound exists. It is that this
 * field refuses exactly what the wire refuses (`agreesWithTheWire`), that it
 * says so once rather than twice, and that it says so without falling back on
 * the count.
 */

const emojiWire = CreateCircleRequest.shape.emoji.unwrap();

const issues = (emoji: string) => {
	const parsed = CreateCircleForm.safeParse({ name: 'Climbing Crew', emoji });
	return parsed.success ? [] : parsed.error.issues.map((i) => i.message);
};

/** One glyph each. The lengths are the point, so they are asserted, not assumed. */
const FAMILY = '👨‍👩‍👧‍👦'; // 11 units — the paste that started this
const COUPLE = '👩‍❤️‍👨'; // 8 units — an elaborate one that still fits
const FLAG = '🇯🇵'; // 4 units
const PLAIN = '🧡'; // 2 units

describe('the emoji field', () => {
	it('is measured in the units the fixtures claim', () => {
		// If this drifts, every case below is testing something else.
		expect(FAMILY.length).toBe(11);
		expect(COUPLE.length).toBe(8);
		expect(FLAG.length).toBe(4);
		expect(PLAIN.length).toBe(2);
	});

	it('takes every emoji that fits, elaborate or not', () => {
		expect(issues(PLAIN)).toEqual([]);
		expect(issues(FLAG)).toEqual([]);
		expect(issues(COUPLE)).toEqual([]);
		// The trim is stage one: padding is not part of what gets sent, so it must
		// not be part of what gets counted.
		expect(issues(`  ${COUPLE}  `)).toEqual([]);
	});

	it('refuses the family of four in its own words, not the parser’s', () => {
		expect(issues(FAMILY)).toEqual([EMOJI_TOO_BIG]);
	});

	it('speaks its own words at EVERY length past the ceiling, not just the famous one', () => {
		// What "read the bound off the schema" actually buys, and the only test
		// that can see it. A hand-typed ceiling — `.max(10)` beside a wire that
		// says 8 — still refuses the same values, because stage 3 pipes into the
		// wire and catches the two lengths stage 2 let through. It just catches
		// them in zod's voice. Parity holds; the sentence quietly reverts for
		// exactly the pastes nobody thinks to try.
		for (const emoji of ['a'.repeat(9), 'a'.repeat(10), PLAIN.repeat(5), FAMILY, 'a'.repeat(40)]) {
			expect(issues(emoji), JSON.stringify(emoji)).toEqual([EMOJI_TOO_BIG]);
		}
	});

	it('says it once — a pipe, not a second ceiling stacked on the wire’s', () => {
		// The failure this guards is specific: zod 4 checks do not abort, so a
		// `.max()` LAYERED onto a schema that already has one produces two issues
		// for one paste — zod's stock sentence above ours — and `Form.FieldErrors`
		// renders every entry in that array.
		expect(issues(FAMILY)).toHaveLength(1);
		expect(issues('a'.repeat(40))).toHaveLength(1);
	});

	it('never states the ceiling as a number', () => {
		// The whole finding. "8 characters" is unmappable to anything the person
		// can see in a box showing one glyph, so the sentence talks about the
		// emoji instead — and must keep doing so if somebody later reaches for
		// the shared `tooLong`, which would put the count back.
		expect(EMOJI_TOO_BIG).not.toMatch(/\d/);
	});

	it('agreesWithTheWire: the same emoji the request schema takes', () => {
		// The bound is read off `CreateCircleRequest`, never restated, so this is
		// the property that has to hold: the form and the server draw one line. A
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
		// The hazard `tsc` cannot see. Superforms' zod4 adapter does not walk the
		// schema: it converts it to JSON Schema and derives every default from
		// THAT, so re-voicing a field is only free if the document comes out
		// unchanged. A pipe that JSON Schema rendered differently would empty the
		// form (or throw at import) with nothing failing to compile.
		//
		// The options mirror the adapter's own call; its `override` hook only
		// touches date/bigint/set/map/stringbool, none of which appear here.
		const opts = { unrepresentable: 'any' } as const;
		expect(toJSONSchema(CreateCircleForm, opts)).toEqual(toJSONSchema(CreateCircleRequest, opts));
	});
});
