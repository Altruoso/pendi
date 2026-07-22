import type { PendiRepositories } from '@pendi/data';
import type {
	CreateProjectRequest,
	CreateProjectStepRequest,
	LogProjectStepRequest,
	Project,
	ProjectDetail,
	ProjectListItem,
	ProjectLogEntry,
	ProjectStep,
	ReorderProjectStepsRequest,
	ReorderProjectsRequest,
	UpdateProjectRequest,
	UpdateProjectStepRequest
} from '@pendi/types';
import { LOCAL_USER, type LocalCore } from './local-core';

type Engine = typeof import('@pendi/engine');

/** Shelf order: the user's drag order wins; undragged projects sink, oldest
 *  first (mirrors ProjectsService.shelfOrder / sortPursuits). */
const shelfOrder = (a: Project, b: Project): number => {
	const ao = a.sortOrder ?? Number.MAX_SAFE_INTEGER;
	const bo = b.sortOrder ?? Number.MAX_SAFE_INTEGER;
	return ao !== bo ? ao - bo : a.createdAt.localeCompare(b.createdAt);
};

/**
 * The on-device projects surface — the same eleven methods PendiClient exposes
 * for multi-step tracking, mirroring the hosted `ProjectsService` line for line
 * so behavior can never fork: same engine calls (all schedule math — PERT
 * effort, CPM float, the CCPM buffer, Monte Carlo finish range — lives in
 * `@pendi/engine`'s `projects.ts`), same auto-complete/reopen reconciliation,
 * same dependency-cycle validation, same `PROJECT_TUNING.logCap` on the
 * project log. Projects are 100% deterministic (docs/PROJECTS.md), so they
 * work fully offline; this factory owns persistence + lookups only, exactly
 * like the server service. Kept as its own factory (not inlined in local-api)
 * because the BYOK chat tools will share these mutation paths later, the way
 * pursuits share `LocalCore`.
 */
export function makeLocalProjects(repos: PendiRepositories, engine: Engine, core: LocalCore) {
	const owned = async (id: string): Promise<Project> => {
		const project = await repos.projects.get(LOCAL_USER, id);
		if (!project) throw new Error('No such project');
		return project;
	};

	const ownedStep = async (projectId: string, sid: string): Promise<ProjectStep> => {
		const step = await repos.projectSteps.get(LOCAL_USER, sid);
		if (!step || step.projectId !== projectId) throw new Error('No such step');
		return step;
	};

	/** Estimates get buffered by focus style: an "optimistic" time sense widens
	 *  the synthesized pessimistic bound (docs/PROJECTS.md §Effort). */
	const optimisticFor = async (): Promise<boolean> => {
		const profile = await repos.profiles.get(LOCAL_USER).catch(() => null);
		return profile?.focusStyle?.timeSense === 'optimistic';
	};

	/** The capacity frame every schedule read shares: local today plus the
	 *  user's commitments, so a project paired to one is paced on the days that
	 *  commitment runs — exactly the hosted service's `capacityCtxFor`. */
	const capacityCtx = async () => {
		const profile = await repos.profiles.get(LOCAL_USER).catch(() => null);
		return {
			refDate: core.todayStr(),
			commitments: profile?.commitments ?? [],
			// The weekly forecast, for the same reason the commitments are here:
			// the day plan paces projects against it, and a detail view pacing
			// against the old flat default would disagree with the day by days.
			...(profile ? { capacity: engine.weeklyCapacity(profile) } : {})
		};
	};

	/** A pairing may only name one of the user's own commitments — the same
	 *  door-check the hosted service does, so on-device can't hold a project the
	 *  server would reject. */
	const assertPairable = async (
		pairing: CreateProjectRequest['commitment'] | null | undefined
	): Promise<void> => {
		if (!pairing) return;
		const profile = await repos.profiles.get(LOCAL_USER).catch(() => null);
		if (!(profile?.commitments ?? []).some((c) => c.id === pairing.id)) {
			throw new Error('That commitment does not exist on your profile.');
		}
	};

	/** The detail payload: entity + topologically sorted steps + a schedule
	 *  recomputed on every read, like a day plan (never persisted). */
	const buildDetail = async (project: Project, steps: ProjectStep[]): Promise<ProjectDetail> => {
		const ordered = engine.sortSteps(steps);
		const optimistic = await optimisticFor();
		return {
			project,
			steps: ordered,
			schedule: engine.computeProjectSchedule(project, ordered, await capacityCtx(), {
				optimistic
			})
		};
	};

	/**
	 * Keep the project's own status honest against its steps: the last step
	 * finishing completes the project; a reopened or newly added unfinished
	 * step re-opens it. An empty project is never auto-completed.
	 */
	const reconcileStatus = async (project: Project, steps: ProjectStep[]): Promise<Project> => {
		const allDone = steps.length > 0 && steps.every((s) => s.status === 'done');
		if (allDone && project.status !== 'done') {
			const updated = await repos.projects.patch(LOCAL_USER, project.id, {
				status: 'done',
				completedAt: core.nowIso()
			});
			return updated ?? project;
		}
		if (!allDone && project.status === 'done') {
			const updated = await repos.projects.patch(LOCAL_USER, project.id, {
				status: 'active'
			});
			await repos.projects.clearCompletion(LOCAL_USER, project.id);
			return updated
				? { ...updated, completedAt: undefined }
				: { ...project, status: 'active', completedAt: undefined };
		}
		return project;
	};

	/** Dependencies must point at real steps of THIS project and never loop.
	 *  `sid` is "" for a brand-new step (nothing can depend on it yet). */
	const assertValidDeps = (steps: ProjectStep[], sid: string, dependsOn: string[]): void => {
		const known = new Set(steps.map((s) => s.id));
		if (dependsOn.some((d) => !known.has(d))) {
			throw new Error('One of those dependencies is not a step in this project.');
		}
		if (dependsOn.includes(sid) || engine.wouldCreateCycle(steps, sid, dependsOn)) {
			throw new Error(
				'Those dependencies would loop back on themselves, so nothing could ever start. Try pointing them one way.'
			);
		}
	};

	/**
	 * ERASE everything hanging off a subject the person deliberately deleted —
	 * a whole project. Both ledger tables go, because deleting is an explicit
	 * erase and shelving ("I'm letting this go") cascades nothing at all
	 * (docs/WELLBEING_EVIDENCE.md §4.5). Mirrors LedgerService.removeForSubject.
	 *
	 * Best-effort: the authoritative delete has already landed, and failing here
	 * would tell the caller it hadn't.
	 */
	const eraseSubjects = async (ids: string[]): Promise<void> => {
		for (const id of ids) {
			try {
				await Promise.all([
					repos.achievements.removeBySubject(LOCAL_USER, id),
					repos.progressEvents.removeBySubject(LOCAL_USER, id),
					repos.timeSlices.removeByTarget(LOCAL_USER, id)
				]);
			} catch {
				/* best-effort */
			}
		}
	};

	/**
	 * DETACH a subject whose parent is carrying on — a step tidied off a live
	 * project. Progress events and slices go; ACHIEVEMENTS are re-homed onto the
	 * project, never erased. Mirrors LedgerService.releaseSubject, and it exists
	 * for the reason spelled out there: an achievement carries `title`,
	 * `completedAt` and `note` and reads perfectly with no parent — it is the
	 * record of what the person MADE, and routine housekeeping must not destroy
	 * deliverables as a side effect.
	 */
	const releaseSubject = async (id: string, projectId: string): Promise<void> => {
		try {
			await repos.achievements.repointSubject(LOCAL_USER, id, {
				kind: 'project',
				id: projectId
			});
			await repos.progressEvents.removeBySubject(LOCAL_USER, id);
			await repos.timeSlices.removeByTarget(LOCAL_USER, id);
		} catch {
			/* best-effort */
		}
	};

	return {
		getProjects: async (): Promise<ProjectListItem[]> => {
			const [projects, allSteps] = await Promise.all([
				repos.projects.listByUser(LOCAL_USER),
				repos.projectSteps.listByUser(LOCAL_USER)
			]);
			const byProject = new Map<string, ProjectStep[]>();
			for (const s of allSteps) {
				byProject.set(s.projectId, [...(byProject.get(s.projectId) ?? []), s]);
			}
			const ctx = await capacityCtx();
			return projects
				.slice()
				.sort(shelfOrder)
				.map((p) => engine.computeProjectListItem(p, byProject.get(p.id) ?? [], ctx));
		},

		createProject: async (req: CreateProjectRequest): Promise<ProjectDetail> => {
			await assertPairable(req.commitment);
			const now = core.nowIso();
			const project = await repos.projects.createFor(LOCAL_USER, {
				title: req.title,
				description: req.description,
				targetDate: req.targetDate,
				status: 'active',
				commitment: req.commitment,
				// Mirrors the server: what kind of activity this is, so sessions can
				// prefer the block that already exists for it.
				linkedGoalLabel: req.linkedGoalLabel,
				// Deadline work defaults to the obligated budget (docs/PROJECTS.md);
				// the user's tags win when given.
				nature: req.nature ?? ['obligation'],
				dailyBudgetMin: req.dailyBudgetMin,
				workingDays: req.workingDays,
				log: [],
				createdAt: now
			});
			// Inline steps reference earlier positions only (DTO-refined), so mapping
			// dependsOnIndex to real ids in creation order is acyclic by construction.
			const created: ProjectStep[] = [];
			for (const [i, s] of req.steps.entries()) {
				created.push(
					await repos.projectSteps.createFor(LOCAL_USER, project.id, {
						title: s.title,
						note: s.note,
						order: i,
						dependsOn: s.dependsOnIndex.map((ix) => created[ix].id),
						estimateMin: s.estimateMin,
						optimisticMin: s.optimisticMin,
						pessimisticMin: s.pessimisticMin,
						targetDate: s.targetDate,
						appeal: s.appeal,
						requiredSkill: s.requiredSkill,
						status: 'todo',
						loggedMin: 0,
						createdAt: now
					})
				);
			}
			return buildDetail(project, created);
		},

		/** Every step the person owns, across every project, in ONE read — what
		 *  the chat's per-turn context needs to name what comes NEXT
		 *  (`projectContextFor`). Mirrors ProjectsService.listSteps. */
		listProjectSteps: async (): Promise<ProjectStep[]> => repos.projectSteps.listByUser(LOCAL_USER),

		getProject: async (id: string): Promise<ProjectDetail> => {
			const project = await owned(id);
			const steps = await repos.projectSteps.listByProject(LOCAL_USER, id);
			return buildDetail(project, steps);
		},

		updateProject: async (id: string, patch: UpdateProjectRequest): Promise<Project> => {
			const existing = await owned(id);
			await assertPairable(patch.commitment);
			const data: Parameters<PendiRepositories['projects']['patch']>[2] = { ...patch };
			if (patch.status === 'done' && existing.status !== 'done') {
				data.completedAt = core.nowIso();
			}
			const updated = await repos.projects.patch(LOCAL_USER, id, data);
			if (!updated) throw new Error('No such project');
			if (patch.status && patch.status !== 'done' && existing.completedAt) {
				await repos.projects.clearCompletion(LOCAL_USER, id);
				return { ...updated, completedAt: undefined };
			}
			return updated;
		},

		deleteProject: async (id: string): Promise<void> => {
			await owned(id);
			// Everything hanging off the project goes with it (issue #180). A
			// cadence orphaned by its parent's deletion was proven unrecoverable
			// by every repair path, and a ledger row or a time slice pointing at a
			// project nobody has is equally unreachable.
			const stepIds = (await repos.projectSteps.listByProject(LOCAL_USER, id)).map((s) => s.id);
			await repos.projectSteps.removeByProject(LOCAL_USER, id);
			await repos.projectCadences.removeByProject(LOCAL_USER, id);
			// Group membership is hosted-only, so this is a no-op locally — kept so
			// the delete path mirrors ProjectsService.remove exactly.
			await repos.projectMembers.removeByProject(id);
			await repos.projects.remove(LOCAL_USER, id);
			await eraseSubjects([id, ...stepIds]);
		},

		/** Persist a drag-to-reorder: each owned id's position becomes its
		 *  `sortOrder`. Unknown ids are ignored (a card deleted mid-drag must
		 *  not fail the drop). */
		reorderProjects: async ({ ids }: ReorderProjectsRequest): Promise<void> => {
			const known = new Set((await repos.projects.listByUser(LOCAL_USER)).map((p) => p.id));
			await Promise.all(
				ids
					.filter((id) => known.has(id))
					.map((id, i) => repos.projects.patch(LOCAL_USER, id, { sortOrder: i }))
			);
		},

		addProjectStep: async (id: string, req: CreateProjectStepRequest): Promise<ProjectStep> => {
			const project = await owned(id);
			const steps = await repos.projectSteps.listByProject(LOCAL_USER, id);
			assertValidDeps(steps, '', req.dependsOn);
			const order = req.order ?? steps.reduce((max, s) => Math.max(max, s.order + 1), 0);
			const step = await repos.projectSteps.createFor(LOCAL_USER, id, {
				title: req.title,
				note: req.note,
				order,
				dependsOn: req.dependsOn,
				estimateMin: req.estimateMin,
				optimisticMin: req.optimisticMin,
				pessimisticMin: req.pessimisticMin,
				targetDate: req.targetDate,
				notBefore: req.notBefore,
				appeal: req.appeal,
				requiredSkill: req.requiredSkill,
				status: 'todo',
				loggedMin: 0,
				createdAt: core.nowIso()
			});
			// A new unfinished step re-opens a done project.
			await reconcileStatus(project, [...steps, step]);
			return step;
		},

		// Parity note: the hosted service adds an assignee-may-move-status
		// carve-out (board drag by members). Roster-dependent, so vacuous here:
		// on-device is single-user and always the owner.
		updateProjectStep: async (
			id: string,
			sid: string,
			patch: UpdateProjectStepRequest
		): Promise<ProjectStep> => {
			const project = await owned(id);
			const step = await ownedStep(id, sid);
			if (patch.dependsOn) {
				const steps = await repos.projectSteps.listByProject(LOCAL_USER, id);
				assertValidDeps(steps, sid, patch.dependsOn);
			}
			const data: Parameters<PendiRepositories['projectSteps']['patch']>[2] = { ...patch };
			if (patch.status === 'done' && step.status !== 'done') {
				data.completedAt = core.nowIso();
			}
			let updated = await repos.projectSteps.patch(LOCAL_USER, sid, data);
			if (!updated) throw new Error('No such step');
			if (patch.status && patch.status !== 'done' && step.completedAt) {
				await repos.projectSteps.clearCompletion(LOCAL_USER, sid);
				updated = { ...updated, completedAt: undefined };
			}
			if (patch.status && patch.status !== step.status) {
				const steps = await repos.projectSteps.listByProject(LOCAL_USER, id);
				await reconcileStatus(project, steps);
			}
			return updated;
		},

		deleteProjectStep: async (id: string, sid: string): Promise<void> => {
			const project = await owned(id);
			await ownedStep(id, sid);
			await repos.projectSteps.remove(LOCAL_USER, sid);
			// Dependencies on the removed step dissolve; nothing stays blocked on a
			// step that no longer exists.
			const remaining = await repos.projectSteps.listByProject(LOCAL_USER, id);
			await Promise.all(
				remaining
					.filter((s) => s.dependsOn.includes(sid))
					.map((s) =>
						repos.projectSteps.patch(LOCAL_USER, s.id, {
							dependsOn: s.dependsOn.filter((d) => d !== sid)
						})
					)
			);
			await reconcileStatus(project, remaining);
			// NOT the project's cascade: removing a step is a routine edit on a
			// LIVE project, so its achievements move up to the project rather than
			// dying with it.
			await releaseSubject(sid, id);
		},

		/** Persist a drag-to-reorder of one project's steps. Topology still wins
		 *  at schedule time; `order` is only the tiebreak. */
		reorderProjectSteps: async (id: string, { ids }: ReorderProjectStepsRequest): Promise<void> => {
			await owned(id);
			const known = new Set(
				(await repos.projectSteps.listByProject(LOCAL_USER, id)).map((s) => s.id)
			);
			await Promise.all(
				ids
					.filter((sid) => known.has(sid))
					.map((sid, i) => repos.projectSteps.patch(LOCAL_USER, sid, { order: i }))
			);
		},

		/** Log minutes on a step and/or mark it done — the explicit act. Clamping,
		 *  completion and reopening are engine logic (`applyStepLog`). `source`
		 *  records provenance once the chat tools share this path ('user' for the
		 *  manual form, 'llm' for a tool), like the pursuit log in LocalCore. */
		logProjectStep: async (
			id: string,
			sid: string,
			req: LogProjectStepRequest,
			source: ProjectLogEntry['source'] = 'user'
		): Promise<ProjectDetail> => {
			const project = await owned(id);
			const step = await ownedStep(id, sid);
			const at = core.nowIso();
			const next = engine.applyStepLog(step, req, at);
			const updated = await repos.projectSteps.patch(LOCAL_USER, sid, {
				status: next.status,
				loggedMin: next.loggedMin,
				...(next.completedAt ? { completedAt: next.completedAt } : {})
			});
			if (!updated) throw new Error('No such step');
			// A correction re-opened a done step → unset the stamp explicitly.
			if (step.completedAt && !next.completedAt) {
				await repos.projectSteps.clearCompletion(LOCAL_USER, sid);
			}
			const entry: ProjectLogEntry = {
				at,
				stepId: sid,
				deltaMin: req.deltaMin ?? 0,
				...(req.note ? { note: req.note } : {}),
				source
			};
			const log = [...project.log, entry].slice(-engine.PROJECT_TUNING.logCap);
			const withLog = (await repos.projects.patch(LOCAL_USER, id, { log })) ?? project;
			// Mirror into the one ledger (issue #180), as the hosted service does.
			// `project.log` stays authoritative and capped; the `progress_event`
			// row is the uncapped, addressable copy. A reader takes ONE of the
			// two — never both. Recorded against the STEP, which is the subject
			// the minutes actually moved.
			if (req.deltaMin) {
				try {
					await repos.progressEvents.appendFor(LOCAL_USER, {
						at,
						subject: { kind: 'project-step', id: sid },
						delta: req.deltaMin,
						unit: 'minutes',
						...(req.note ? { note: req.note } : {}),
						source
					});
				} catch {
					/* best-effort — the authoritative write already landed */
				}
			}
			const steps = await repos.projectSteps.listByProject(LOCAL_USER, id);
			const fresh = await reconcileStatus(withLog, steps);
			return buildDetail(fresh, steps);
		}
	};
}

export type LocalProjects = ReturnType<typeof makeLocalProjects>;
