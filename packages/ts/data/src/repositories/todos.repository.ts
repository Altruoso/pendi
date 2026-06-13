import { ExamPlan, FocusSession, Reminder, Todo } from "@pendi/types";
import { BaseRepository } from "../base.repository";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

export class TodoRepository extends BaseRepository {
  protected tableName = "todo";

  async createFor(userId: string, todo: Omit<Todo, "id">): Promise<Todo> {
    const created = await this.create({ ...todo, user: userId });
    return Todo.parse(created);
  }

  async patch(
    userId: string,
    id: string,
    data: Partial<Omit<Todo, "id">>,
  ): Promise<Todo | null> {
    await this.db.query(
      `UPDATE todo MERGE $__data WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { __data: data, tid: id, uid: userId },
    );
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM todo WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
    const parsed = Todo.safeParse(this.plain(rows?.[0]));
    return parsed.success ? parsed.data : null;
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.db.query(
      `DELETE todo WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
  }

  async listByUser(userId: string): Promise<Todo[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM todo WHERE ${USER_WHERE};`,
      { uid: userId },
    );
    return (rows ?? [])
      .map((r) => Todo.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }
}

export class ReminderRepository extends BaseRepository {
  protected tableName = "reminder";

  async createFor(
    userId: string,
    reminder: Omit<Reminder, "id">,
  ): Promise<Reminder> {
    const created = await this.create({ ...reminder, user: userId });
    return Reminder.parse(created);
  }

  async listByUser(userId: string): Promise<Reminder[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM reminder WHERE ${USER_WHERE}
        ORDER BY dueAt ASC;`,
      { uid: userId },
    );
    return (rows ?? [])
      .map((r) => Reminder.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  /** Pending reminders due at/before `nowIso`, across ALL users (delivery cron). */
  async dueAcrossUsers(
    nowIso: string,
  ): Promise<{ userId: string; reminder: Reminder }[]> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT *, meta::id(id) AS id FROM reminder
        WHERE status = 'pending' AND dueAt <= $now LIMIT 200;`,
      { now: nowIso },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      if (!p) return [];
      const userId = String(p.user ?? "");
      const parsed = Reminder.safeParse(p);
      return parsed.success && userId
        ? [{ userId, reminder: parsed.data }]
        : [];
    });
  }

  async setStatus(
    userId: string,
    id: string,
    status: Reminder["status"],
  ): Promise<void> {
    await this.db.query(
      `UPDATE reminder MERGE { status: $status } WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { status, tid: id, uid: userId },
    );
  }

  /** Drop every reminder tied to one entity (e.g. all of an exam plan's
   *  confirm/eve notes when the plan is removed). */
  async removeByEntity(
    userId: string,
    kind: NonNullable<Reminder["entityRef"]>["kind"],
    id: string,
  ): Promise<void> {
    await this.db.query(
      `DELETE reminder WHERE entityRef.kind = $kind AND entityRef.id = $eid AND ${USER_WHERE};`,
      { kind, eid: id, uid: userId },
    );
  }
}

export class FocusSessionRepository extends BaseRepository {
  protected tableName = "focus_session";

  async record(
    userId: string,
    session: Omit<FocusSession, "id">,
  ): Promise<FocusSession> {
    const created = await this.create({ ...session, user: userId });
    return FocusSession.parse(created);
  }

  async forDay(userId: string, date: string): Promise<FocusSession[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM focus_session
        WHERE ${USER_WHERE} AND string::starts_with(startedAt, $date);`,
      { uid: userId, date },
    );
    return (rows ?? [])
      .map((r) => FocusSession.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }
}

export class ExamPlanRepository extends BaseRepository {
  protected tableName = "exam_plan";

  /** Upsert by the plan's own uuid (kept stable across confirm transitions). */
  async save(userId: string, plan: ExamPlan): Promise<ExamPlan> {
    const { id, ...rest } = plan;
    await this.db.query(
      `UPSERT type::record('exam_plan', $pid) CONTENT $data;`,
      { pid: id, data: { ...rest, user: userId } },
    );
    return plan;
  }

  async listByUser(userId: string): Promise<ExamPlan[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM exam_plan WHERE ${USER_WHERE};`,
      { uid: userId },
    );
    return (rows ?? [])
      .map((r) => ExamPlan.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.db.query(
      `DELETE exam_plan WHERE meta::id(id) = $pid AND ${USER_WHERE};`,
      { pid: id, uid: userId },
    );
  }
}
