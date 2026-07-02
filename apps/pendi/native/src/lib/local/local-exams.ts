import type { ExamPlannerPorts } from '@pendi/engine';
import type { PendiRepositories } from '@pendi/data';
import { EXAM_PRESETS } from '@pendi/presets';
import type {
	ConfirmExamPlanRequest,
	CreateExamPlanRequest,
	OnboardingProfile,
	ScheduleVersion,
	UpdateExamPlanRequest
} from '@pendi/types';
import { LOCAL_USER, type LocalCore } from './local-core';

type Engine = typeof import('@pendi/engine');

/**
 * The on-device exam planner — the same deterministic `createExamPlanner`
 * orchestration the hosted `ExamsService` runs, wired here to @pendi/data repos
 * + the shared `LocalCore`. Exam planning is 100% deterministic (no AI keys), so
 * it must work fully offline: this closes the "AI is a feature, never a gate"
 * gap where create/update/confirm/remove were server-only on-device.
 *
 * The ports mirror `PlansService`/`PursuitsService` exactly so behavior can't
 * fork: `resolveBlocks`/`baseVersion` reproduce PlansService (seed a base
 * version on first use), `pursuits.create` routes through `core.createPursuit`
 * (nature defaults, log seeding) and `pursuits.update` through the repo patch —
 * exactly the paths the manual pursuit UI uses, so exam `exam`/`targetDate`
 * persist identically.
 */
export function makeLocalExams(repos: PendiRepositories, engine: Engine, core: LocalCore) {
	const baseVersion = (profile: OnboardingProfile): ScheduleVersion => ({
		id: crypto.randomUUID(),
		priority: 0,
		validFrom: core.todayStr(),
		validUntil: null,
		blocks: engine.buildBaseSchedule(profile),
		source: 'profile',
		createdAt: core.nowIso()
	});

	const ports: ExamPlannerPorts = {
		profiles: { get: () => repos.profiles.get(LOCAL_USER) },
		schedules: {
			append: (_u, version) => repos.schedules.append(LOCAL_USER, version)
		},
		examPlans: {
			listByUser: () => repos.examPlans.listByUser(LOCAL_USER),
			save: (_u, plan) => repos.examPlans.save(LOCAL_USER, plan),
			remove: (_u, id) => repos.examPlans.remove(LOCAL_USER, id)
		},
		reminders: {
			createFor: (_u, r) => repos.reminders.createFor(LOCAL_USER, r),
			removeByEntity: (_u, kind, id) => repos.reminders.removeByEntity(LOCAL_USER, kind, id)
		},
		pursuits: {
			list: () => repos.pursuits.listByUser(LOCAL_USER),
			// Route through the shared core so exam pursuits get the same nature
			// defaults + creation log the manual pursuit form does.
			create: (_u, req) => core.createPursuit(req),
			// The exam flow only ever patches { exam, targetDate } (no status), so a
			// plain repo patch matches PursuitsService.update for these inputs; throw
			// on a missing pursuit exactly as the server does.
			update: async (_u, id, patch) => {
				const updated = await repos.pursuits.patch(LOCAL_USER, id, patch);
				if (!updated) throw new Error('No such pursuit');
				return updated;
			},
			remove: (_u, id) => repos.pursuits.remove(LOCAL_USER, id)
		},
		// Mirror PlansService.resolveBlocks: seed a base version on first use, then
		// resolve the effective blocks for the date.
		resolveBlocks: async (_u, profile, date) => {
			const versions = await repos.schedules.listByUser(LOCAL_USER);
			if (versions.length === 0) {
				const base = baseVersion(profile);
				await repos.schedules.append(LOCAL_USER, base);
				versions.push(base);
			}
			const resolved = engine.resolveSchedule(versions, date);
			return resolved ? resolved.blocks : engine.buildBaseSchedule(profile);
		},
		baseVersion,
		now: core.nowIso,
		today: core.todayStr,
		uuid: () => crypto.randomUUID()
	};

	const planner = engine.createExamPlanner(ports, EXAM_PRESETS);

	return {
		getExamPlans: () => repos.examPlans.listByUser(LOCAL_USER),
		createExamPlan: (input: CreateExamPlanRequest) => planner.create(LOCAL_USER, input),
		updateExamPlan: (id: string, patch: UpdateExamPlanRequest) =>
			planner.update(LOCAL_USER, id, patch),
		confirmExamPlan: (id: string, input: ConfirmExamPlanRequest) =>
			planner.confirm(LOCAL_USER, id, input),
		deleteExamPlan: (id: string) => planner.remove(LOCAL_USER, id)
	};
}

export type LocalExams = ReturnType<typeof makeLocalExams>;
