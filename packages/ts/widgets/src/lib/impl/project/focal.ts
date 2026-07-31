/**
 * ONE project, today's layer — the pure core behind the project widget.
 *
 * Everything here answers a single question: *what is the one piece of project
 * work this day holds, and what did the person actually do on it?* It is
 * deliberately incapable of answering anything wider.
 *
 * **Why one.** Implementation intentions — a when/where/how plan, which is what
 * a day planner emits — help with ONE goal and do nothing or harm across a set:
 * people who planned six goals were LESS committed than people who merely
 * intended six, and the threshold where the benefit vanishes is three (Dalton &
 * Spiller 2012; docs/WELLBEING_EVIDENCE.md §4.3). And a standing portfolio
 * roll-up — "7 active projects", ranked completion percentages — manufactures
 * the perceived competition that goal conflict measures against distress
 * (r = .30, strongest in adults) while adding nothing anyone can act on (§4.4).
 * So this returns a focal project or nothing: never a list, never a count,
 * never a score. Cross-project TRUTH still belongs in Pendi — surfaced once, at
 * the moment of commitment, with the honest levers attached — but that is the
 * projects surface's job, not a tile someone lives beside.
 *
 * **Why behaviour and not outcomes.** Progress monitoring is the strongest
 * experimental finding in the canon (d⁺ = 0.40 over 138 randomised
 * experiments), but self-monitoring of OUTCOMES measured β = −0.47 in
 * app-based trials (Harkin 2016; Patterson 2022; §4.8). So the only number
 * offered here is minutes the person themselves logged — what they did — never
 * a completion percentage, a health grade, or a countdown to a target date.
 *
 * Pure and framework-free: no Svelte, no DOM, no clock read that isn't passed
 * in, so the rules above are unit-testable.
 */
import { precisionFor } from '@pendi/types';
import type {
	GeneratedDayPlan,
	OnboardingProfile,
	PlanBlock,
	Project,
	ProjectStep
} from '@pendi/types';
import { pickTodayProject, projectRefOfUid, sortSteps } from '@pendi/engine';
import { spanOfBlock } from '../../rough.js';

/** The projects slice a widget receives on its context. */
export interface ProjectsSlice {
	list: Project[];
	steps: Record<string, ProjectStep[]>;
}

export interface FocalProject {
	project: Project;
	/** The step today is for. Absent when the project has no startable step. */
	step?: ProjectStep;
	/** Today's placed session, when the day actually holds one. */
	block?: PlanBlock;
	/** True when `step` is waiting on unfinished dependencies rather than ready.
	 *  Named, never hidden: a step severed from its blockers is the thing that
	 *  gets delayed forever (§0.0). */
	waiting: boolean;
	/** Titles of the unfinished steps `step` waits on. */
	blockers: string[];
	/** The few steps queued behind this one — the project's own next layer, so
	 *  the sub-goal is never severed from what it serves. Bounded, unordered by
	 *  any score, and NEVER accompanied by a "3 of 8" (that is the completion
	 *  percentage §4.4 rules out). */
	upcoming: ProjectStep[];
	/** Minutes the person LOGGED on this project on the viewed day. */
	loggedTodayMin: number;
	/** Whether a number may be shown at all — see {@link isMeasurable}. */
	measurable: boolean;
}

/**
 * May Pendi put a number on this project unprompted? Only when the person
 * declared it work-register.
 *
 * A visible counter on an intrinsically enjoyable activity lowered both
 * enjoyment and subjective wellbeing; consent did not protect, and users chose
 * it anyway while forecasting the opposite (Etkin 2016; §4.1). So the judgment
 * belongs in the default.
 *
 * **UNSTATED counts as "no", not "yes".** `precisionFor` answers three ways on
 * purpose, and `!== 'window'` would fold `['personal']`, `['social']` and an
 * empty set — everything the person never classified, including the set
 * `toggleNature` leaves behind when they deselect everything — onto the
 * measured side. §8.1 says the opposite: when in doubt, default to the
 * unstructured treatment. A clock has a rendering excuse for guessing (a
 * timeline must draw something); a counter has none, because "no tally" is a
 * state this surface already renders happily.
 */
export function isMeasurable(project: Project): boolean {
	return precisionFor(project.nature) === 'slot';
}

/** Local calendar day of an instant, as `yyyy-mm-dd`.
 *
 *  A log entry's `at` is an instant (UTC); the viewed `date` is the person's
 *  local day. Comparing `at.slice(0, 10)` against it silently mis-files every
 *  evening session west of Greenwich, so the instant is resolved in the
 *  viewer's own zone — the same `en-CA` formatting the engine uses for
 *  `todayInTz`, and no millisecond arithmetic anywhere. */
export function localDayOf(at: string): string {
	const d = new Date(at);
	if (Number.isNaN(d.getTime())) return at.slice(0, 10);
	try {
		return new Intl.DateTimeFormat('en-CA').format(d);
	} catch {
		return at.slice(0, 10);
	}
}

/** Minutes logged against a project on one local day (corrections are negative
 *  deltas, so they subtract; never below zero). */
export function loggedMinOn(project: Project, date: string): number {
	let total = 0;
	for (const entry of project.log ?? []) {
		if (localDayOf(entry.at) === date) total += entry.deltaMin;
	}
	return Math.max(0, Math.round(total));
}

/** Is this a placed project session? */
const isProjectBlock = (b: PlanBlock) => b.uid.startsWith('project-');

/**
 * The session the day actually holds — the truth beats any ranking, because a
 * placed block is what the person will see on their timeline. With several,
 * the one still ahead wins (`nowMin`, when the viewed day is today); otherwise
 * the day's first, so a past day reads as what it was.
 */
function placedSession(
	blocks: PlanBlock[],
	slice: ProjectsSlice,
	nowMin?: number
): { project: Project; step?: ProjectStep; block: PlanBlock } | null {
	const ids = slice.list.map((p) => p.id);
	const sessions = blocks
		.filter(isProjectBlock)
		.map((block) => ({ block, ref: projectRefOfUid(block.uid, ids) }))
		.filter((s): s is { block: PlanBlock; ref: { projectId: string; stepId: string } } => !!s.ref)
		.sort((a, b) => spanOfBlock(a.block).start - spanOfBlock(b.block).start);
	if (!sessions.length) return null;
	const live = nowMin == null ? undefined : sessions.find((s) => spanOfBlock(s.block).end > nowMin);
	const chosen = live ?? sessions[0];
	const project = slice.list.find((p) => p.id === chosen.ref.projectId);
	if (!project) return null;
	const step = (slice.steps[project.id] ?? []).find((s) => s.id === chosen.ref.stepId);
	return { project, step, block: chosen.block };
}

/**
 * The project's next unstarted steps, excluding the focal one.
 *
 * The default bound is a SANITY cap on the array, not a design decision: how
 * many of these a surface shows is a question about the box it has (the widget
 * asks `rowsIn`), and a hard 3 here silently capped a 616 × 932 tile at three
 * rows of road-ahead while two thirds of it stayed empty. Callers that want a
 * specific number still pass one.
 */
const QUEUE_CAP = 12;
function upcomingSteps(steps: ProjectStep[], focalId?: string, limit = QUEUE_CAP): ProjectStep[] {
	try {
		return sortSteps(steps)
			.filter((s) => s.status !== 'done' && s.id !== focalId)
			.slice(0, limit);
	} catch {
		return [];
	}
}

export interface FocalInput {
	projects?: ProjectsSlice;
	plan?: GeneratedDayPlan | null;
	profile?: OnboardingProfile | null;
	/** The viewed day, `yyyy-mm-dd`. */
	date: string;
	/** Minutes-of-day now, passed only when the viewed day IS today. Chooses
	 *  between several placed sessions; absent, the day's first one stands. */
	nowMin?: number;
}

/**
 * The one project this day is about, or null.
 *
 * Two sources, in order: the session the day already holds, then — when the day
 * holds none — the engine's own single pick for the date (`pickTodayProject`,
 * the same WSJF+EDD ranking the placer uses, so the tile and the timeline can
 * never name different projects for different reasons). It proposes nothing
 * else: no second project, no "also today", no roll-up.
 */
export function focalProjectFor(input: FocalInput): FocalProject | null {
	const slice = input.projects;
	if (!slice?.list.length) return null;

	const placed = placedSession(input.plan?.blocks ?? [], slice, input.nowMin);
	if (placed) {
		// A placed session can still be waiting: the engine keeps a not-yet-startable
		// step in the day's ideal shape rather than surrendering it to free time, and
		// writes what it waits on onto the block (`PlanBlock.blockedBy`). That is
		// exactly the case where naming the dependency matters most, so it is read
		// here rather than left to the pick path.
		const waits = placed.block.blockedBy?.trim();
		return assemble(placed.project, slice, input.date, {
			step: placed.step,
			block: placed.block,
			waiting: !!waits,
			blockers: waits ? [waits] : []
		});
	}

	try {
		const pick = pickTodayProject(
			slice.list,
			slice.steps,
			input.date,
			undefined,
			input.profile?.commitments,
			input.profile ?? undefined
		);
		if (!pick) return null;
		return assemble(pick.project, slice, input.date, {
			step: pick.step,
			waiting: pick.waiting,
			blockers: pick.blockers
		});
	} catch {
		// A malformed project (a dependency cycle that slipped through) must not
		// take the dashboard down with it.
		return null;
	}
}

function assemble(
	project: Project,
	slice: ProjectsSlice,
	date: string,
	extra: { step?: ProjectStep; block?: PlanBlock; waiting?: boolean; blockers?: string[] }
): FocalProject {
	return {
		project,
		...(extra.step ? { step: extra.step } : {}),
		...(extra.block ? { block: extra.block } : {}),
		waiting: extra.waiting ?? false,
		blockers: extra.blockers ?? [],
		upcoming: upcomingSteps(slice.steps[project.id] ?? [], extra.step?.id),
		loggedTodayMin: loggedMinOn(project, date),
		measurable: isMeasurable(project)
	};
}

/**
 * The project (and, when the row points at a placed session, the exact step) a
 * fulfillment row is about — so a project row can name its real next step and
 * lead somewhere instead of dead-ending in a sentence.
 *
 * Both row ids are matched against the KNOWN project ids rather than split on
 * dashes, exactly as `projectRefOfUid` does, because a record id may itself
 * contain them. Null for any other row.
 */
export function projectOfRow(
	row: { signal: string; id: string; blockUid?: string },
	slice: ProjectsSlice | undefined
): { project: Project; step?: ProjectStep } | null {
	if (row.signal !== 'project' || !slice?.list.length) return null;
	const ids = slice.list.map((p) => p.id);
	if (row.blockUid) {
		const ref = projectRefOfUid(row.blockUid, ids);
		if (ref) {
			const project = slice.list.find((p) => p.id === ref.projectId);
			if (!project) return null;
			const step = (slice.steps[project.id] ?? []).find((s) => s.id === ref.stepId);
			return { project, ...(step ? { step } : {}) };
		}
	}
	const prefix = 'reach-project-';
	if (row.id.startsWith(prefix)) {
		const id = row.id.slice(prefix.length);
		const project = slice.list.find((p) => p.id === id);
		if (project) {
			const step = upcomingSteps(slice.steps[project.id] ?? [], undefined, 1)[0];
			return { project, ...(step ? { step } : {}) };
		}
	}
	return null;
}

/** A duration said the way a person says it: "45m", "1h", "1h 30m". */
export function shortDuration(min: number): string {
	const total = Math.max(0, Math.round(min));
	if (total < 60) return `${total}m`;
	const h = Math.floor(total / 60);
	const m = total % 60;
	return m ? `${h}h ${m}m` : `${h}h`;
}
