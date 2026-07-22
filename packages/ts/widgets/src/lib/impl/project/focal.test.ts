import { describe, it, expect } from 'vitest';
import type { GeneratedDayPlan, PlanBlock, Project, ProjectStep } from '@pendi/types';
import {
	focalProjectFor,
	isMeasurable,
	loggedMinOn,
	localDayOf,
	projectOfRow,
	shortDuration
} from './focal.js';
import { spanOfBlock } from '../../rough.js';

const DATE = '2026-07-21';

function project(over: Partial<Project> = {}): Project {
	return {
		id: 'p1',
		title: 'Thesis',
		status: 'active',
		nature: ['obligation'],
		log: [],
		createdAt: '2026-06-01T09:00:00Z',
		...over
	};
}

function step(over: Partial<ProjectStep> = {}): ProjectStep {
	return {
		id: 's1',
		projectId: 'p1',
		title: 'Outline chapter two',
		order: 0,
		dependsOn: [],
		status: 'todo',
		loggedMin: 0,
		createdAt: '2026-06-01T09:00:00Z',
		...over
	};
}

/** The engine writes blocks as `date + wall clock` (`isoAt`); only the fields
 *  focal.ts actually reads are needed here. */
function block(uid: string, start: string, end: string, over: Partial<PlanBlock> = {}): PlanBlock {
	return {
		uid,
		title: 'Session',
		start: `${DATE}T${start}:00Z`,
		end: `${DATE}T${end}:00Z`,
		kind: 'work',
		...over
	} as PlanBlock;
}

const plan = (blocks: PlanBlock[]) => ({ blocks }) as GeneratedDayPlan;

describe('spanOfBlock — wall clock, unfolded past midnight', () => {
	it('reads the minutes of day', () => {
		expect(spanOfBlock(block('project-p1-s1', '09:00', '10:30'))).toEqual({
			start: 540,
			end: 630
		});
	});

	it('never returns a negative span for a block that crosses midnight', () => {
		expect(spanOfBlock(block('project-p1-s1', '23:20', '00:40'))).toEqual({
			start: 1400,
			end: 1480
		});
	});
});

describe('focalProjectFor — one project, never a portfolio', () => {
	it('is null with no projects at all', () => {
		expect(focalProjectFor({ date: DATE })).toBeNull();
		expect(focalProjectFor({ date: DATE, projects: { list: [], steps: {} } })).toBeNull();
	});

	it('prefers the session the day actually holds, resolved to its step', () => {
		const p = project();
		const s = step();
		const focal = focalProjectFor({
			date: DATE,
			projects: { list: [p], steps: { p1: [s] } },
			plan: plan([block('project-p1-s1', '09:00', '10:00')])
		});
		expect(focal?.project.id).toBe('p1');
		expect(focal?.step?.id).toBe('s1');
		expect(focal?.block?.uid).toBe('project-p1-s1');
	});

	it('never returns a second project, even when the day holds two sessions', () => {
		const a = project({ id: 'p1', title: 'Thesis' });
		const b = project({ id: 'p2', title: 'Kitchen' });
		const focal = focalProjectFor({
			date: DATE,
			projects: {
				list: [a, b],
				steps: { p1: [step()], p2: [step({ id: 's2', projectId: 'p2' })] }
			},
			plan: plan([
				block('project-p1-s1', '09:00', '10:00'),
				block('project-p2-s2', '14:00', '15:00')
			])
		});
		// A single object, and the day's first session when no clock is given.
		expect(focal?.project.id).toBe('p1');
		expect(Object.keys(focal ?? {})).not.toContain('others');
	});

	it('moves to the session still ahead once the earlier one has passed', () => {
		const a = project({ id: 'p1' });
		const b = project({ id: 'p2' });
		const focal = focalProjectFor({
			date: DATE,
			nowMin: 12 * 60,
			projects: {
				list: [a, b],
				steps: { p1: [step()], p2: [step({ id: 's2', projectId: 'p2' })] }
			},
			plan: plan([
				block('project-p1-s1', '09:00', '10:00'),
				block('project-p2-s2', '14:00', '15:00')
			])
		});
		expect(focal?.project.id).toBe('p2');
	});

	it('keeps the live session while it is still running', () => {
		const focal = focalProjectFor({
			date: DATE,
			nowMin: 9 * 60 + 30,
			projects: { list: [project()], steps: { p1: [step()] } },
			plan: plan([block('project-p1-s1', '09:00', '10:00')])
		});
		expect(focal?.block?.uid).toBe('project-p1-s1');
	});

	it('falls back to the engine pick when the day holds no session', () => {
		const focal = focalProjectFor({
			date: DATE,
			projects: { list: [project()], steps: { p1: [step()] } },
			plan: plan([])
		});
		expect(focal?.project.id).toBe('p1');
		expect(focal?.step?.id).toBe('s1');
		expect(focal?.block).toBeUndefined();
	});

	it('ignores a project block whose project the caller does not hold', () => {
		const focal = focalProjectFor({
			date: DATE,
			projects: { list: [project()], steps: { p1: [step()] } },
			plan: plan([block('project-ghost-s9', '09:00', '10:00')])
		});
		// Falls through to the pick rather than inventing a project.
		expect(focal?.project.id).toBe('p1');
		expect(focal?.block).toBeUndefined();
	});

	it('lists the steps behind the focal one, without the focal one or done work', () => {
		const steps = [
			step({ id: 's1', order: 0 }),
			step({ id: 's2', order: 1, title: 'Draft' }),
			step({ id: 's3', order: 2, title: 'Shipped', status: 'done' }),
			step({ id: 's4', order: 3, title: 'Revise' })
		];
		const focal = focalProjectFor({
			date: DATE,
			projects: { list: [project()], steps: { p1: steps } },
			plan: plan([block('project-p1-s1', '09:00', '10:00')])
		});
		expect(focal?.upcoming.map((s) => s.id)).toEqual(['s2', 's4']);
	});
});

describe('focalProjectFor — §4.1: no counters on leisure-register work', () => {
	it('marks an obligation-register project measurable', () => {
		const focal = focalProjectFor({
			date: DATE,
			projects: { list: [project({ nature: ['obligation'] })], steps: { p1: [step()] } },
			plan: plan([])
		});
		expect(focal?.measurable).toBe(true);
	});

	it('refuses to measure a project the person called leisure', () => {
		const focal = focalProjectFor({
			date: DATE,
			projects: { list: [project({ nature: ['leisure'] })], steps: { p1: [step()] } },
			plan: plan([])
		});
		expect(focal?.measurable).toBe(false);
	});

	it('keeps owed-but-pleasant time measurable, since obligation wins the tie', () => {
		const focal = focalProjectFor({
			date: DATE,
			projects: { list: [project({ nature: ['obligation', 'leisure'] })], steps: { p1: [step()] } },
			plan: plan([])
		});
		expect(focal?.measurable).toBe(true);
	});

	// §8.1: when in doubt, default to the unstructured treatment. UNSTATED is
	// doubt, and a counter has no rendering excuse for guessing.
	it('refuses to measure a project whose register was never stated', () => {
		for (const nature of [['personal'], ['social'], ['personal', 'social'], []] as const) {
			const focal = focalProjectFor({
				date: DATE,
				projects: { list: [project({ nature: [...nature] })], steps: { p1: [step()] } },
				plan: plan([])
			});
			expect(focal?.measurable, nature.join('+') || '(none)').toBe(false);
		}
	});

	it('isMeasurable answers the same way on its own', () => {
		expect(isMeasurable(project({ nature: ['obligation'] }))).toBe(true);
		expect(isMeasurable(project({ nature: ['leisure'] }))).toBe(false);
		expect(isMeasurable(project({ nature: ['personal'] }))).toBe(false);
		expect(isMeasurable(project({ nature: [] }))).toBe(false);
	});
});

describe('focalProjectFor — a placed session can still be waiting', () => {
	it('names what a placed-but-blocked session waits on', () => {
		const focal = focalProjectFor({
			date: DATE,
			projects: { list: [project()], steps: { p1: [step()] } },
			plan: plan([
				block('project-p1-s1', '09:00', '10:00', { blockedBy: 'Get the brief signed off' })
			])
		});
		expect(focal?.waiting).toBe(true);
		expect(focal?.blockers).toEqual(['Get the brief signed off']);
	});

	it('treats an empty blockedBy as startable', () => {
		const focal = focalProjectFor({
			date: DATE,
			projects: { list: [project()], steps: { p1: [step()] } },
			plan: plan([block('project-p1-s1', '09:00', '10:00', { blockedBy: '  ' })])
		});
		expect(focal?.waiting).toBe(false);
		expect(focal?.blockers).toEqual([]);
	});
});

describe('loggedMinOn — behaviour, not outcomes', () => {
	// Noon UTC so the local calendar day matches in every zone the test runner
	// might sit in (offsets beyond ±12h are the only exception).
	const at = (hhmm: string, day = DATE) => `${day}T${hhmm}:00Z`;

	it('sums only the viewed day, and corrections subtract', () => {
		const p = project({
			log: [
				{ at: at('12:00'), deltaMin: 45, source: 'user' },
				{ at: at('12:30'), deltaMin: -15, source: 'user' },
				{ at: at('12:00', '2026-07-20'), deltaMin: 90, source: 'user' }
			]
		});
		expect(loggedMinOn(p, DATE)).toBe(30);
	});

	it('never reports a negative tally', () => {
		const p = project({ log: [{ at: at('12:00'), deltaMin: -20, source: 'user' }] });
		expect(loggedMinOn(p, DATE)).toBe(0);
	});

	it('is zero for a project with no log', () => {
		expect(loggedMinOn(project(), DATE)).toBe(0);
	});

	it('degrades to the ISO prefix on an unparseable instant', () => {
		expect(localDayOf('rubbish')).toBe('rubbish');
	});
});

describe('projectOfRow — a fulfillment row that leads somewhere', () => {
	const slice = {
		list: [project(), project({ id: 'p2', title: 'Kitchen' })],
		steps: {
			p1: [step()],
			p2: [step({ id: 's2', projectId: 'p2', title: 'Pick tiles' })]
		}
	};

	it('resolves a keep row through its placed block uid', () => {
		const hit = projectOfRow(
			{ signal: 'project', id: 'project-p1-s1', blockUid: 'project-p1-s1' },
			slice
		);
		expect(hit?.project.id).toBe('p1');
		expect(hit?.step?.id).toBe('s1');
	});

	it('resolves a reach row through its project id, naming the next step', () => {
		const hit = projectOfRow({ signal: 'project', id: 'reach-project-p2' }, slice);
		expect(hit?.project.id).toBe('p2');
		expect(hit?.step?.title).toBe('Pick tiles');
	});

	it('ignores rows that are not about a project', () => {
		expect(projectOfRow({ signal: 'rhythm', id: 'reach-rhythm-walk' }, slice)).toBeNull();
	});

	it('is null for a project the caller does not hold', () => {
		expect(projectOfRow({ signal: 'project', id: 'reach-project-gone' }, slice)).toBeNull();
		expect(
			projectOfRow({ signal: 'project', id: 'x', blockUid: 'project-gone-s1' }, slice)
		).toBeNull();
	});

	it('is null without a projects slice', () => {
		expect(projectOfRow({ signal: 'project', id: 'reach-project-p1' }, undefined)).toBeNull();
	});
});

describe('shortDuration', () => {
	it('says minutes, hours and both', () => {
		expect(shortDuration(45)).toBe('45m');
		expect(shortDuration(60)).toBe('1h');
		expect(shortDuration(90)).toBe('1h 30m');
		expect(shortDuration(-5)).toBe('0m');
	});
});
