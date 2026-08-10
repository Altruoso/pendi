import { ExamPlan, FocusSession, Reminder, Todo } from "@pendi/types";
import { BaseRepository } from "../base.repository";
import type { DbHandle } from "../db-handle";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

/** Just the slice of {@link ReminderRepository} the todo lifecycle needs. */
export interface TodoLinkedReminders {
  listByUser(userId: string): Promise<Reminder[]>;
  createFor(userId: string, reminder: Omit<Reminder, "id">): Promise<Reminder>;
  removeByEntity(
    userId: string,
    kind: NonNullable<Reminder["entityRef"]>["kind"],
    id: string,
  ): Promise<void>;
}

/**
 * The rows that hang off a todo from OUTSIDE it (issue #180): a `time_slice`
 * whose target is this todo, and its ledger.
 *
 * A slice of the cohesion repositories, declared here for the same reason
 * {@link TodoLinkedReminders} is — see {@link TodoRepository.remove}. Optional
 * on the constructor so a read-only caller need not wire it, but every runtime
 * that can DELETE a todo passes it.
 */
export interface TodoDependents {
  removeSlicesByTarget(userId: string, targetId: string): Promise<void>;
  removeLedgerBySubject(userId: string, subjectId: string): Promise<void>;
}

/**
 * The fields an edit can REMOVE, not merely leave alone — the exact set
 * `UpdateTodoRequest` makes nullable, and the reason both halves have to agree:
 * a `null` the request accepts and this type narrows away never reaches the
 * MERGE, so the clear is lost one layer below the one that promised it.
 *
 * `priority` is deliberately absent: an absent priority IS `DEFAULT_PRIORITY`,
 * so there is no removed state to reach. `subtasks` too — an empty list already
 * says "none left".
 */
type TodoClearable =
  | "remindAt"
  | "deadline"
  | "notBefore"
  | "notes"
  | "estimatedMin"
  | "goalLabel"
  | "firstStep"
  | "ifThen"
  | "appeal";

/**
 * A todo patch, plus the fields that must be able to say "cleared".
 *
 * Those are re-declared (via `Omit` + a mapped type) rather than intersected:
 * an intersection would narrow `string | null` back to `string`, which is the
 * whole bug. `null` MERGEs as a stored NULL and `plain()` strips NULLs at read,
 * so a cleared field parses as absent again — the house mechanism documented on
 * `cohesion.repository.ts`.
 */
export type TodoPatch = Omit<Partial<Omit<Todo, "id">>, TodoClearable> & {
  /** `null` = the user took the value off; absent = they didn't touch it.
   *  For `remindAt` the clear also drops the linked reminder — see
   *  {@link TodoRepository.syncReminder}. */
  [K in TodoClearable]?: Todo[K] | null;
};

export class TodoRepository extends BaseRepository {
  protected tableName = "todo";

  /**
   * The linked-reminder collaborator. Optional so a caller that only reads
   * todos need not wire it, but every WRITE path in the product passes it —
   * see the lifecycle note on {@link syncReminder}.
   */
  constructor(
    handle: DbHandle,
    private readonly reminders?: TodoLinkedReminders,
    /** Time slices targeting this todo, and its ledger — see {@link remove}. */
    private readonly dependents?: TodoDependents,
  ) {
    super(handle);
  }

  async createFor(userId: string, todo: Omit<Todo, "id">): Promise<Todo> {
    const created = await this.create({ ...todo, user: userId });
    return Todo.parse(created);
  }

  async patch(
    userId: string,
    id: string,
    data: TodoPatch,
    opts?: { emailReminder?: boolean },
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
    if (!parsed.success) return null;
    await this.syncReminder(userId, parsed.data, data, opts?.emailReminder);
    return parsed.data;
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.db.query(
      `DELETE todo WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
    // A deleted todo's reminder has nothing left to point at, and would fire
    // naming something that no longer exists.
    await this.reminders?.removeByEntity(userId, "todo", id);
    // Same argument, two more tables (issue #180). `TimeSliceTarget` has a
    // `todo` arm and `ProgressSubjectKind` has a `todo` member, both checked at
    // write, so these rows are routinely real. Deleting a todo is an explicit
    // erase with no parent to re-home to — unlike a project STEP, whose
    // its rows are detached rather than dying with it.
    //
    // This lives in the repository, not the controller, for exactly the reason
    // the reminder lifecycle above does: the chat tool `remove_todo` writes
    // straight through here on BOTH runtimes, so a rule enforced one level up
    // would be bypassed by "Pendi, I did that one" and leave a slice pointing
    // at nothing.
    await this.dependents?.removeSlicesByTarget(userId, id);
    await this.dependents?.removeLedgerBySubject(userId, id);
  }

  /**
   * Keep a todo's linked reminder honest. This lives HERE, in the data layer,
   * rather than in the HTTP controller, because the controller is only one of
   * the doors: the AI chat tools (`update_todo` / `remove_todo`) write straight
   * through this repository, so a lifecycle enforced one level up would be
   * bypassed entirely by "Pendi, I paid that bill" — the reminder would stay
   * pending and buzz hours later for finished work. One crossing point, one
   * rule, so the manual form and the tool cannot drift (see AI.md).
   *
   * Three transitions matter:
   * - completed → drop the cue; there is nothing left to remind about.
   * - `remindAt` cleared (explicit null) → drop the cue; the user removed it.
   * - `remindAt` moved → replace the cue, so it fires at the new instant and
   *   not the old one. The message is rebuilt too, in case the title or
   *   deadline moved with it.
   *
   * Re-opening a todo does NOT resurrect a cue: its instant has passed, and
   * choosing a new one would be inventing a time the user never picked.
   */
  private async syncReminder(
    userId: string,
    todo: Todo,
    patch: TodoPatch,
    emailReminder?: boolean,
  ): Promise<void> {
    if (!this.reminders) return;
    if (patch.status === "done" || patch.remindAt === null) {
      await this.reminders.removeByEntity(userId, "todo", todo.id);
      return;
    }
    if (!patch.remindAt) return;
    // The email choice carries forward unless this patch restates it, so
    // moving a time never silently downgrades how the reminder reaches you.
    const existing = (await this.reminders.listByUser(userId)).find(
      (r) => r.entityRef?.kind === "todo" && r.entityRef.id === todo.id,
    );
    await this.reminders.removeByEntity(userId, "todo", todo.id);
    await this.reminders.createFor(userId, {
      message:
        todo.ifThen ??
        (todo.deadline ? `${todo.title}, due ${todo.deadline}.` : todo.title),
      dueAt: patch.remindAt,
      email: emailReminder ?? existing?.email ?? false,
      status: "pending",
      priority: todo.priority,
      notBefore: todo.notBefore,
      entityRef: { kind: "todo", id: todo.id },
      createdAt: new Date().toISOString(),
    });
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
