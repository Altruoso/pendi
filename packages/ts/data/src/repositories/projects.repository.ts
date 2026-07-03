import {
  Project,
  ProjectStep,
  type ProjectSkill,
  type Weekday,
} from "@pendi/types";
import { BaseRepository } from "../base.repository";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

/** A patch that can also CLEAR fields: SurrealDB MERGE stores `null`, and
 *  `plain()` strips NULLs at read, so a nulled field parses as absent. */
type NullablePatch<T> = { [K in keyof T]?: T[K] | null };

/**
 * Projects — multi-step, deadline-driven tracking (docs/PROJECTS.md). Plain
 * user-scoped CRUD; every deterministic computation (PERT effort, CPM float,
 * the CCPM buffer, Monte Carlo finish range) lives in `@pendi/engine`'s
 * `projects.ts`, shared by the API and local mode.
 */
export class ProjectRepository extends BaseRepository {
  protected tableName = "project";

  async createFor(
    userId: string,
    project: Omit<Project, "id">,
  ): Promise<Project> {
    const created = await this.create({ ...project, user: userId });
    return Project.parse(created);
  }

  async get(userId: string, id: string): Promise<Project | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM project WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
    const parsed = Project.safeParse(this.plain(rows?.[0]));
    return parsed.success ? parsed.data : null;
  }

  async patch(
    userId: string,
    id: string,
    data: NullablePatch<Omit<Project, "id">>,
  ): Promise<Project | null> {
    await this.db.query(
      `UPDATE project MERGE $__data WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { __data: data, tid: id, uid: userId },
    );
    return this.get(userId, id);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.db.query(
      `DELETE project WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
  }

  async listByUser(userId: string): Promise<Project[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM project WHERE ${USER_WHERE};`,
      { uid: userId },
    );
    return (rows ?? [])
      .map((r) => Project.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  /** Unset `completedAt` (a done project re-opened) — MERGE can't remove a
   *  field, so this is an explicit UNSET-style update. */
  async clearCompletion(userId: string, id: string): Promise<void> {
    await this.db.query(
      `UPDATE project SET completedAt = NONE WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
  }
}

/**
 * Project steps — each its own row (individually reorderable, dependency-
 * linked, and assignable in group projects). Rows carry both `user` (owner)
 * and `projectId` so ownership checks and per-project reads stay one query.
 */
export class ProjectStepRepository extends BaseRepository {
  protected tableName = "project_step";

  async createFor(
    userId: string,
    projectId: string,
    step: Omit<ProjectStep, "id" | "projectId">,
  ): Promise<ProjectStep> {
    const created = await this.create({ ...step, projectId, user: userId });
    return ProjectStep.parse(created);
  }

  async get(userId: string, id: string): Promise<ProjectStep | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM project_step WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
    const parsed = ProjectStep.safeParse(this.plain(rows?.[0]));
    return parsed.success ? parsed.data : null;
  }

  async patch(
    userId: string,
    id: string,
    data: NullablePatch<Omit<ProjectStep, "id" | "projectId">>,
  ): Promise<ProjectStep | null> {
    await this.db.query(
      `UPDATE project_step MERGE $__data WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { __data: data, tid: id, uid: userId },
    );
    return this.get(userId, id);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.db.query(
      `DELETE project_step WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
  }

  async listByProject(
    userId: string,
    projectId: string,
  ): Promise<ProjectStep[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM project_step WHERE projectId = $pid AND ${USER_WHERE};`,
      { pid: projectId, uid: userId },
    );
    return (rows ?? [])
      .map((r) => ProjectStep.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  async listByUser(userId: string): Promise<ProjectStep[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM project_step WHERE ${USER_WHERE};`,
      { uid: userId },
    );
    return (rows ?? [])
      .map((r) => ProjectStep.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  async removeByProject(userId: string, projectId: string): Promise<void> {
    await this.db.query(
      `DELETE project_step WHERE projectId = $pid AND ${USER_WHERE};`,
      { pid: projectId, uid: userId },
    );
  }

  /** Unset `completedAt` (a done step re-opened) — MERGE can't remove a
   *  field, so this is an explicit UNSET-style update. */
  async clearCompletion(userId: string, id: string): Promise<void> {
    await this.db.query(
      `UPDATE project_step SET completedAt = NONE WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
  }
}

// ── Group-project memberships (composite id [projectId, userId]) ─────────────

/** Membership edge — composite NATURAL id [projectId, userId], like
 *  `circle_member`. The wire `ProjectMember` wraps a resolved `PublicUser`;
 *  this row stores only the user id. */
export interface ProjectMemberRow {
  project: string;
  user: string;
  role: "owner" | "member";
  /** Minutes per cycle this member gives the project. */
  dailyCapacityMin: number;
  workingDays?: Weekday[];
  /** ISO dates this member is away — allocation schedules around them. */
  timeOff: string[];
  skills: ProjectSkill[];
  joinedAt: string;
  /** Invite lifecycle — absent (legacy rows) reads as an accepted member.
   *  'invited' rows carry NO project access until accepted (security). */
  status?: "invited" | "member";
}

export class ProjectMemberRepository extends BaseRepository {
  protected tableName = "project_member";

  async upsert(row: ProjectMemberRow): Promise<void> {
    await this.db.query(
      `UPSERT type::record('project_member', [$pid, $uid]) CONTENT $data;`,
      { pid: row.project, uid: row.user, data: row },
    );
  }

  async get(
    projectId: string,
    userId: string,
  ): Promise<ProjectMemberRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT project, user, role, dailyCapacityMin, workingDays, timeOff, skills, joinedAt, status
         FROM type::record('project_member', [$pid, $uid]);`,
      { pid: projectId, uid: userId },
    );
    return (this.plain(rows?.[0]) as ProjectMemberRow | null) ?? null;
  }

  async remove(projectId: string, userId: string): Promise<void> {
    await this.db.query(
      `DELETE type::record('project_member', [$pid, $uid]);`,
      { pid: projectId, uid: userId },
    );
  }

  async listByProject(projectId: string): Promise<ProjectMemberRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT project, user, role, dailyCapacityMin, workingDays, timeOff, skills, joinedAt, status
         FROM project_member WHERE project = $pid;`,
      { pid: projectId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as ProjectMemberRow] : [];
    });
  }

  async listByUser(userId: string): Promise<ProjectMemberRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT project, user, role, dailyCapacityMin, workingDays, timeOff, skills, joinedAt, status
         FROM project_member WHERE user = $uid;`,
      { uid: userId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as ProjectMemberRow] : [];
    });
  }

  async removeByProject(projectId: string): Promise<void> {
    await this.db.query(`DELETE project_member WHERE project = $pid;`, {
      pid: projectId,
    });
  }
}
