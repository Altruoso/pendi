import { describe, expect, it } from 'vitest';
import { LogProjectStepRequest } from '@pendi/types';
import {
	DAY_BUDGET_MINUTES as DAY,
	LOG_MINUTES as LOG,
	parseMinutes,
	type MinutesBounds
} from './minutes-input.js';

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
		expect(parseMinutes('-1440', LOG)).toEqual({ ok: true, minutes: -1440 });
	});

	// ── The values `min="1"` and `step="5"` never actually stopped ────────────
	it('refuses a negative day budget, which `!Number(...)` called truthy', () => {
		// On the BUDGET field: minutes a day gets cannot be below none.
		expect(parseMinutes('-1', DAY)).toEqual({ ok: false, message: DAY.tooSmall });
	});

	it('refuses a fraction instead of rounding it into a different number', () => {
		expect(parseMinutes('30.5', LOG)).toEqual({ ok: false, message: 'Whole minutes only.' });
		expect(parseMinutes('0.5', DAY)).toEqual({ ok: false, message: 'Whole minutes only.' });
		expect(parseMinutes('-30.5', LOG)).toEqual({ ok: false, message: 'Whole minutes only.' });
	});

	it('refuses more than the field holds instead of clamping it', () => {
		expect(parseMinutes('5000', DAY)).toEqual({ ok: false, message: DAY.tooBig });
		expect(parseMinutes('1441', DAY)).toEqual({ ok: false, message: DAY.tooBig });
		expect(parseMinutes('-1441', LOG)).toEqual({ ok: false, message: LOG.tooSmall });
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

	it('refuses zero only where zero would change nothing', () => {
		// A day budget of 0 is a real answer (a rest day for that step). A LOG of 0
		// moves nothing on this screen: the engine adds it to `loggedMin` and the
		// number comes back the same. The wire takes it either way — this one is
		// the field's own call, and `LOG_MINUTES` says so.
		expect(parseMinutes('0', LOG)).toEqual({ ok: false, message: LOG.zero });
		expect(parseMinutes('0', DAY)).toEqual({ ok: true, minutes: 0 });
	});

	it('leaves the zero rule off a field that does not ask for one', () => {
		const noZeroRule: MinutesBounds = { min: -5, max: 5, tooSmall: 'low', tooBig: 'high' };
		expect(parseMinutes('0', noZeroRule)).toEqual({ ok: true, minutes: 0 });
	});

	it('never returns a number it was not given', () => {
		// The whole point: no clamping, no rounding, no coercion. Anything that
		// comes back `ok` is exactly what was typed.
		for (const raw of ['-30', '30.5', '5000', 'abc', '', '0', '1', '1440', '720']) {
			for (const bounds of [DAY, LOG]) {
				const parsed = parseMinutes(raw, bounds);
				if (parsed.ok) expect(String(parsed.minutes)).toBe(raw.trim());
			}
		}
	});
});

/**
 * The correction path, which is the reason the log field is signed at all.
 *
 * `log_project_step` documents it ("Corrections are negative deltas"), the
 * engine implements it (`Math.max(0, step.loggedMin + deltaMin)`), and no other
 * manual surface edits `loggedMin` — so if this field refused a negative, the
 * only way to undo a mis-log would be to ask the assistant.
 */
describe('the log field, as the correction path', () => {
	it('takes a negative delta', () => {
		expect(parseMinutes('-30', LOG)).toEqual({ ok: true, minutes: -30 });
		expect(parseMinutes(-270, LOG)).toEqual({ ok: true, minutes: -270 });
	});

	it('hands the correction to the wire shape with its sign intact', () => {
		// What the popover builds out of a parsed field, checked against the very
		// request `api.logProjectStep` sends — a client that stripped or flipped
		// the sign would be caught here rather than at the server.
		const parsed = parseMinutes('-30', LOG);
		expect(parsed.ok).toBe(true);
		const sent = LogProjectStepRequest.safeParse({
			deltaMin: parsed.ok ? parsed.minutes : undefined,
			note: 'logged 300 by mistake'
		});
		expect(sent.success && sent.data.deltaMin).toBe(-30);
	});

	it('takes a whole day back, and refuses more than one at a time', () => {
		expect(parseMinutes('-1440', LOG).ok).toBe(true);
		expect(parseMinutes('-1441', LOG)).toEqual({ ok: false, message: LOG.tooSmall });
	});

	it('still refuses a fraction, which is junk in either direction', () => {
		expect(parseMinutes('-30.5', LOG).ok).toBe(false);
		expect(parseMinutes('30.5', LOG).ok).toBe(false);
	});
});
