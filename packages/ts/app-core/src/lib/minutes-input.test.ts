import { describe, expect, it } from 'vitest';
import { parseMinutes, type MinutesBounds } from './minutes-input.js';

/** The day-budget pin: 0 is a real answer (a rest day for that step). */
const DAY: MinutesBounds = {
	min: 0,
	max: 1440,
	tooSmall: 'Minutes cannot be negative. Zero keeps the day clear of this step.',
	tooBig: 'A day only holds 1440 minutes.'
};

/** The log-time field: you cannot log nothing. */
const LOG: MinutesBounds = {
	min: 1,
	max: 1440,
	tooSmall: 'Log at least a minute.',
	tooBig: "That's more than a day in one entry — log it in a few."
};

describe('parseMinutes', () => {
	it('takes a whole number inside the bounds', () => {
		expect(parseMinutes('30', LOG)).toEqual({ ok: true, minutes: 30 });
		expect(parseMinutes(45, DAY)).toEqual({ ok: true, minutes: 45 });
		expect(parseMinutes('  90  ', LOG)).toEqual({ ok: true, minutes: 90 });
	});

	it('takes both ends of the range', () => {
		expect(parseMinutes('0', DAY)).toEqual({ ok: true, minutes: 0 });
		expect(parseMinutes('1440', DAY)).toEqual({ ok: true, minutes: 1440 });
		expect(parseMinutes('1', LOG)).toEqual({ ok: true, minutes: 1 });
	});

	// ── The values `min="1"` and `step="5"` never actually stopped ────────────
	it('refuses a negative, which `!Number(logCustom)` called truthy', () => {
		expect(parseMinutes('-30', LOG)).toEqual({ ok: false, message: LOG.tooSmall });
		expect(parseMinutes('-1', DAY)).toEqual({ ok: false, message: DAY.tooSmall });
	});

	it('refuses a fraction instead of rounding it into a different number', () => {
		expect(parseMinutes('30.5', LOG)).toEqual({ ok: false, message: 'Whole minutes only.' });
		expect(parseMinutes('0.5', DAY)).toEqual({ ok: false, message: 'Whole minutes only.' });
	});

	it('refuses more than the field holds instead of clamping it', () => {
		expect(parseMinutes('5000', DAY)).toEqual({ ok: false, message: DAY.tooBig });
		expect(parseMinutes('1441', DAY)).toEqual({ ok: false, message: DAY.tooBig });
	});

	it('refuses what is not a number at all, rather than sending NaN', () => {
		expect(parseMinutes('abc', LOG).ok).toBe(false);
		expect(parseMinutes('1e999', LOG)).toEqual({
			ok: false,
			message: "That isn't a number of minutes."
		});
		expect(parseMinutes(Number.NaN, LOG)).toEqual({
			ok: false,
			message: "That isn't a number of minutes."
		});
	});

	it('asks for a number rather than reading an empty field as zero', () => {
		// `Number('')` is 0, which is a legal day budget — so an untouched field
		// would silently pin a rest day if the empty case were not settled first.
		for (const empty of ['', '   ', null, undefined]) {
			expect(parseMinutes(empty, DAY)).toEqual({
				ok: false,
				message: 'Enter a number of minutes.'
			});
		}
	});

	it('never returns a number it was not given', () => {
		// The whole point: no clamping, no rounding, no coercion. Anything that
		// comes back `ok` is exactly what was typed.
		for (const raw of ['-30', '30.5', '5000', 'abc', '', '0', '1', '1440', '720']) {
			const parsed = parseMinutes(raw, DAY);
			if (parsed.ok) expect(String(parsed.minutes)).toBe(raw.trim());
		}
	});
});
