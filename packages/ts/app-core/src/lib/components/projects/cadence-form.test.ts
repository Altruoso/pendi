import { describe, expect, it } from 'vitest';
import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
import { CreateProjectCadenceRequest, type ProjectCadenceRecurrence } from '@pendi/types';
import { tooLong } from '../../form-copy.js';
import {
	CadenceForm,
	cadenceIssues,
	createRequestOf,
	parseCreateRequest,
	parseUpdateRequest,
	recurrenceOf,
	seedFrom,
	updateRequestOf,
	type CadenceFormData
} from './cadence-form.js';

/** The three arms, addressed by index because a `.find()` over a discriminated
 *  union's options does not narrow. The order is asserted below, so a reordered
 *  union fails loudly rather than testing a different rule. */
const ARMS = CreateProjectCadenceRequest.shape.recurrence.options;
const VOLUME = ARMS[0].shape;
const WEEKDAYS = ARMS[1].shape;
const INTERVAL = ARMS[2].shape;

/** A form that is valid on every arm, so each test changes exactly one thing. */
function fields(over: Partial<CadenceFormData> = {}): CadenceFormData {
	return {
		title: 'The weekly changelog',
		shape: 'volume',
		minutesPerPeriod: 120,
		periodDays: 14,
		days: ['MO'],
		minutesPerOccurrence: 45,
		everyNDays: 3,
		from: undefined,
		to: undefined,
		...over
	};
}

const paths = (d: CadenceFormData) => cadenceIssues(d).map((i) => i.path.join('.'));
const messageAt = (d: CadenceFormData, path: string) =>
	cadenceIssues(d).find((i) => i.path.join('.') === path)?.message;

describe('recurrenceOf', () => {
	it('assembles the arm the shape names, and only that arm', () => {
		expect(recurrenceOf(fields({ shape: 'volume' }))).toEqual({
			kind: 'volume',
			minutesPerPeriod: 120,
			periodDays: 14
		});
		expect(recurrenceOf(fields({ shape: 'weekdays', days: ['MO', 'TH'] }))).toEqual({
			kind: 'weekdays',
			days: ['MO', 'TH'],
			minutesPerOccurrence: 45
		});
		expect(recurrenceOf(fields({ shape: 'interval' }))).toEqual({
			kind: 'interval',
			everyNDays: 3,
			minutesPerOccurrence: 45
		});
	});

	it('carries the fields through untouched, invalid ones included', () => {
		// The assembly does not judge — `cadenceIssues` does, on the result. A
		// filter here would hide a bad value from the parse instead of reporting it.
		expect(recurrenceOf(fields({ shape: 'interval', everyNDays: -3 }))).toEqual({
			kind: 'interval',
			everyNDays: -3,
			minutesPerOccurrence: 45
		});
	});
});

describe('cadenceIssues', () => {
	it('passes a well-formed form on every arm', () => {
		expect(cadenceIssues(fields({ shape: 'volume' }))).toEqual([]);
		expect(cadenceIssues(fields({ shape: 'weekdays' }))).toEqual([]);
		expect(cadenceIssues(fields({ shape: 'interval' }))).toEqual([]);
	});

	// ── The holes the hand-rolled guard left open ────────────────────────────
	it('refuses a negative interval, which `!everyNDays` waved through', () => {
		expect(paths(fields({ shape: 'interval', everyNDays: -3 }))).toEqual(['everyNDays']);
	});

	it('refuses a fractional interval', () => {
		expect(paths(fields({ shape: 'interval', everyNDays: 2.5 }))).toEqual(['everyNDays']);
	});

	it('refuses an interval past a year', () => {
		expect(paths(fields({ shape: 'interval', everyNDays: 400 }))).toEqual(['everyNDays']);
	});

	it('refuses a period past a year, which `periodDays < 1` waved through', () => {
		expect(paths(fields({ shape: 'volume', periodDays: 400 }))).toEqual(['periodDays']);
	});

	it('refuses a fractional period', () => {
		expect(paths(fields({ shape: 'volume', periodDays: 1.5 }))).toEqual(['periodDays']);
	});

	it('refuses a zero period, and says the volume no longer fits it either', () => {
		// Both are true at once and both are shown: a period of nothing is out of
		// bounds AND holds none of the 120 minutes still sitting in the other field.
		expect(paths(fields({ shape: 'volume', periodDays: 0 }))).toEqual([
			'periodDays',
			'minutesPerPeriod'
		]);
	});

	it('refuses minutes outside the occurrence bounds', () => {
		expect(paths(fields({ shape: 'weekdays', minutesPerOccurrence: 4 }))).toEqual([
			'minutesPerOccurrence'
		]);
		expect(paths(fields({ shape: 'weekdays', minutesPerOccurrence: 1441 }))).toEqual([
			'minutesPerOccurrence'
		]);
	});

	it('refuses a day code the union does not know, against the picker itself', () => {
		// Not `days.0` — there is no per-day input, so an issue addressed there
		// would refuse the submit while showing nothing.
		expect(paths(fields({ shape: 'weekdays', days: ['FUNDAY'] }))).toEqual(['days']);
	});

	// ── The rule that was duplicated, now read from the schema ───────────────
	it("says a volume that does not fit its period, in the schema's own words", () => {
		const d = fields({ shape: 'volume', minutesPerPeriod: 20_000, periodDays: 1 });
		expect(messageAt(d, 'minutesPerPeriod')).toBe('That is more time than the period holds.');
	});

	it('allows a volume that exactly fills its period', () => {
		expect(
			cadenceIssues(fields({ shape: 'volume', minutesPerPeriod: 1440, periodDays: 1 }))
		).toEqual([]);
	});

	// ── Only the arm on screen is judged ─────────────────────────────────────
	it('ignores a bad value belonging to an arm the person is not filling in', () => {
		// Typed under "every so many days", then switched to the volume form: the
		// number is off screen, so refusing the submit over it would be a dead
		// button with its complaint two arms away.
		expect(cadenceIssues(fields({ shape: 'volume', everyNDays: -3, days: [] }))).toEqual([]);
	});

	// ── The length ceiling the input used to hide ────────────────────────────
	it('refuses a title past the ceiling, against the title field itself', () => {
		// The input carries no `maxlength` any more, so the 161st character reaches
		// the schema instead of vanishing as it is typed (and a long paste arrives
		// whole rather than being silently cut). This is what has to catch it — and
		// catch it AT `title`, because the `Form.FieldErrors` under that input is
		// the only thing between a long paste and a submit that does nothing.
		expect(paths(fields({ title: 'a'.repeat(161) }))).toEqual(['title']);
		expect(cadenceIssues(fields({ title: 'a'.repeat(160) }))).toEqual([]);
		// And judged on the TRIMMED title, because that is the one being sent: a
		// paste that only runs long on whitespace is not too long.
		expect(cadenceIssues(fields({ title: `${'a'.repeat(160)}    ` }))).toEqual([]);
	});

	// ── Copy for the refusals zod words as a parser ──────────────────────────
	it('asks for a name rather than counting characters', () => {
		expect(messageAt(fields({ title: '   ' }), 'title')).toBe('Give it a name.');
	});

	it('asks for a day rather than counting array items', () => {
		expect(messageAt(fields({ shape: 'weekdays', days: [] }), 'days')).toBe(
			'Pick at least one day.'
		);
	});

	it('asks an empty number field to be filled in', () => {
		expect(messageAt(fields({ shape: 'volume', periodDays: undefined }), 'periodDays')).toBe(
			'Fill this in.'
		);
	});

	// ── The five refusals that used to answer as a parser ────────────────────
	//
	// Every one of these is reachable by typing — the recurrence fields are plain
	// number inputs with no clamp, and the title input carries no `maxlength` —
	// so "Too big: expected number to be <=175200" was a sentence a person could
	// actually meet here. This file used to say so in a comment above `COPY` and
	// argue that the five should move together rather than one at a time. They
	// did: the wording lives in `@pendi/types`' `form-voice.ts`, beside the rules,
	// and `say()` reaches it for every form rather than only this one.
	//
	// The figures are read off the wire schema at every edge, so a bound that
	// moves fails here rather than leaving prose that quietly lies.
	describe("the recurrence bounds, in Pendi's words", () => {
		const STOCK_ZOD = /^Too (big|small)\b|^Invalid input\b/i;

		it('reads the arms in the order this file assumes', () => {
			expect([VOLUME.kind.value, WEEKDAYS.kind.value, INTERVAL.kind.value]).toEqual([
				'volume',
				'weekdays',
				'interval'
			]);
		});

		const CASES = [
			{
				what: 'a volume of a minute or two',
				at: (n: number) => fields({ shape: 'volume', minutesPerPeriod: n }),
				path: 'minutesPerPeriod',
				bound: VOLUME.minutesPerPeriod.minValue,
				over: -1,
				says: (min: number) => `${min} minutes is the shortest stretch worth setting aside.`
			},
			{
				what: 'more minutes than a cadence can stand for',
				at: (n: number) => fields({ shape: 'volume', minutesPerPeriod: n, periodDays: 365 }),
				path: 'minutesPerPeriod',
				bound: VOLUME.minutesPerPeriod.maxValue,
				over: 1,
				says: () => 'A year of eight-hour days is as much time as one cadence carries.'
			},
			{
				what: 'a period of no days at all',
				at: (n: number) => fields({ shape: 'volume', periodDays: n, minutesPerPeriod: 5 }),
				path: 'periodDays',
				bound: VOLUME.periodDays.minValue,
				over: -1,
				says: () => 'A day is the shortest a period gets.'
			},
			{
				what: 'a period longer than a year',
				at: (n: number) => fields({ shape: 'volume', periodDays: n }),
				path: 'periodDays',
				bound: VOLUME.periodDays.maxValue,
				over: 1,
				says: () => 'A year is as long as a period gets.'
			},
			{
				what: 'a sitting of under five minutes',
				at: (n: number) => fields({ shape: 'weekdays', minutesPerOccurrence: n }),
				path: 'minutesPerOccurrence',
				bound: WEEKDAYS.minutesPerOccurrence.minValue,
				over: -1,
				says: (min: number) => `${min} minutes is the shortest stretch worth setting aside.`
			},
			{
				what: 'more minutes in a day than a day has',
				at: (n: number) => fields({ shape: 'weekdays', minutesPerOccurrence: n }),
				path: 'minutesPerOccurrence',
				bound: WEEKDAYS.minutesPerOccurrence.maxValue,
				over: 1,
				says: () => "A day only has 24 hours' worth of minutes in it."
			},
			{
				what: 'the -3 somebody typed into “Every (days)”',
				at: (n: number) => fields({ shape: 'interval', everyNDays: n }),
				path: 'everyNDays',
				bound: INTERVAL.everyNDays.minValue,
				over: -1,
				says: () => 'Every day is as often as this comes round.'
			},
			{
				what: 'a gap longer than a year',
				at: (n: number) => fields({ shape: 'interval', everyNDays: n }),
				path: 'everyNDays',
				bound: INTERVAL.everyNDays.maxValue,
				over: 1,
				says: () => 'Once a year is as rare as this gets.'
			}
		] as const;

		for (const c of CASES) {
			it(`says ${c.what} without describing the parser`, () => {
				const bound = c.bound as number;
				expect(bound).toEqual(expect.any(Number));
				// At the bound the form is happy, so the sentence below is the only
				// thing the edge changed.
				expect(cadenceIssues(c.at(bound))).toEqual([]);
				const said = messageAt(c.at(bound + c.over), c.path);
				expect(said).toBe(c.says(bound));
				expect(said).not.toMatch(STOCK_ZOD);
			});
		}

		it('says a title past its ceiling in the same words every long name gets', () => {
			// The fifth of the five. The 160 is not written here — it comes off the
			// request rather than out of this file — but the sentence IS, rather than
			// being built with `tooLong`: asserting the shared helper against itself
			// would move both sides together, and a change to it would leave this
			// green while the form said something else.
			const max = CreateProjectCadenceRequest.shape.title.maxLength ?? 0;
			expect(max).toBeGreaterThan(0);
			const said = messageAt(fields({ title: 'a'.repeat(max + 1) }), 'title');
			expect(said).toBe(`That title is a little long — ${max} characters or fewer.`);
			expect(said).not.toMatch(STOCK_ZOD);
			// And it is still the ONE sentence every long name gets, not a second
			// one that happens to read the same today.
			expect(said).toBe(tooLong('title', max));
		});

		it('leaves the sentences this form owns where they are', () => {
			// An EMPTY field is not a bound — it is a question this form is asking,
			// in words that suit the thing being named. The house map has nothing to
			// say about it and must not start.
			expect(messageAt(fields({ title: '   ' }), 'title')).toBe('Give it a name.');
			expect(messageAt(fields({ shape: 'weekdays', days: [] }), 'days')).toBe(
				'Pick at least one day.'
			);
		});
	});

	// ── The window, which the schema cannot hold ─────────────────────────────
	it('refuses a stop before the start', () => {
		const d = fields({ from: '2026-08-10', to: '2026-08-01' });
		expect(messageAt(d, 'to')).toBe('The stop date comes before the start.');
	});

	it('allows a window that starts and stops on the same day', () => {
		expect(cadenceIssues(fields({ from: '2026-08-10', to: '2026-08-10' }))).toEqual([]);
	});

	it('allows a half-open window', () => {
		expect(cadenceIssues(fields({ from: '2026-08-10' }))).toEqual([]);
		expect(cadenceIssues(fields({ to: '2026-08-10' }))).toEqual([]);
	});
});

describe('requests', () => {
	it('sends the trimmed title and the project it belongs to', () => {
		const parsed = parseCreateRequest(fields({ title: '  Weekly tidy  ' }), 'proj1');
		expect(parsed.success && parsed.data).toEqual({
			projectId: 'proj1',
			title: 'Weekly tidy',
			recurrence: { kind: 'volume', minutesPerPeriod: 120, periodDays: 14 }
		});
	});

	it('omits an unset window on create rather than sending nulls', () => {
		expect(createRequestOf(fields(), 'proj1')).not.toHaveProperty('from');
		expect(createRequestOf(fields(), 'proj1')).not.toHaveProperty('to');
	});

	it('clears a STORED window with an explicit null, since the update merges', () => {
		const payload = updateRequestOf(fields({ from: undefined, to: undefined }), {
			from: '2026-08-01',
			to: '2026-08-31'
		});
		expect(payload).toMatchObject({ from: null, to: null });
	});

	it('omits the window when there was nothing stored to erase', () => {
		const payload = updateRequestOf(fields(), { from: undefined, to: undefined });
		expect(payload).not.toHaveProperty('from');
		expect(payload).not.toHaveProperty('to');
	});

	it('parses the update against the wire shape, nulls included', () => {
		const parsed = parseUpdateRequest(fields({ from: '2026-08-02' }), { from: '2026-08-01' });
		expect(parsed.success && parsed.data).toEqual({
			title: 'The weekly changelog',
			recurrence: { kind: 'volume', minutesPerPeriod: 120, periodDays: 14 },
			from: '2026-08-02'
		});
	});

	it('refuses to build a request the form should have caught', () => {
		expect(parseCreateRequest(fields({ shape: 'interval', everyNDays: -3 }), 'proj1').success).toBe(
			false
		);
	});
});

describe('seedFrom', () => {
	it('preselects the volume arm for a new cadence', () => {
		expect(seedFrom(null).shape).toBe('volume');
	});

	it('round-trips a stored row back through the assembly unchanged', () => {
		const arms: ProjectCadenceRecurrence[] = [
			{ kind: 'volume', minutesPerPeriod: 480, periodDays: 14 },
			{ kind: 'weekdays', days: ['MO', 'WE'], minutesPerOccurrence: 30 },
			{ kind: 'interval', everyNDays: 10, minutesPerOccurrence: 60 }
		];
		for (const recurrence of arms) {
			const row = {
				id: 'c1',
				projectId: 'p1',
				title: 'Standing review',
				recurrence,
				from: '2026-08-01',
				to: '2026-08-31',
				archived: false,
				createdAt: '2026-08-01T00:00:00.000Z'
			};
			const seeded = seedFrom(row);
			expect(cadenceIssues(seeded)).toEqual([]);
			expect(recurrenceOf(seeded)).toEqual(recurrence);
			expect(parseUpdateRequest(seeded, row).success).toBe(true);
		}
	});
});

describe('the schema behind the fields', () => {
	it('reports the same issues the assembly does, on the same paths', () => {
		const bad = fields({ shape: 'interval', everyNDays: -3, title: '' });
		const parsed = CadenceForm.safeParse(bad);
		expect(parsed.success).toBe(false);
		const seen = parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.'));
		expect(new Set(seen)).toEqual(new Set(paths(bad)));
	});

	it('accepts a form with nothing wrong with it', () => {
		expect(CadenceForm.safeParse(fields()).success).toBe(true);
	});

	// A schema carrying a check has to survive superforms' JSON-Schema
	// introspection, and that failure is a THROW at component setup — invisible
	// to `svelte-check`, and it takes the editor with it.
	it('survives the superforms adapters it is handed to', async () => {
		expect(zod4(CadenceForm).defaults).toMatchObject({ shape: 'volume' });
		const result = await zod4Client(CadenceForm).validate(
			fields({ shape: 'interval', everyNDays: -3 }) as never
		);
		expect(result.success).toBe(false);
		expect(result.success ? [] : result.issues.map((i) => i.path?.join('.'))).toEqual([
			'everyNDays'
		]);
	});
});
