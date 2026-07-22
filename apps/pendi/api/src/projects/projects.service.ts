import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type {
  AddProjectMembersRequest,
  AssignProjectStepRequest,
  CreateProjectCadenceRequest,
  CreateProjectRequest,
  CreateProjectStepRequest,
  LogProjectStepRequest,
  Project,
  ProjectCadence,
  ProjectCommitmentPairing,
  ProjectDetail,
  ProjectListItem,
  ProjectLogEntry,
  ProjectMember,
  ProjectMembersDetail,
  ProjectInvite,
  ProjectHandoff,
  ProjectRole,
  ProjectStep,
  PublicUser,
  RealtimeEvent,
  UpdateProjectCadenceRequest,
  UpdateProjectMemberRequest,
  UpdateProjectRequest,
  UpdateProjectStepRequest,
} from '@pendi/types';
import { cadenceWindowOk } from '@pendi/types';
import type { ProjectCapacityCtx } from '@pendi/engine';
import {
  applyStepLog,
  computeProjectAllocation,
  computeProjectListItem,
  computeProjectSchedule,
  sortSteps,
  todayInTz,
  weeklyCapacity,
  wouldCreateCycle,
  PROJECT_TUNING,
} from '@pendi/engine';
import {
  FriendshipRepository,
  ProjectCadenceRepository,
  type ProjectMemberRow,
} from '@pendi/data';
import {
  ProjectMemberRepository,
  ProjectRepository,
  ProjectStepRepository,
} from './projects.repository';
import { ProfileRepository } from '../profile/profile.repository';
import { RealtimeService } from '../realtime/realtime.service';
import { NotificationsService } from '../notifications/notifications.service';
import { UserResolver } from '../db/user-resolver.service';
import { LedgerService } from '../ledger/ledger.service';
import { TimeSlicesService } from '../time-slices/time-slices.service';

/** Fresh member rows start at the ProjectMember default: an hour a cycle. */
const MEMBER_DEFAULT_CAPACITY_MIN = 60;

/** Shelf order: the user's drag order wins; undragged projects sink, oldest
 *  first (mirrors sortPursuits). */
const shelfOrder = (a: Project, b: Project): number => {
  const ao = a.sortOrder ?? Number.MAX_SAFE_INTEGER;
  const bo = b.sortOrder ?? Number.MAX_SAFE_INTEGER;
  return ao !== bo ? ao - bo : a.createdAt.localeCompare(b.createdAt);
};

/** A caller's resolved standing on one project: the entity, WHOSE user scope
 *  its rows live under (project/step reads are owner-scoped), and their role. */
interface ProjectAccess {
  project: Project;
  ownerId: string;
  role: ProjectRole;
}

/**
 * Projects — the one mutation path for multi-step tracking (REST and the chat
 * tools both come through here, like PursuitsService). All schedule math
 * (PERT effort, CPM float, the CCPM buffer, Monte Carlo finish range) lives
 * in @pendi/engine's `projects.ts` so the embedded local mode behaves
 * identically; this service owns persistence + ownership checks only.
 *
 * Group projects (hosted layer, docs/PROJECTS.md §Group projects): the project
 * row's user stays the OWNER; invited friends get `project_member` rows.
 * Members may view, log their own reality, and assign steps; every structure
 * mutation stays owner-only. The division is deterministic engine math
 * (`computeProjectAllocation`) — AI is never in this loop. A single-user
 * project (no member rows) behaves exactly as before and emits nothing.
 */
@Injectable()
export class ProjectsService {
  constructor(
    private readonly projects: ProjectRepository,
    private readonly steps: ProjectStepRepository,
    private readonly members: ProjectMemberRepository,
    private readonly profiles: ProfileRepository,
    private readonly friendships: FriendshipRepository,
    private readonly userResolver: UserResolver,
    /** Recurring project work — a standing charge on capacity, never a step
     *  (docs/PROJECTS.md, issue #180 §5). */
    private readonly cadences: ProjectCadenceRepository,
    /** The one ledger both old log shapes collapse into. REQUIRED, not
     *  `@Optional()`: an optional collaborator makes a lost module import a
     *  silent regression — deletion would quietly stop cascading while every
     *  spec passing `undefined` in this slot still went green. The individual
     *  CALLS stay best-effort; the wiring does not. */
    private readonly ledger: LedgerService,
    /** Slices of time pointed AT a project, so deleting the project takes its
     *  orphans with it. Required for the same reason. */
    private readonly timeSlices: TimeSlicesService,
    @Optional() private readonly realtime?: RealtimeService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  /** Owner-only gate for structure mutations: a member gets a plain "not
   *  yours to change", anyone else the usual 404. */
  private async requireOwner(userId: string, id: string): Promise<Project> {
    const project = await this.projects.get(userId, id);
    if (project) return project;
    if (await this.members.get(id, userId)) {
      throw new ForbiddenException('Only the project owner can change this.');
    }
    throw new NotFoundException('No such project');
  }

  /**
   * Owner or invited member. The owner resolves through the Phase-1
   * owner-scoped read (single-user behavior unchanged); a member resolves the
   * owner via the stored owner row (anchored when the first member is added),
   * because project and step reads are scoped to the owner's user id.
   */
  private async requireMemberOrOwner(
    userId: string,
    projectId: string,
  ): Promise<ProjectAccess> {
    const own = await this.projects.get(userId, projectId);
    if (own) return { project: own, ownerId: userId, role: 'owner' };
    const mine = await this.members.get(projectId, userId);
    // A pending INVITE is not membership: no reads, no writes, until accepted.
    if (!mine || mine.status === 'invited')
      throw new NotFoundException('No such project');
    const ownerId = (await this.members.listByProject(projectId)).find(
      (r) => r.role === 'owner',
    )?.user;
    const project = ownerId
      ? await this.projects.get(ownerId, projectId)
      : null;
    if (!ownerId || !project) throw new NotFoundException('No such project');
    return { project, ownerId, role: 'member' };
  }

  /** Everyone on the project: the owner plus every member row's user. */
  private async memberIds(
    projectId: string,
    ownerId: string,
  ): Promise<string[]> {
    const rows = (await this.members.listByProject(projectId)).filter(
      (r) => r.status !== 'invited',
    );
    return [...new Set([ownerId, ...rows.map((r) => r.user)])];
  }

  // ── Live updates (group projects only) ─────────────────────────────────────

  /**
   * Fan a live event out to a project's whole roster — actor included; clients
   * dedupe by refetching (the circles notify pattern). A single-user project
   * (no member rows, or only the owner's anchor row) emits nothing, so the
   * Phase-1 behavior is untouched.
   */
  private async notifyProject(
    projectId: string,
    event: RealtimeEvent,
  ): Promise<void> {
    if (!this.realtime) return;
    const ids = new Set(
      (await this.members.listByProject(projectId)).map((r) => r.user),
    );
    if (ids.size < 2) return;
    this.realtime.emitToUsers(ids, event);
  }

  /**
   * Warm best-effort push about a shared project. Every project notice rides
   * the `projects` category with the `project` kind and carries `projectId`, so
   * a tap lands on the project itself, and collapses per project so a busy
   * board leaves one notice rather than a stack.
   */
  private async pushProject(
    recipientId: string,
    actorId: string,
    project: Project,
    title: string,
    body: string,
  ): Promise<void> {
    if (!this.notifications || recipientId === actorId) return;
    try {
      await this.notifications.notifyUsers(
        [recipientId],
        {
          title,
          body,
          data: {
            kind: 'project',
            actorId,
            projectId: project.id,
            collapseKey: `project-${project.id}`,
          },
        },
        'projects',
      );
    } catch {
      /* best-effort */
    }
  }

  /** The name to put in a project notice, without leaking an id when the
   *  account lookup fails. */
  private async actorName(actorId: string): Promise<string> {
    const users = await this.resolveUsers([actorId]).catch(() => null);
    return users?.get(actorId)?.name || 'Someone';
  }

  /** Tell someone they have been invited onto a project. The row carries no
   *  access until they accept, so this is the only thing that surfaces it. */
  private async pushInvited(
    recipientId: string,
    actorId: string,
    project: Project,
  ): Promise<void> {
    const who = await this.actorName(actorId);
    await this.pushProject(
      recipientId,
      actorId,
      project,
      `${who} invited you to a project`,
      `Have a look at ${project.title} whenever suits you.`,
    );
  }

  /** Close the loop for whoever offered a step: their hand-off was answered. */
  private async pushHandoffAnswered(
    recipientId: string,
    actorId: string,
    project: Project,
    step: ProjectStep,
    accepted: boolean,
  ): Promise<void> {
    const who = await this.actorName(actorId);
    await this.pushProject(
      recipientId,
      actorId,
      project,
      accepted ? `${who} took a step` : `${who} passed on a step`,
      accepted
        ? `"${step.title}" on ${project.title} is theirs now.`
        : `"${step.title}" is back in the pool on ${project.title}.`,
    );
  }

  /** Someone picked a step up themselves — the owner is keeping the board. */
  private async pushPickedUp(
    actorId: string,
    ownerId: string,
    project: Project,
    step: ProjectStep,
  ): Promise<void> {
    const who = await this.actorName(actorId);
    await this.pushProject(
      ownerId,
      actorId,
      project,
      `${who} picked up a step`,
      `"${step.title}" on ${project.title} is in their hands.`,
    );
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

  /** The user's LOCAL today (profile timezone, UTC fallback) — the anchor for
   *  every schedule read, so the timeline and the day plan agree with the
   *  user's wall clock, never the server's. */
  private async refDateFor(userId: string): Promise<string> {
    const profile = await this.profiles.get(userId).catch(() => null);
    return todayInTz(profile?.location?.timezone);
  }

  /** The capacity frame every schedule read shares: the user's local today plus
   *  their commitments, so a project paired to one is paced on the days that
   *  commitment actually runs. Without the commitments the engine would read
   *  every paired project as personal and quietly disagree with the day plan. */
  private async capacityCtxFor(userId: string): Promise<ProjectCapacityCtx> {
    const profile = await this.profiles.get(userId).catch(() => null);
    return {
      refDate: todayInTz(profile?.location?.timezone),
      commitments: profile?.commitments ?? [],
      // The weekly forecast, for the same reason the commitments are here: the
      // day plan already paces projects against it, and a detail view that
      // paced against the old flat default would disagree with the day by
      // days, on exactly the heavily-committed week the forecast exists for.
      ...(profile ? { capacity: weeklyCapacity(profile) } : {}),
    };
  }

  /** A pairing may only name one of the USER'S OWN commitments. An unknown id
   *  is rejected at the door rather than silently degrading to unpaired later:
   *  the project would schedule somewhere the user never asked for. */
  private async assertPairable(
    userId: string,
    pairing: ProjectCommitmentPairing | null | undefined,
  ): Promise<void> {
    if (!pairing) return;
    const profile = await this.profiles.get(userId).catch(() => null);
    if (!(profile?.commitments ?? []).some((c) => c.id === pairing.id)) {
      throw new BadRequestException(
        'That commitment does not exist on your profile.',
      );
    }
  }

  /** The detail payload: entity + topologically sorted steps + a schedule
   *  recomputed on every read, like a day plan (never persisted). */
  private async buildDetail(
    userId: string,
    project: Project,
    steps: ProjectStep[],
  ): Promise<ProjectDetail> {
    const ordered = sortSteps(steps);
    const profile = await this.profiles.get(userId).catch(() => null);
    const optimistic = profile?.focusStyle?.timeSense === 'optimistic';
    const refDate = todayInTz(profile?.location?.timezone);
    // Commitments ride the frame so a paired project's timeline is paced on the
    // days its commitment runs — the same calendar the day plan places into.
    const ctx: ProjectCapacityCtx = {
      refDate,
      commitments: profile?.commitments ?? [],
    };
    const schedule = computeProjectSchedule(project, ordered, ctx, {
      optimistic,
    });
    // Group projects run member-PARALLEL: with two or more accepted hands the
    // single-resource fill overstates the calendar (independent steps with
    // different people overlap), so per-step dates prefer the allocation's
    // walk. Chain math (slack, critical, buffer, health) stays CPM-derived.
    try {
      const rows = (await this.members.listByProject(project.id)).filter(
        (r) => r.status !== 'invited',
      );
      if (rows.length >= 2) {
        const users = await this.resolveUsers(rows.map((r) => r.user));
        const roster = rows.flatMap((r) => {
          const u = users.get(r.user);
          return u ? [this.toMember(u, r.role, r)] : [];
        });
        const windows = computeProjectAllocation(
          project,
          ordered,
          roster,
          refDate,
        ).windows;
        if (windows) {
          schedule.steps = schedule.steps.map((p) =>
            windows[p.stepId] ? { ...p, ...windows[p.stepId] } : p,
          );
        }
      }
    } catch {
      /* parallel dates are best-effort; the chain fill always stands */
    }
    return { project, steps: ordered, schedule };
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
    const entries = projects.map((p) => ({
      project: p,
      steps: byProject.get(p.id) ?? [],
    }));
    // Group projects shared WITH me: resolved through their owner row, same
    // computed vitals. My own anchor rows dedupe against the owned list.
    const seen = new Set(projects.map((p) => p.id));
    for (const m of await this.members.listByUser(userId)) {
      // A pending INVITE shares nothing: the project appears only after the
      // person accepts (the invites strip is its only surface until then).
      if (m.status === 'invited') continue;
      if (seen.has(m.project)) continue;
      seen.add(m.project);
      const shared = await this.sharedEntry(m.project);
      if (shared) entries.push(shared);
    }
    const ctx = await this.capacityCtxFor(userId);
    return entries
      .sort((a, b) => shelfOrder(a.project, b.project))
      .map((e) => computeProjectListItem(e.project, e.steps, ctx));
  }

  /**
   * Every step the caller OWNS, across every project, in one read — the shape
   * the chat's per-turn context needs to name what comes next without a
   * per-project detail call.
   *
   * Deliberately owner-scoped: steps of a project shared WITH me live under
   * its owner's user id, and pulling those here would mean a roster walk per
   * project on a hot path. The context block is a summary, not the board.
   */
  async listSteps(userId: string): Promise<ProjectStep[]> {
    return this.steps.listByUser(userId);
  }

  /** Load a project I'm invited to (entity + steps) through its owner row. */
  private async sharedEntry(
    projectId: string,
  ): Promise<{ project: Project; steps: ProjectStep[] } | null> {
    const rows = await this.members.listByProject(projectId);
    const ownerId = rows.find((r) => r.role === 'owner')?.user;
    if (!ownerId) return null;
    const project = await this.projects.get(ownerId, projectId);
    if (!project) return null;
    return {
      project,
      steps: await this.steps.listByProject(ownerId, projectId),
    };
  }

  async create(
    userId: string,
    req: CreateProjectRequest,
  ): Promise<ProjectDetail> {
    await this.assertPairable(userId, req.commitment);
    const now = new Date().toISOString();
    const project = await this.projects.createFor(userId, {
      title: req.title,
      description: req.description,
      targetDate: req.targetDate,
      status: 'active',
      commitment: req.commitment,
      // What kind of activity this is, so its sessions can prefer the block
      // that already exists for it (docs/PROJECTS.md, "What a project is a
      // kind of"). Always the user's own statement, never inferred.
      linkedGoalLabel: req.linkedGoalLabel,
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
          appeal: s.appeal,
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
    // Members may view; the schedule buffers with the VIEWER's time sense.
    const { project, ownerId } = await this.requireMemberOrOwner(userId, id);
    const steps = await this.steps.listByProject(ownerId, id);
    return this.buildDetail(userId, project, steps);
  }

  async update(
    userId: string,
    id: string,
    patch: UpdateProjectRequest,
  ): Promise<Project> {
    const existing = await this.requireOwner(userId, id);
    await this.assertPairable(userId, patch.commitment);
    const data: Parameters<ProjectRepository['patch']>[2] = { ...patch };
    if (patch.status === 'done' && existing.status !== 'done') {
      data.completedAt = new Date().toISOString();
    }
    const updated = await this.projects.patch(userId, id, data);
    if (!updated) throw new NotFoundException('No such project');
    let result = updated;
    if (patch.status && patch.status !== 'done' && existing.completedAt) {
      await this.projects.clearCompletion(userId, id);
      result = { ...updated, completedAt: undefined };
    }
    await this.notifyProject(id, { type: 'project.changed', projectId: id });
    return result;
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.requireOwner(userId, id);
    // Capture the roster BEFORE the member rows go, so members hear it drop.
    const roster = new Set(
      (await this.members.listByProject(id)).map((r) => r.user),
    );
    // A single-user project has no member rows at all, so the owner has to be
    // added explicitly or the cascade below would run over an empty set.
    const ledgerHolders = new Set([userId, ...roster]);
    // Everything that hangs off this project goes with it. A cadence orphaned
    // by its parent's deletion was proven unrecoverable by any repair path
    // (see ProjectCadence's docstring), and a ledger row or a time slice
    // pointing at a project nobody has is equally unreachable.
    //
    // Deleting is an explicit erase, and the product already offers the
    // lossless alternative: shelving a project ("I'm letting this go") cascades
    // nothing at all (docs/WELLBEING_EVIDENCE.md §4.5). So achievements go too
    // here — unlike `removeStep`, where the parent carries on.
    const stepIds = (await this.steps.listByProject(userId, id)).map(
      (s) => s.id,
    );
    await this.steps.removeByProject(userId, id);
    await this.cadences.removeByProject(userId, id);
    await this.members.removeByProject(id);
    await this.projects.remove(userId, id);
    // Over the WHOLE roster, not just the owner. Members log their own reality
    // on a shared project and the mirror records it under THEIR user id, so an
    // owner-only cascade leaves every member's rows behind with a `subjectId`
    // that resolves to nothing — still showing up in their own ledger read.
    // They carry `user`, so account deletion still reaches them; that makes
    // this an orphan rather than a leak, and orphans are what this whole
    // commit set out to stop creating.
    for (const holder of ledgerHolders) {
      for (const sid of [id, ...stepIds]) {
        await this.ledger.removeForSubject(holder, sid).catch(() => undefined);
        await this.timeSlices
          .removeForTarget(holder, sid)
          .catch(() => undefined);
      }
    }
    if (this.realtime && roster.size >= 2) {
      this.realtime.emitToUsers(roster, {
        type: 'project.changed',
        projectId: id,
      });
    }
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
    const project = await this.requireOwner(userId, projectId);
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
      notBefore: req.notBefore,
      appeal: req.appeal,
      requiredSkill: req.requiredSkill,
      status: 'todo',
      loggedMin: 0,
      createdAt: new Date().toISOString(),
    });
    // A new unfinished step re-opens a done project.
    await this.reconcileStatus(userId, project, [...steps, step]);
    await this.notifyProject(projectId, {
      type: 'project.changed',
      projectId,
    });
    return step;
  }

  async updateStep(
    userId: string,
    projectId: string,
    sid: string,
    patch: UpdateProjectStepRequest,
  ): Promise<ProjectStep> {
    // The owner edits structure; an ASSIGNEE may move only their own step's
    // status (the board drag). Everything else stays owner-only.
    const access = await this.requireMemberOrOwner(userId, projectId);
    const step = await this.ownedStep(access.ownerId, projectId, sid);
    if (access.role !== 'owner') {
      // The work you PICKED UP is yours to steer: its board status and its
      // effort estimate (the three-point figures behind your own timeline
      // bar). Structure — title, dependencies, dates — stays the owner's.
      const MINE_EDITABLE = new Set([
        'status',
        'estimateMin',
        'optimisticMin',
        'pessimisticMin',
        // Their timeline is theirs to steer: the finish target, the
        // start-no-earlier-than a dragged bar writes, per-day minute pins,
        // and their own declared break periods.
        'targetDate',
        'notBefore',
        'dayBudgets',
        'breaks',
      ]);
      const keys = Object.keys(patch);
      const mineOnly =
        keys.length > 0 && keys.every((k) => MINE_EDITABLE.has(k));
      const acceptedMine =
        step.assignee === userId &&
        (step.assigneeStatus ?? 'accepted') === 'accepted';
      if (!mineOnly || !acceptedMine) {
        throw new ForbiddenException(
          'Only the project owner can change this. Steps you have picked up can be moved and resized.',
        );
      }
    }
    if (patch.dependsOn) {
      const steps = await this.steps.listByProject(access.ownerId, projectId);
      this.assertValidDeps(steps, sid, patch.dependsOn);
    }
    const data: Parameters<ProjectStepRepository['patch']>[2] = { ...patch };
    if (patch.status === 'done' && step.status !== 'done') {
      data.completedAt = new Date().toISOString();
    }
    let updated = await this.steps.patch(access.ownerId, sid, data);
    if (!updated) throw new NotFoundException('No such step');
    if (patch.status && patch.status !== 'done' && step.completedAt) {
      await this.steps.clearCompletion(access.ownerId, sid);
      updated = { ...updated, completedAt: undefined };
    }
    if (patch.status && patch.status !== step.status) {
      const steps = await this.steps.listByProject(access.ownerId, projectId);
      await this.reconcileStatus(access.ownerId, access.project, steps);
    }
    await this.notifyProject(
      projectId,
      patch.status
        ? { type: 'project.step.changed', projectId, stepId: sid }
        : { type: 'project.changed', projectId },
    );
    return updated;
  }

  async removeStep(
    userId: string,
    projectId: string,
    sid: string,
  ): Promise<void> {
    const project = await this.requireOwner(userId, projectId);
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
    // NOT the project's cascade. Removing a step is a routine edit on a LIVE
    // project — tidying a list — so its progress events and slices go (a delta
    // or a slice with no subject means nothing), but its ACHIEVEMENTS are
    // re-homed onto the project rather than erased. An achievement carries
    // `title`, `completedAt` and `note` and reads perfectly with no parent: it
    // is the record of what the person MADE, and housekeeping must not destroy
    // deliverables as a side effect. Over the roster, for the same reason the
    // project cascade is.
    const holders = new Set(await this.memberIds(projectId, userId));
    holders.add(userId);
    for (const holder of holders) {
      await this.ledger
        .releaseSubject(holder, sid, { kind: 'project', id: projectId })
        .catch(() => undefined);
      await this.timeSlices.removeForTarget(holder, sid).catch(() => undefined);
    }
    await this.notifyProject(projectId, {
      type: 'project.changed',
      projectId,
    });
  }

  /** Persist a drag-to-reorder of one project's steps. Topology still wins
   *  at schedule time; `order` is only the tiebreak. */
  async reorderSteps(
    userId: string,
    projectId: string,
    ids: string[],
  ): Promise<void> {
    await this.requireOwner(userId, projectId);
    const owned = new Set(
      (await this.steps.listByProject(userId, projectId)).map((s) => s.id),
    );
    await Promise.all(
      ids
        .filter((id) => owned.has(id))
        .map((id, i) => this.steps.patch(userId, id, { order: i })),
    );
    await this.notifyProject(projectId, {
      type: 'project.changed',
      projectId,
    });
  }

  /** Log minutes on a step and/or mark it done — the explicit act. Clamping,
   *  completion and reopening are engine logic (`applyStepLog`). Members log
   *  their own reality too; the rows stay under the owner's user scope. */
  async logStep(
    userId: string,
    projectId: string,
    sid: string,
    req: LogProjectStepRequest,
    source: ProjectLogEntry['source'] = 'user',
  ): Promise<ProjectDetail> {
    const { project, ownerId } = await this.requireMemberOrOwner(
      userId,
      projectId,
    );
    const step = await this.ownedStep(ownerId, projectId, sid);
    const at = new Date().toISOString();
    const next = applyStepLog(step, req, at);
    const updated = await this.steps.patch(ownerId, sid, {
      status: next.status,
      loggedMin: next.loggedMin,
      ...(next.completedAt ? { completedAt: next.completedAt } : {}),
    });
    if (!updated) throw new NotFoundException('No such step');
    // A correction re-opened a done step → unset the stamp explicitly.
    if (step.completedAt && !next.completedAt) {
      await this.steps.clearCompletion(ownerId, sid);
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
      (await this.projects.patch(ownerId, projectId, { log })) ?? project;
    // Mirror into the one ledger (issue #180). The embedded `project.log` stays
    // authoritative and capped; this row is the uncapped, addressable copy the
    // unified ledger reads. A reader takes ONE of the two — never both, or
    // every minute counts twice. Recorded under the person who did the work,
    // not the project's owner, and against the STEP, which is the subject the
    // minutes actually moved.
    if (req.deltaMin) {
      await this.ledger?.mirror(userId, {
        at,
        subject: { kind: 'project-step', id: sid },
        delta: req.deltaMin,
        unit: 'minutes',
        ...(req.note ? { note: req.note } : {}),
        source,
      });
    }
    const steps = await this.steps.listByProject(ownerId, projectId);
    const fresh = await this.reconcileStatus(ownerId, withLog, steps);
    await this.notifyProject(projectId, {
      type: 'project.step.changed',
      projectId,
      stepId: sid,
    });
    return this.buildDetail(userId, fresh, steps);
  }

  // ── Cadences: recurring work that never becomes a step ────────────────────

  /**
   * A cadence is a STANDING CHARGE ON CAPACITY, not a `ProjectStep`: the whole
   * scheduling apparatus assumes a step is a finite effort bucket
   * (`capacityFill` terminates on remaining effort reaching zero,
   * `chainCompletePct` divides by a total, the CCPM buffer sums per-step
   * safety, CPM float is meaningless without a finish), and an unbounded step
   * poisons all four. Recurring work therefore consumes the day's project
   * minutes before the fill walks the chain, which pushes the projected finish
   * out — not a side effect, the truth.
   *
   * Structure, so owner-only, like every other project mutation.
   */
  async listCadences(
    userId: string,
    projectId: string,
  ): Promise<ProjectCadence[]> {
    // Members may look at the board, so they may look at its standing work.
    const { ownerId } = await this.requireMemberOrOwner(userId, projectId);
    return this.cadences.listByProject(ownerId, projectId);
  }

  async addCadence(
    userId: string,
    projectId: string,
    req: CreateProjectCadenceRequest,
  ): Promise<ProjectCadence> {
    await this.requireOwner(userId, projectId);
    // The path names the project; a body that names a different one is a
    // client bug, and silently preferring either would be worse than saying so.
    if (req.projectId !== projectId) {
      throw new BadRequestException(
        "This belongs to a different project — try reopening the one you're editing.",
      );
    }
    this.assertCadenceWindow(req);
    const cadence = await this.cadences.createFor(userId, projectId, {
      title: req.title,
      recurrence: req.recurrence,
      ...(req.from ? { from: req.from } : {}),
      ...(req.to ? { to: req.to } : {}),
      archived: false,
      createdAt: new Date().toISOString(),
    });
    await this.notifyProject(projectId, {
      type: 'project.changed',
      projectId,
    });
    return cadence;
  }

  async updateCadence(
    userId: string,
    projectId: string,
    cadenceId: string,
    patch: UpdateProjectCadenceRequest,
  ): Promise<ProjectCadence> {
    await this.requireOwner(userId, projectId);
    const existing = await this.cadences.get(userId, cadenceId);
    if (!existing || existing.projectId !== projectId) {
      throw new NotFoundException('No such cadence');
    }
    // Validate the RESULTING window: a patch that moves only `to` is still
    // capable of putting it before a `from` that was already stored.
    this.assertCadenceWindow({ ...existing, ...patch });
    const updated = await this.cadences.patch(userId, cadenceId, patch);
    if (!updated) throw new NotFoundException('No such cadence');
    await this.notifyProject(projectId, {
      type: 'project.changed',
      projectId,
    });
    return updated;
  }

  async removeCadence(
    userId: string,
    projectId: string,
    cadenceId: string,
  ): Promise<void> {
    await this.requireOwner(userId, projectId);
    const existing = await this.cadences.get(userId, cadenceId);
    if (!existing || existing.projectId !== projectId) return; // idempotent
    await this.cadences.remove(userId, cadenceId);
    await this.notifyProject(projectId, {
      type: 'project.changed',
      projectId,
    });
  }

  /**
   * `cadenceWindowOk` cannot live on the schema — a `.refine()` there makes the
   * `.omit()`/`.partial()` derivations at the top level of @pendi/types THROW
   * at module evaluation, taking the API down at import time, invisibly to
   * `tsc`. So every door that accepts a window calls it by hand; this is that
   * call for both of the project's.
   */
  private assertCadenceWindow(c: {
    from?: string | null;
    to?: string | null;
  }): void {
    if (!cadenceWindowOk(c)) {
      throw new BadRequestException(
        'Those dates are the wrong way round: the end comes before the start.',
      );
    }
  }

  // ── Group members (hosted layer — division is engine math, never AI) ───────

  /** The group view: roster (owner first) + the deterministic division
   *  proposal when there is work left to divide between more than one person. */
  async membersDetail(
    userId: string,
    projectId: string,
  ): Promise<ProjectMembersDetail> {
    const { project, ownerId } = await this.requireMemberOrOwner(
      userId,
      projectId,
    );
    return this.buildMembersDetail(project, ownerId);
  }

  /**
   * Add accepted friends as members (owner only). The first add also anchors
   * the owner's own row (role "owner"), which is what lets invited members
   * resolve the project back through the owner-scoped reads.
   */
  async addMembers(
    userId: string,
    projectId: string,
    req: AddProjectMembersRequest,
  ): Promise<ProjectMembersDetail> {
    const project = await this.requireOwner(userId, projectId);
    const candidates = [...new Set(req.userIds)].filter((id) => id !== userId);
    for (const id of candidates) {
      const f = await this.friendships.between(userId, id);
      if (f?.status !== 'accepted') {
        throw new BadRequestException(
          'You can only add people you are already friends with on Pendi.',
        );
      }
    }
    const now = new Date().toISOString();
    if (!(await this.members.get(projectId, userId))) {
      await this.members.upsert({
        project: projectId,
        user: userId,
        role: 'owner',
        dailyCapacityMin: MEMBER_DEFAULT_CAPACITY_MIN,
        timeOff: [],
        skills: [],
        joinedAt: now,
      });
    }
    const invited: string[] = [];
    for (const id of candidates) {
      // Re-adding someone keeps their tuned row (capacity, skills, time off).
      if (await this.members.get(projectId, id)) continue;
      // An INVITE, never a silent add: the row carries no access until the
      // person accepts, and declining is always available (security).
      await this.members.upsert({
        project: projectId,
        user: id,
        role: 'member',
        status: 'invited',
        dailyCapacityMin: MEMBER_DEFAULT_CAPACITY_MIN,
        timeOff: [],
        skills: [],
        joinedAt: now,
      });
      invited.push(id);
    }
    // Only the FRESHLY invited hear about it: a re-add of an existing member
    // changed nothing they need to answer.
    for (const id of invited) {
      void this.pushInvited(id, userId, project).catch(() => undefined);
    }
    await this.notifyProject(projectId, {
      type: 'project.changed',
      projectId,
    });
    return this.buildMembersDetail(project, userId);
  }

  /** The projects I've been INVITED to and haven't answered — my call to make. */
  async listInvites(userId: string): Promise<ProjectInvite[]> {
    const rows = (await this.members.listByUser(userId)).filter(
      (r) => r.status === 'invited',
    );
    const out: ProjectInvite[] = [];
    for (const row of rows) {
      const roster = await this.members.listByProject(row.project);
      const ownerId = roster.find((r) => r.role === 'owner')?.user;
      if (!ownerId) continue;
      const project = await this.projects.get(ownerId, row.project);
      if (!project) continue;
      const owner = (await this.resolveUsers([ownerId])).get(ownerId);
      if (!owner) continue;
      out.push({
        projectId: project.id,
        title: project.title,
        owner,
        invitedAt: row.joinedAt,
      });
    }
    return out.sort((a, b) => b.invitedAt.localeCompare(a.invitedAt));
  }

  /** Accept an invite: the row becomes a real membership from now. */
  async acceptInvite(userId: string, projectId: string): Promise<void> {
    const row = await this.members.get(projectId, userId);
    if (!row || row.status !== 'invited') {
      throw new NotFoundException('No such invite');
    }
    await this.members.upsert({
      ...row,
      status: 'member',
      joinedAt: new Date().toISOString(),
    });
    await this.notifyProject(projectId, {
      type: 'project.changed',
      projectId,
    });
  }

  /** Decline an invite: the row disappears; nothing was ever shared. */
  async declineInvite(userId: string, projectId: string): Promise<void> {
    const row = await this.members.get(projectId, userId);
    if (!row || row.status !== 'invited') {
      throw new NotFoundException('No such invite');
    }
    await this.members.remove(projectId, userId);
    await this.notifyProject(projectId, {
      type: 'project.changed',
      projectId,
    });
  }

  /** Steps handed to me that I haven't answered — consent before workload. */
  async listHandoffs(userId: string): Promise<ProjectHandoff[]> {
    const out: ProjectHandoff[] = [];
    const scopes: { ownerId: string; projectId: string }[] = [];
    for (const p of await this.projects.listByUser(userId)) {
      scopes.push({ ownerId: userId, projectId: p.id });
    }
    const rows = (await this.members.listByUser(userId)).filter(
      (r) => r.status !== 'invited' && r.role !== 'owner',
    );
    for (const row of rows) {
      const roster = await this.members.listByProject(row.project);
      const ownerId = roster.find((r) => r.role === 'owner')?.user;
      if (ownerId && ownerId !== userId) {
        scopes.push({ ownerId, projectId: row.project });
      }
    }
    for (const { ownerId, projectId } of scopes) {
      const project = await this.projects.get(ownerId, projectId);
      if (!project) continue;
      const steps = await this.steps.listByProject(ownerId, projectId);
      for (const s of steps) {
        if (
          s.assignee === userId &&
          s.assigneeStatus === 'proposed' &&
          s.status !== 'done'
        ) {
          out.push({
            projectId,
            projectTitle: project.title,
            stepId: s.id,
            stepTitle: s.title,
          });
        }
      }
    }
    return out;
  }

  /** Accept a hand-off: from now on this step is my work (it lands on my day). */
  async acceptHandoff(
    userId: string,
    projectId: string,
    sid: string,
  ): Promise<void> {
    const { ownerId } = await this.requireMemberOrOwner(userId, projectId);
    const step = await this.ownedStep(ownerId, projectId, sid);
    if (step.assignee !== userId || step.assigneeStatus !== 'proposed') {
      throw new NotFoundException('No such hand-off');
    }
    await this.steps.patch(ownerId, sid, { assigneeStatus: 'accepted' });
    await this.notifyProject(projectId, {
      type: 'project.step.changed',
      projectId,
      stepId: sid,
    });
    void this.answerHandoff(userId, ownerId, projectId, step, true).catch(
      () => undefined,
    );
  }

  /** Decline a hand-off: the step returns to the shared pool, no hard feelings. */
  async declineHandoff(
    userId: string,
    projectId: string,
    sid: string,
  ): Promise<void> {
    const { ownerId } = await this.requireMemberOrOwner(userId, projectId);
    const step = await this.ownedStep(ownerId, projectId, sid);
    if (step.assignee !== userId || step.assigneeStatus !== 'proposed') {
      throw new NotFoundException('No such hand-off');
    }
    await this.steps.patch(ownerId, sid, {
      assignee: null,
      assigneeStatus: null,
    });
    await this.notifyProject(projectId, {
      type: 'project.step.changed',
      projectId,
      stepId: sid,
    });
    void this.answerHandoff(userId, ownerId, projectId, step, false).catch(
      () => undefined,
    );
  }

  /**
   * Tell whoever offered a step that it was answered. Assignment is
   * collaborative, so the person waiting is whoever did the handing
   * (`assignedBy`), not automatically the owner. Legacy rows written before
   * that field existed fall back to the owner, who keeps the board and can
   * already read every step's assignee anyway.
   */
  private async answerHandoff(
    actorId: string,
    ownerId: string,
    projectId: string,
    step: ProjectStep,
    accepted: boolean,
  ): Promise<void> {
    const project = await this.projects
      .get(ownerId, projectId)
      .catch(() => null);
    if (!project) return;
    const waiting = step.assignedBy ?? ownerId;
    await this.pushHandoffAnswered(waiting, actorId, project, step, accepted);
  }

  /** Patch capacity/working days/time off/skills on a member row. Members
   *  tune themselves; the owner may tune anyone (their own row is created
   *  lazily on first tune, role kept "owner"). */
  async updateMember(
    userId: string,
    projectId: string,
    targetId: string,
    patch: UpdateProjectMemberRequest,
  ): Promise<ProjectMembersDetail> {
    const { project, ownerId, role } = await this.requireMemberOrOwner(
      userId,
      projectId,
    );
    if (role !== 'owner' && targetId !== userId) {
      throw new ForbiddenException(
        'You can only change your own settings on this project.',
      );
    }
    const existing = await this.members.get(projectId, targetId);
    if (!existing && targetId !== ownerId) {
      throw new NotFoundException('No such member');
    }
    const row: ProjectMemberRow = existing ?? {
      project: projectId,
      user: targetId,
      role: 'owner',
      dailyCapacityMin: MEMBER_DEFAULT_CAPACITY_MIN,
      timeOff: [],
      skills: [],
      joinedAt: new Date().toISOString(),
    };
    if (patch.dailyCapacityMin !== undefined) {
      row.dailyCapacityMin = patch.dailyCapacityMin;
    }
    if (patch.timeOff !== undefined) row.timeOff = patch.timeOff;
    if (patch.skills !== undefined) row.skills = patch.skills;
    if (patch.workingDays !== undefined) {
      // null clears the restriction (every day has room again).
      if (patch.workingDays === null) delete row.workingDays;
      else row.workingDays = patch.workingDays;
    }
    await this.members.upsert(row);
    await this.notifyProject(projectId, {
      type: 'project.changed',
      projectId,
    });
    return this.buildMembersDetail(project, ownerId);
  }

  /** Owner removes anyone; a member removes only themselves (leave). The
   *  departing user's step assignments dissolve so nothing stays pinned to
   *  someone who is gone. */
  async removeMember(
    userId: string,
    projectId: string,
    targetId: string,
  ): Promise<void> {
    const { ownerId, role } = await this.requireMemberOrOwner(
      userId,
      projectId,
    );
    if (role !== 'owner' && targetId !== userId) {
      throw new ForbiddenException(
        'Only the project owner can remove someone else.',
      );
    }
    if (targetId === ownerId) {
      throw new BadRequestException(
        'The owner stays with their project. Delete the project to disband it.',
      );
    }
    if (!(await this.members.get(projectId, targetId))) return; // idempotent
    // Capture the roster BEFORE removal so the leaver hears the change too.
    const roster = await this.memberIds(projectId, ownerId);
    await this.members.remove(projectId, targetId);
    const steps = await this.steps.listByProject(ownerId, projectId);
    await Promise.all(
      steps
        .filter((s) => s.assignee === targetId)
        .map((s) => this.steps.patch(ownerId, s.id, { assignee: null })),
    );
    if (this.realtime && roster.length >= 2) {
      this.realtime.emitToUsers(roster, {
        type: 'project.changed',
        projectId,
      });
    }
  }

  /** Assign or clear a step's person. Owner or any member (collaborative);
   *  a manual pick always wins over the computed division (docs/PROJECTS.md). */
  async assignStep(
    userId: string,
    projectId: string,
    sid: string,
    req: AssignProjectStepRequest,
  ): Promise<ProjectDetail> {
    const { project, ownerId } = await this.requireMemberOrOwner(
      userId,
      projectId,
    );
    await this.ownedStep(ownerId, projectId, sid);
    if (req.assignee) {
      const roster = await this.memberIds(projectId, ownerId);
      if (!roster.includes(req.assignee)) {
        throw new BadRequestException('That person is not on this project.');
      }
    }
    // Consent on delegation: assigning to YOURSELF is picking the work up
    // (accepted immediately); handing it to someone ELSE is a proposal that
    // loads onto their day only after they say yes.
    const updated = await this.steps.patch(ownerId, sid, {
      assignee: req.assignee ?? null,
      assigneeStatus: req.assignee
        ? req.assignee === userId
          ? 'accepted'
          : 'proposed'
        : null,
      // Remember who did the handing, so the answer goes back to the person
      // actually waiting on it. Assignment is collaborative, so that is not
      // always the owner. Self-pickup and unassign record nobody.
      assignedBy: req.assignee && req.assignee !== userId ? userId : null,
    });
    if (!updated) throw new NotFoundException('No such step');
    await this.notifyProject(projectId, {
      type: 'project.step.changed',
      projectId,
      stepId: sid,
      ...(req.assignee ? { assigneeId: req.assignee } : {}),
    });
    if (req.assignee && req.assignee !== userId) {
      void this.pushProject(
        req.assignee,
        userId,
        project,
        'A step landed with you',
        `"${updated.title}" on ${project.title} is yours when you are ready.`,
      ).catch(() => undefined);
    } else if (req.assignee === userId) {
      // Someone picked work up themselves. The owner is the person tracking the
      // board, so they hear it; picking up your own step tells nobody twice.
      void this.pushPickedUp(userId, ownerId, project, updated).catch(
        () => undefined,
      );
    }
    const steps = await this.steps.listByProject(ownerId, projectId);
    return this.buildDetail(userId, project, steps);
  }

  /** Roster + optional division. The owner is an implicit member — their
   *  entry is synthesized from defaults until they tune it (anchor row). */
  private async buildMembersDetail(
    project: Project,
    ownerId: string,
  ): Promise<ProjectMembersDetail> {
    const rows = await this.members.listByProject(project.id);
    const users = await this.resolveUsers([
      ownerId,
      ...rows.map((r) => r.user),
    ]);
    const members: ProjectMember[] = [];
    const owner = users.get(ownerId);
    if (owner) {
      members.push(
        this.toMember(
          owner,
          'owner',
          rows.find((r) => r.user === ownerId),
        ),
      );
    }
    const others = rows
      .filter((r) => r.user !== ownerId)
      .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt));
    for (const row of others) {
      const user = users.get(row.user);
      if (user) members.push(this.toMember(user, 'member', row));
    }
    const steps = await this.steps.listByProject(ownerId, project.id);
    const unfinished = steps.some((s) => s.status !== 'done');
    // Deterministic MSPSP list scheduling (@pendi/engine) — zero model calls.
    // Only computed when there is work left AND more than one ACCEPTED pair
    // of hands: a pending invite never gets work divided onto them.
    const accepted = members.filter((m) => m.status !== 'invited');
    const allocation =
      unfinished && accepted.length > 1
        ? computeProjectAllocation(
            project,
            steps,
            accepted,
            await this.refDateFor(ownerId),
          )
        : undefined;
    return { members, ...(allocation ? { allocation } : {}) };
  }

  private toMember(
    user: PublicUser,
    role: ProjectRole,
    row?: ProjectMemberRow,
  ): ProjectMember {
    return {
      user,
      role,
      dailyCapacityMin: row?.dailyCapacityMin ?? MEMBER_DEFAULT_CAPACITY_MIN,
      ...(row?.workingDays ? { workingDays: row.workingDays } : {}),
      timeOff: row?.timeOff ?? [],
      skills: row?.skills ?? [],
      status: row?.status ?? 'member',
    };
  }

  private resolveUsers(ids: string[]): Promise<Map<string, PublicUser>> {
    return this.userResolver.resolve(ids);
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
