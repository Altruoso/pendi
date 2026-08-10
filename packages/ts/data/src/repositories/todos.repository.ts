import { ExamPlan, FocusSession, Reminder, Todo } from "@pendi/types";
import { BaseRepository } from "../base.repository";
import type { DbHandle } from "../db-handle";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

/**
 * The one clock this file reads.
 *
 * A stamp written onto a row IS a wall-clock read — that is what "when did this
 * happen" means at the data boundary — so it is taken here rather than accepted
 * from a caller. The house does the same wherever a write records an instant
 * (`CalendarFeedRepository.getOrCreate`, `BillingRepository`); the `nowIso`
 * PARAMETERS elsewhere in this package all belong to reads, where the caller
 * genuinely picks a horizon. Handing the instant in is precisely what let the
 * chat door and the HTTP door disagree about completion in the first place.
 */
const nowIso = () => new Date().toISOString();

/** Wrap a batch so it applies all-or-nothing. SurrealDB commits each statement
 *  of an unwrapped multi-statement query SEPARATELY, so a status write and the
 *  completion stamp that belongs to it would otherwise be interruptible exactly
 *  between the two — leaving an OPEN to-do carrying a completion instant, or a
 *  done one carrying none. The same idiom guards the other multi-statement
 *  writes in this package (`AvailabilityMarksRepository.atomically`,
 *  `CalendarRepository.replaceForSource`, `BillingRepository`'s alias fold). */
const atomically = (stmts: readonly string[]): string =>
  ["BEGIN TRANSACTION;", ...stmts, "COMMIT TRANSACTION;"].join("\n");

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
 *
 * `completedAt` is omitted outright: it is DERIVED from the status transition
 * by {@link TodoRepository.completionWrite}, never handed in. `UpdateTodoRequest`
 * has no such field either, so no door can express it, and the row's answer to
 * "when did you finish this" has exactly one author.
 */
export type TodoPatch = Omit<
  Partial<Omit<Todo, "id">>,
  TodoClearable | "completedAt"
> & {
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

  /**
   * The same rule as {@link patch}, at the other door: the completion instant
   * is DERIVED from the status, never handed in.
   *
   * No live caller creates a finished to-do — the HTTP form, the on-device
   * door and `create_todo` all hard-code `status: 'open'` — but the parameter
   * type admits one, and a row born done-without-a-stamp (or open-WITH one) is
   * exactly the pair `patch` now makes unreachable. Deriving here rather than
   * forbidding it means a future "log something I already did" door is stamped
   * without having to remember to be.
   *
   * The type is left wide on purpose: narrowing it to `Omit<…, "completedAt">`
   * while `TodosPort.createFor` stays wide would recreate at THIS method the
   * accepted-by-the-type / discarded-by-the-runtime drift that the port's
   * `patch` omit exists to prevent. Both surfaces stay wide, and agree.
   */
  async createFor(userId: string, todo: Omit<Todo, "id">): Promise<Todo> {
    const { completedAt: _derived, ...fields } = todo;
    const created = await this.create({
      ...fields,
      user: userId,
      ...(fields.status === "done" ? { completedAt: nowIso() } : {}),
    });
    return Todo.parse(created);
  }

  async patch(
    userId: string,
    id: string,
    data: TodoPatch,
    opts?: { emailReminder?: boolean },
  ): Promise<Todo | null> {
    // The stamp belongs to the transition, not to the patch. `TodoPatch` omits
    // `completedAt` so no typed caller can send one, but the native local door
    // hands its body through `as never`, so strip it here rather than trust
    // every call site's types — one author for the field, no exceptions.
    const { completedAt: _derived, ...fields } = data as TodoPatch & {
      completedAt?: string;
    };
    const completion = this.completionWrite(data.status);
    // ONE query, and a TRANSACTION the moment there are two statements: the
    // status and its stamp are a single fact about the row, and SurrealDB
    // commits each statement of an unwrapped batch separately. Split across two
    // round trips, a crash in between leaves `status: 'open'` beside a stale
    // instant — and set-once cannot heal that, because `??` only fills a
    // MISSING value, never corrects a wrong one. (The reminder lifecycle below
    // is a separate call and stays one: its equivalent half-write self-corrects
    // on the next patch, where this one would be permanent.)
    const stmts = [
      `UPDATE todo MERGE $__data WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      ...(completion ? [completion.sql] : []),
    ];
    await this.db.query(stmts.length > 1 ? atomically(stmts) : stmts[0], {
      __data: fields,
      tid: id,
      uid: userId,
      ...completion?.bind,
    });
    // The write lands before the read, so the row this returns is the row the
    // next reader sees.
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM todo WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
    const parsed = Todo.safeParse(this.plain(rows?.[0]));
    if (!parsed.success) return null;
    await this.syncReminder(userId, parsed.data, data, opts?.emailReminder);
    return parsed.data;
  }

  /**
   * The statement that stamps (or unstamps) `completedAt`, for the caller to
   * run in the SAME query as the status write — see {@link patch}. It returns
   * SQL rather than executing it precisely so the two cannot be torn apart.
   *
   * This lives HERE for the same reason {@link syncReminder} does, and it was
   * the same bug: the HTTP controller stamped the instant itself, and the chat
   * tool `update_todo` and the on-device `updateTodo` write straight through
   * this repository, so "Pendi, I did that one" completed a to-do with no
   * completion time at all. The row that came out depended on which door you
   * walked through — and an unstamped done to-do sorts to the bottom of "Done
   * lately" (both the API's sort and the plate's read on `completedAt ?? ''`),
   * so the thing you just finished is the one that vanishes.
   *
   * Two transitions, and the SurrealQL is the house idiom for each:
   * - **→ done**: `completedAt = (completedAt ?? $now)` — set-once, exactly the
   *   guard `CalendarFeedRepository.getOrCreate` uses. Re-asserting done keeps
   *   the ORIGINAL instant: the field records when the person finished the
   *   thing, not when a write last mentioned it, and a retry, an offline replay
   *   or a second Confirm on the same chat card must not walk the item back to
   *   the top of "Done lately" for something that already happened. The `??`
   *   also HEALS a legacy row completed through chat before this existed: the
   *   next write of `done` fills the blank rather than leaving it forever.
   * - **→ anything else**: `completedAt = NONE`. A MERGE cannot remove a field
   *   (an `undefined` never leaves the caller), which is why re-opening used to
   *   leave a stale completion time on an open to-do; the explicit UNSET is how
   *   `ProjectRepository.clearCompletion` and its siblings do it.
   *
   * A patch that says nothing about status touches nothing: a retitle is not a
   * statement about when the work finished.
   */
  private completionWrite(
    status?: Todo["status"],
  ): { sql: string; bind: Record<string, unknown> } | null {
    if (!status) return null;
    if (status === "done") {
      return {
        sql: `UPDATE todo SET completedAt = (completedAt ?? $now)
          WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
        bind: { now: nowIso() },
      };
    }
    return {
      sql: `UPDATE todo SET completedAt = NONE
        WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      bind: {},
    };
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
      createdAt: nowIso(),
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
