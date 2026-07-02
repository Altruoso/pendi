import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  CreateProjectRequest,
  CreateProjectStepRequest,
  LogProjectStepRequest,
  Project,
  ProjectDetail,
  ProjectListItem,
  ProjectLogEntry,
  ProjectStep,
  UpdateProjectRequest,
  UpdateProjectStepRequest,
} from '@pendi/types';
import {
  applyStepLog,
  computeProjectListItem,
  computeProjectSchedule,
  sortSteps,
  today,
  wouldCreateCycle,
  PROJECT_TUNING,
} from '@pendi/engine';
import {
  ProjectMemberRepository,
  ProjectRepository,
  ProjectStepRepository,
} from './projects.repository';
import { ProfileRepository } from '../profile/profile.repository';

/** Shelf order: the user's drag order wins; undragged projects sink, oldest
 *  first (mirrors sortPursuits). */
const shelfOrder = (a: Project, b: Project): number => {
  const ao = a.sortOrder ?? Number.MAX_SAFE_INTEGER;
  const bo = b.sortOrder ?? Number.MAX_SAFE_INTEGER;
  return ao !== bo ? ao - bo : a.createdAt.localeCompare(b.createdAt);
};

/**
 * Projects — the one mutation path for multi-step tracking (REST and the chat
 * tools both come through here, like PursuitsService). All schedule math
 * (PERT effort, CPM float, the CCPM buffer, Monte Carlo finish range) lives
 * in @pendi/engine's `projects.ts` so the embedded local mode behaves
 * identically; this service owns persistence + ownership checks only.
 */
@Injectable()
export class ProjectsService {
  constructor(
    private readonly projects: ProjectRepository,
    private readonly steps: ProjectStepRepository,
    private readonly members: ProjectMemberRepository,
    private readonly profiles: ProfileRepository,
  ) {}

  private async owned(userId: string, id: string): Promise<Project> {
    const project = await this.projects.get(userId, id);
    if (!project) throw new NotFoundException('No such project');
    return project;
  }

  private async ownedStep(
    userId: string,
    projectId: string,
    sid: string,
  ): Promise<ProjectStep> {
    const step = await this.steps.get(userId, sid);
    if (!step || step.projectId !== projectId) {
      throw new NotFoundException('No such step');
    }
    return step;
  }

  /** Estimates get buffered by focus style: an "optimistic" time sense widens
   *  the synthesized pessimistic bound (docs/PROJECTS.md §Effort). */
  private async optimisticFor(userId: string): Promise<boolean> {
    const profile = await this.profiles.get(userId).catch(() => null);
    return profile?.focusStyle?.timeSense === 'optimistic';
  }

  /** The detail payload: entity + topologically sorted steps + a schedule
   *  recomputed on every read, like a day plan (never persisted). */
  private async buildDetail(
    userId: string,
    project: Project,
    steps: ProjectStep[],
  ): Promise<ProjectDetail> {
    const ordered = sortSteps(steps);
    const optimistic = await this.optimisticFor(userId);
    return {
      project,
      steps: ordered,
      schedule: computeProjectSchedule(
        project,
        ordered,
        { refDate: today() },
        { optimistic },
      ),
    };
  }

  /**
   * Keep the project's own status honest against its steps: the last step
   * finishing completes the project; a reopened or newly added unfinished
   * step re-opens it. An empty project is never auto-completed.
   */
  private async reconcileStatus(
    userId: string,
    project: Project,
    steps: ProjectStep[],
  ): Promise<Project> {
    const allDone = steps.length > 0 && steps.every((s) => s.status === 'done');
    if (allDone && project.status !== 'done') {
      const updated = await this.projects.patch(userId, project.id, {
        status: 'done',
        completedAt: new Date().toISOString(),
      });
      return updated ?? project;
    }
    if (!allDone && project.status === 'done') {
      const updated = await this.projects.patch(userId, project.id, {
        status: 'active',
      });
      await this.projects.clearCompletion(userId, project.id);
      return updated
        ? { ...updated, completedAt: undefined }
        : { ...project, status: 'active', completedAt: undefined };
    }
    return project;
  }

  async list(userId: string): Promise<ProjectListItem[]> {
    const [projects, allSteps] = await Promise.all([
      this.projects.listByUser(userId),
      this.steps.listByUser(userId),
    ]);
    const byProject = new Map<string, ProjectStep[]>();
    for (const s of allSteps) {
      byProject.set(s.projectId, [...(byProject.get(s.projectId) ?? []), s]);
    }
    const ctx = { refDate: today() };
    return projects
      .slice()
      .sort(shelfOrder)
      .map((p) => computeProjectListItem(p, byProject.get(p.id) ?? [], ctx));
  }

  async create(
    userId: string,
    req: CreateProjectRequest,
  ): Promise<ProjectDetail> {
    const now = new Date().toISOString();
    const project = await this.projects.createFor(userId, {
      title: req.title,
      description: req.description,
      targetDate: req.targetDate,
      status: 'active',
      // Deadline work defaults to the obligated budget (docs/PROJECTS.md);
      // the user's tags win when given.
      nature: req.nature ?? ['obligation'],
      dailyBudgetMin: req.dailyBudgetMin,
      workingDays: req.workingDays,
      log: [],
      createdAt: now,
    });
    // Inline steps reference earlier positions only (DTO-refined), so mapping
    // dependsOnIndex to real ids in creation order is acyclic by construction.
    const created: ProjectStep[] = [];
    for (const [i, s] of req.steps.entries()) {
      created.push(
        await this.steps.createFor(userId, project.id, {
          title: s.title,
          note: s.note,
          order: i,
          dependsOn: s.dependsOnIndex.map((ix) => created[ix].id),
          estimateMin: s.estimateMin,
          optimisticMin: s.optimisticMin,
          pessimisticMin: s.pessimisticMin,
          targetDate: s.targetDate,
          requiredSkill: s.requiredSkill,
          status: 'todo',
          loggedMin: 0,
          createdAt: now,
        }),
      );
    }
    return this.buildDetail(userId, project, created);
  }

  async detail(userId: string, id: string): Promise<ProjectDetail> {
    const project = await this.owned(userId, id);
    const steps = await this.steps.listByProject(userId, id);
    return this.buildDetail(userId, project, steps);
  }

  async update(
    userId: string,
    id: string,
    patch: UpdateProjectRequest,
  ): Promise<Project> {
    const existing = await this.owned(userId, id);
    const data: Parameters<ProjectRepository['patch']>[2] = { ...patch };
    if (patch.status === 'done' && existing.status !== 'done') {
      data.completedAt = new Date().toISOString();
    }
    const updated = await this.projects.patch(userId, id, data);
    if (!updated) throw new NotFoundException('No such project');
    if (patch.status && patch.status !== 'done' && existing.completedAt) {
      await this.projects.clearCompletion(userId, id);
      return { ...updated, completedAt: undefined };
    }
    return updated;
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.owned(userId, id);
    await this.steps.removeByProject(userId, id);
    await this.members.removeByProject(id);
    await this.projects.remove(userId, id);
  }

  /** Persist a drag-to-reorder: each owned id's position becomes its
   *  `sortOrder`. Unknown/foreign ids are ignored (a card deleted mid-drag
   *  must not fail the drop). */
  async reorder(userId: string, ids: string[]): Promise<void> {
    const owned = new Set(
      (await this.projects.listByUser(userId)).map((p) => p.id),
    );
    await Promise.all(
      ids
        .filter((id) => owned.has(id))
        .map((id, i) => this.projects.patch(userId, id, { sortOrder: i })),
    );
  }

  async addStep(
    userId: string,
    projectId: string,
    req: CreateProjectStepRequest,
  ): Promise<ProjectStep> {
    const project = await this.owned(userId, projectId);
    const steps = await this.steps.listByProject(userId, projectId);
    this.assertValidDeps(steps, '', req.dependsOn);
    const order =
      req.order ?? steps.reduce((max, s) => Math.max(max, s.order + 1), 0);
    const step = await this.steps.createFor(userId, projectId, {
      title: req.title,
      note: req.note,
      order,
      dependsOn: req.dependsOn,
      estimateMin: req.estimateMin,
      optimisticMin: req.optimisticMin,
      pessimisticMin: req.pessimisticMin,
      targetDate: req.targetDate,
      requiredSkill: req.requiredSkill,
      status: 'todo',
      loggedMin: 0,
      createdAt: new Date().toISOString(),
    });
    // A new unfinished step re-opens a done project.
    await this.reconcileStatus(userId, project, [...steps, step]);
    return step;
  }

  async updateStep(
    userId: string,
    projectId: string,
    sid: string,
    patch: UpdateProjectStepRequest,
  ): Promise<ProjectStep> {
    const project = await this.owned(userId, projectId);
    const step = await this.ownedStep(userId, projectId, sid);
    if (patch.dependsOn) {
      const steps = await this.steps.listByProject(userId, projectId);
      this.assertValidDeps(steps, sid, patch.dependsOn);
    }
    const data: Parameters<ProjectStepRepository['patch']>[2] = { ...patch };
    if (patch.status === 'done' && step.status !== 'done') {
      data.completedAt = new Date().toISOString();
    }
    let updated = await this.steps.patch(userId, sid, data);
    if (!updated) throw new NotFoundException('No such step');
    if (patch.status && patch.status !== 'done' && step.completedAt) {
      await this.steps.clearCompletion(userId, sid);
      updated = { ...updated, completedAt: undefined };
    }
    if (patch.status && patch.status !== step.status) {
      const steps = await this.steps.listByProject(userId, projectId);
      await this.reconcileStatus(userId, project, steps);
    }
    return updated;
  }

  async removeStep(
    userId: string,
    projectId: string,
    sid: string,
  ): Promise<void> {
    const project = await this.owned(userId, projectId);
    await this.ownedStep(userId, projectId, sid);
    await this.steps.remove(userId, sid);
    // Dependencies on the removed step dissolve; nothing stays blocked on a
    // step that no longer exists.
    const remaining = await this.steps.listByProject(userId, projectId);
    await Promise.all(
      remaining
        .filter((s) => s.dependsOn.includes(sid))
        .map((s) =>
          this.steps.patch(userId, s.id, {
            dependsOn: s.dependsOn.filter((d) => d !== sid),
          }),
        ),
    );
    await this.reconcileStatus(userId, project, remaining);
  }

  /** Persist a drag-to-reorder of one project's steps. Topology still wins
   *  at schedule time; `order` is only the tiebreak. */
  async reorderSteps(
    userId: string,
    projectId: string,
    ids: string[],
  ): Promise<void> {
    await this.owned(userId, projectId);
    const owned = new Set(
      (await this.steps.listByProject(userId, projectId)).map((s) => s.id),
    );
    await Promise.all(
      ids
        .filter((id) => owned.has(id))
        .map((id, i) => this.steps.patch(userId, id, { order: i })),
    );
  }

  /** Log minutes on a step and/or mark it done — the explicit act. Clamping,
   *  completion and reopening are engine logic (`applyStepLog`). */
  async logStep(
    userId: string,
    projectId: string,
    sid: string,
    req: LogProjectStepRequest,
    source: ProjectLogEntry['source'] = 'user',
  ): Promise<ProjectDetail> {
    const project = await this.owned(userId, projectId);
    const step = await this.ownedStep(userId, projectId, sid);
    const at = new Date().toISOString();
    const next = applyStepLog(step, req, at);
    const updated = await this.steps.patch(userId, sid, {
      status: next.status,
      loggedMin: next.loggedMin,
      ...(next.completedAt ? { completedAt: next.completedAt } : {}),
    });
    if (!updated) throw new NotFoundException('No such step');
    // A correction re-opened a done step → unset the stamp explicitly.
    if (step.completedAt && !next.completedAt) {
      await this.steps.clearCompletion(userId, sid);
    }
    const entry: ProjectLogEntry = {
      at,
      stepId: sid,
      deltaMin: req.deltaMin ?? 0,
      ...(req.note ? { note: req.note } : {}),
      source,
    };
    const log = [...project.log, entry].slice(-PROJECT_TUNING.logCap);
    const withLog =
      (await this.projects.patch(userId, projectId, { log })) ?? project;
    const steps = await this.steps.listByProject(userId, projectId);
    const fresh = await this.reconcileStatus(userId, withLog, steps);
    return this.buildDetail(userId, fresh, steps);
  }

  /** Dependencies must point at real steps of THIS project and never loop.
   *  `sid` is "" for a brand-new step (nothing can depend on it yet). */
  private assertValidDeps(
    steps: ProjectStep[],
    sid: string,
    dependsOn: string[],
  ): void {
    const known = new Set(steps.map((s) => s.id));
    if (dependsOn.some((d) => !known.has(d))) {
      throw new BadRequestException(
        'One of those dependencies is not a step in this project.',
      );
    }
    if (dependsOn.includes(sid) || wouldCreateCycle(steps, sid, dependsOn)) {
      throw new BadRequestException(
        'Those dependencies would loop back on themselves, so nothing could ever start. Try pointing them one way.',
      );
    }
  }
}
