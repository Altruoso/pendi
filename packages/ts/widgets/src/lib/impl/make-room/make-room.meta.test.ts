/**
 * What the Make-room tile is allowed to show beside a row's title.
 *
 * Every row here is built by the REAL `composeFulfillment`, never by a copy of
 * its prose: the defect this file exists to prevent was a `metaOf` that decided
 * "is this a due phrase?" by testing whether the reason starts with the title,
 * which is TRUE for a rhythm row too — so the tile silently re-admitted the
 * whole explanatory sentence the density wave exists to delete, on a path the
 * gallery fixture (`getRhythms: async () => []`) never exercises. A test built
 * on hand-copied strings could not have caught it, and cannot catch the next one
 * either. If the engine rewords a family, this file fails.
 */
import { describe, expect, it } from 'vitest';
import {
	PlanBlock,
	type GeneratedDayPlan,
	type OnboardingProfile,
	type Project,
	type ProjectStep,
	type QuotaReport,
	type Reminder,
	type Rhythm,
	type Todo
} from '@pendi/types';
import { composeFulfillment, type FulfillmentRow } from '@pendi/engine';
import { dueLabel, metaOf, type MetaContext } from './make-room.meta.js';

const DATE = '2026-06-24';
const NO_PROFILE = {} as OnboardingProfile;

const plan = (blocks: unknown[] = [], quota?: QuotaReport): GeneratedDayPlan =>
	({ blocks, quota }) as unknown as GeneratedDayPlan;

const block = (uid: string, title: string) =>
	PlanBlock.parse({
		id: uid,
		uid,
		title,
		start: `${DATE}T19:00:00.000Z`,
		end: `${DATE}T19:45:00.000Z`
	});

const todo = (id: string, title: string, deadline?: string): Todo =>
	({ id, title, status: 'open', deadline, priority: 3 }) as Todo;

const reminder = (id: string, message: string, dueAt: string): Reminder =>
	({ id, message, status: 'pending', dueAt, priority: 3 }) as Reminder;

const rhythm = (label: string, lastDoneAt?: string): Rhythm =>
	({
		id: `rid-${label}`,
		label,
		category: 'hobby',
		cadenceDays: 7,
		lastDoneAt,
		tags: [],
		archived: false,
		createdAt: '2026-01-01T00:00:00.000Z'
	}) as Rhythm;

const project = (id: string, title: string, targetDate: string): Project =>
	({
		id,
		title,
		status: 'active',
		targetDate,
		nature: ['obligation'],
		dailyBudgetMin: 30,
		log: [],
		createdAt: '2026-01-01T00:00:00.000Z'
	}) as unknown as Project;

/** Enough default steps (te ≈ 64 min each, 30 min/day) that every project below
 *  projects a finish well past its target — `composeFulfillment` only raises a
 *  project row for an `at-risk`/`behind` one, so a project with no steps at all
 *  is healthy and produces nothing to test. */
const stepsFor = (projectId: string, n = 8): ProjectStep[] =>
	Array.from(
		{ length: n },
		(_, i) =>
			({
				id: `${projectId}-s${i}`,
				projectId,
				title: `Step ${i}`,
				order: i,
				dependsOn: [],
				status: 'todo',
				loggedMin: 0,
				createdAt: '2026-01-01T00:00:00.000Z'
			}) as unknown as ProjectStep
	);

/** The engine's own day formatting (`fmtDay`), reproduced so the expectation is
 *  the RUNNER's locale rather than a hard-coded "Jul 5" that passes in one
 *  timezone and fails in the next. */
const fmtDay = (day: string) =>
	new Date(Date.parse(`${day}T00:00:00`)).toLocaleDateString(undefined, {
		month: 'short',
		day: 'numeric'
	});

/** A `MetaContext` over a fixed set of projects — what the widget builds from
 *  `ctx.projects.list`, which is the very list it feeds the engine. */
const ctxFor = (projects: Project[] = []): MetaContext => ({
	date: DATE,
	projectTarget: (id) => projects.find((p) => p.id === id)?.targetDate
});

const rowsOf = (input: Partial<Parameters<typeof composeFulfillment>[0]>): FulfillmentRow[] =>
	composeFulfillment({
		plan: plan(),
		profile: NO_PROFILE,
		date: DATE,
		maxReach: 20,
		...input
	});

const bySignal = (rows: FulfillmentRow[], signal: string) =>
	rows.filter((r) => r.signal === signal);

describe('metaOf — the datum a row keeps', () => {
	it('gives a to-do every branch of the engine’s own due phrasing, and nothing else', () => {
		const rows = rowsOf({
			todos: [
				todo('t-none', 'Sort the shed'),
				todo('t-over', 'Send the studio invoice', '2026-06-20'),
				todo('t-today', 'Water the plants', DATE),
				todo('t-tomo', 'Book the dentist', '2026-06-25'),
				todo('t-week', 'Reply to Sam', '2026-06-28'),
				todo('t-far', 'Order watercolour paper', '2026-07-05')
			]
		});
		const meta = Object.fromEntries(
			bySignal(rows, 'todo').map((r) => [r.id.replace('reach-todo-', ''), metaOf(r, ctxFor())])
		);
		expect(meta).toEqual({
			// No deadline is no datum — the engine's reason is bare `<title>.`
			't-none': '',
			't-over': 'overdue',
			't-today': 'due today',
			't-tomo': 'due tomorrow',
			't-week': 'due in 4 days',
			't-far': `due ${fmtDay('2026-07-05')}`
		});
	});

	it('treats a reminder exactly like a to-do (same `dueReason` producer)', () => {
		const rows = rowsOf({
			reminders: [reminder('r1', 'Call the landlord', `${DATE}T09:00:00.000Z`)]
		});
		const [row] = bySignal(rows, 'reminder');
		expect(row).toBeDefined();
		expect(metaOf(row, ctxFor())).toBe('due today');
	});

	/**
	 * THE REGRESSION THIS FILE IS FOR. A rhythm's reason is
	 * `"<label> — last done 9 days ago. <cta>"` — it starts with the title, so a
	 * prefix test passes it and the tile renders the CTA as a truncated second
	 * line behind an orphan em dash, with its question mark shaved off.
	 */
	it('shows NOTHING for a rhythm row — its reason is a gloss, however it starts', () => {
		const rows = rowsOf({
			rhythms: [rhythm('Watercolour', '2026-06-01'), rhythm('Call Mum')]
		});
		const rhythmRows = bySignal(rows, 'rhythm');
		expect(rhythmRows.length).toBe(2);
		for (const r of rhythmRows) {
			// The trap, spelled out: the engine really does prefix the title.
			expect(r.reason.startsWith(r.prefill!.title)).toBe(true);
			expect(metaOf(r, ctxFor())).toBe('');
		}
	});

	it('shows nothing for the quota reach rows (you-time / social are pure gloss)', () => {
		const rows = rowsOf({
			plan: plan([], {
				sleep: { plannedMin: 480, targetMin: 480, state: 'ok' },
				youTime: { plannedMin: 0, targetMin: 200, state: 'under' },
				social: { plannedMin: 0, targetMin: 60, state: 'under' }
			} as QuotaReport)
		});
		const quotaRows = rows.filter((r) => r.signal === 'youTime' || r.signal === 'social');
		expect(quotaRows.length).toBe(2);
		expect(quotaRows.map((r) => metaOf(r, ctxFor()))).toEqual(['', '']);
	});

	it('shows nothing for keep rows — they are already on the day', () => {
		const rows = rowsOf({
			plan: plan([
				block('pursuit-push-abc', 'Silksong'),
				block('release-xyz', 'Severance S2E3'),
				block('nap', 'Nap')
			])
		});
		const keep = rows.filter((r) => r.kind === 'keep');
		expect(keep.length).toBe(3);
		expect(keep.map((r) => metaOf(r, ctxFor()))).toEqual(['', '', '']);
	});

	it('gives a project row its deadline, which its reason buries mid-sentence', () => {
		const late = project('p-late', 'Kitchen rebuild', '2026-06-10');
		const today = project('p-today', 'Portfolio rebuild', DATE);
		const soon = project('p-soon', 'Book cover', '2026-07-06');
		const projects = [late, today, soon];
		const rows = rowsOf({
			projects,
			projectSteps: Object.fromEntries(projects.map((p) => [p.id, stepsFor(p.id)]))
		});
		const projectRows = bySignal(rows, 'project');
		expect(projectRows.length).toBe(3);
		const meta = Object.fromEntries(
			projectRows.map((r) => [r.id.replace('reach-project-', ''), metaOf(r, ctxFor(projects))])
		);
		expect(meta).toEqual({
			'p-late': 'past its target',
			'p-today': 'due today',
			'p-soon': 'due in 12 days'
		});
		// And the reason really is unsliceable: the label is "A session on X" while
		// the reason opens with "X", so no prefix/suffix rule could have found it.
		for (const r of projectRows) {
			expect(r.prefill!.title.startsWith('A session on ')).toBe(true);
			expect(r.reason.startsWith(r.prefill!.title)).toBe(false);
		}
	});

	it('never leaves a dangling separator or a bare fragment behind', () => {
		const proj = project('p', 'Kitchen rebuild', '2026-06-10');
		const rows = rowsOf({
			todos: [todo('t', 'Sort the shed', '2026-06-25')],
			reminders: [reminder('r', 'Call the landlord', `${DATE}T09:00:00.000Z`)],
			rhythms: [rhythm('Yoga', '2026-05-01')],
			projects: [proj],
			projectSteps: { p: stepsFor('p') }
		});
		for (const r of rows) {
			const m = metaOf(r, ctxFor([proj]));
			if (!m) continue;
			expect(m).toBe(m.trim());
			expect(m).not.toMatch(/^[—–\-,]/);
			// A datum, not a sentence: no terminal punctuation and no second clause.
			expect(m).not.toMatch(/[.?!]$/);
			expect(m.split(' ').length).toBeLessThanOrEqual(5);
		}
	});
});

describe('dueLabel — the relative phrasing projects borrow', () => {
	it('reads a day against the viewed day, warmly, at every distance', () => {
		expect(dueLabel('2026-06-01', DATE)).toBe('past its target');
		expect(dueLabel(DATE, DATE)).toBe('due today');
		expect(dueLabel('2026-06-25', DATE)).toBe('due tomorrow');
		expect(dueLabel('2026-07-24', DATE)).toBe('due in 30 days');
	});

	it('survives a malformed date rather than rendering NaN at a user', () => {
		expect(dueLabel('not-a-day', DATE)).toBe('');
	});
});
