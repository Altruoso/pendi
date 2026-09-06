// The things a person owes themselves: todos, reminders, focus sessions,
// exam plans, and the day's journal entry.

import { z } from "zod";
import { ClockTime, TaskAppeal, Weekday } from "./core.js";
import { ExamSlot, ExamSlotInput } from "./pursuits.js";
import { CLEAR_DONE_MS, type ClearDoneAfter } from "./time-slices.js";

/**
 * P0–P3, where **0 is the MOST important** — an urgency multiplier that runs
 * backwards to the number. Absent reads as {@link DEFAULT_PRIORITY}.
 */
export const TaskPriority = z.number().int().min(0).max(3);
export type TaskPriority = z.infer<typeof TaskPriority>;
export const DEFAULT_PRIORITY = 2;

/** A checklist row, not a child todo. */
export const TodoSubtask = z.object({
  id: z.string(),
  title: z.string().min(1).max(200),
  done: z.boolean().default(false),
});
export type TodoSubtask = z.infer<typeof TodoSubtask>;

export const Todo = z.object({
  id: z.string(),
  title: z.string().min(1),
  notes: z.string().optional(),
  deadline: z.iso.date().optional(),
  /** When to nudge — creates and feeds a reminder. */
  remindAt: z.iso.datetime().optional(),
  status: z.enum(["open", "done"]).default("open"),
  priority: TaskPriority.optional(),
  /** A do-not-surface-BEFORE gate: not recommended or nudged until this instant,
   *  after which the item can still be P0. Orthogonal to `priority`. */
  notBefore: z.iso.datetime().optional(),
  goalLabel: z.string().optional(),
  estimatedMin: z.number().int().min(5).max(480).optional(),
  /** A tiny concrete first action — "open the doc, write one sentence"
   *  (docs/ATTENTION_STYLE.md). */
  firstStep: z.string().max(200).optional(),
  /** An implementation intention: "When I finish lunch, I will open the file"
   *  (docs/ATTENTION_STYLE.md). */
  ifThen: z.string().max(240).optional(),
  subtasks: z.array(TodoSubtask).max(20).optional(),
  appeal: TaskAppeal.optional(),
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().optional(),
});
export type Todo = z.infer<typeof Todo>;

export const CreateTodoRequest = z.object({
  title: z.string().min(1),
  notes: z.string().optional(),
  deadline: z.iso.date().optional(),
  remindAt: z.iso.datetime().optional(),
  priority: TaskPriority.optional(),
  notBefore: z.iso.datetime().optional(),
  goalLabel: z.string().optional(),
  estimatedMin: z.number().int().min(5).max(480).optional(),
  firstStep: z.string().max(200).optional(),
  ifThen: z.string().max(240).optional(),
  appeal: TaskAppeal.optional(),
  /** Subtask titles; ids are assigned at the data boundary. */
  subtasks: z
    .array(
      z.object({
        id: z.string().optional(),
        title: z.string().min(1).max(200),
        done: z.boolean().default(false),
      }),
    )
    .max(20)
    .optional(),
  /** Also email the reminder (when `remindAt` set). */
  emailReminder: z.boolean().default(false),
});
export type CreateTodoRequest = z.infer<typeof CreateTodoRequest>;

/**
 * Patch a to-do — and the canonical statement of the family rule the other
 * `Update*Request` shapes in this package point at.
 *
 * The write is a MERGE, so **absent leaves it; `null` REMOVES it; a value
 * replaces it.** Every field a person can EMPTY is therefore nullable rather
 * than merely optional: `.optional()` alone cannot tell "I didn't touch this"
 * from "I took this off". Nullability is layered onto the create side's OWN
 * field schemas, so a limit cannot drift between the two doors.
 *
 * `priority` and `subtasks` stay merely optional: absent priority IS
 * {@link DEFAULT_PRIORITY}, and an empty subtask list already says "none left",
 * so neither has a removed state to reach.
 *
 * **A form built on this must SEED every nullable field from the to-do it is
 * editing** — `sveltekit-superforms` defaults a nullable to `null`, so a form
 * started on the bare schema submits a clear for everything nobody touched
 * (docs/TRACKERS.md §"Editing a tracker" has the seeding call).
 */
export const UpdateTodoRequest = CreateTodoRequest.partial().extend({
  status: z.enum(["open", "done"]).optional(),
  /** `null` clears the time AND removes the linked reminder; clearing one
   *  without the other leaves a reminder that fires anyway. */
  remindAt: z.iso.datetime().nullable().optional(),
  deadline: CreateTodoRequest.shape.deadline.nullable(),
  notBefore: CreateTodoRequest.shape.notBefore.nullable(),
  notes: CreateTodoRequest.shape.notes.nullable(),
  estimatedMin: CreateTodoRequest.shape.estimatedMin.nullable(),
  goalLabel: CreateTodoRequest.shape.goalLabel.nullable(),
  firstStep: CreateTodoRequest.shape.firstStep.nullable(),
  ifThen: CreateTodoRequest.shape.ifThen.nullable(),
  appeal: CreateTodoRequest.shape.appeal.nullable(),
});
export type UpdateTodoRequest = z.infer<typeof UpdateTodoRequest>;

export const ReminderEntityRef = z.object({
  kind: z.enum(["todo", "exam", "meetup", "media", "other"]),
  id: z.string(),
});
export type ReminderEntityRef = z.infer<typeof ReminderEntityRef>;

export const Reminder = z.object({
  id: z.string(),
  message: z.string().min(1),
  dueAt: z.iso.datetime(),
  email: z.boolean().default(false),
  status: z.enum(["pending", "sent", "dismissed"]).default("pending"),
  priority: TaskPriority.optional(),
  /** See {@link Todo}.`notBefore`. */
  notBefore: z.iso.datetime().optional(),
  entityRef: ReminderEntityRef.optional(),
  createdAt: z.iso.datetime(),
});
export type Reminder = z.infer<typeof Reminder>;

export const CreateReminderRequest = z.object({
  message: z.string().min(1),
  dueAt: z.iso.datetime(),
  email: z.boolean().default(false),
  priority: TaskPriority.optional(),
  notBefore: z.iso.datetime().optional(),
  entityRef: ReminderEntityRef.optional(),
});
export type CreateReminderRequest = z.infer<typeof CreateReminderRequest>;

/** A FINISHED pomodoro run. The live one is `LiveFocusSession` (focus.ts). */
export const FocusSession = z.object({
  id: z.string(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().optional(),
  workMin: z.number().int().min(5).max(120),
  breakMin: z.number().int().min(0).max(60),
  completedIntervals: z.number().int().min(0).default(0),
  todoId: z.string().optional(),
  blockUid: z.string().optional(),
});
export type FocusSession = z.infer<typeof FocusSession>;

export const RecordFocusRequest = FocusSession.omit({ id: true });
export type RecordFocusRequest = z.infer<typeof RecordFocusRequest>;

/** Fixed coaching classes — commitment-shaped, because they have set hours.
 *  Self-study practice is placed AROUND these. */
export const ExamCoaching = z.object({
  days: z.array(Weekday).min(1).max(7),
  start: ClockTime,
  end: ClockTime,
});
export type ExamCoaching = z.infer<typeof ExamCoaching>;

/** An exam the user is preparing for — the editable source of truth that
 *  `PursuitExam` (pursuits.ts) mirrors for the engine. */
export const ExamPlan = z.object({
  id: z.string(),
  /** Preset id from `@pendi/presets`. */
  examId: z.string(),
  label: z.string(),
  status: z.enum(["tentative", "confirmed"]).default("tentative"),
  slot: ExamSlot.optional(),
  examDate: z.iso.date().optional(),
  pursuitId: z.string().optional(),
  /** A preset only SEEDS this; the user's edits live here and win. */
  config: z
    .object({
      /** Practice rotates across these while the exam is tentative. */
      slots: z.array(ExamSlot),
      durationMin: z.number().int().min(15).max(480),
      cadencePerWeek: z.number().int().min(1).max(7),
      /** When set, these gate practice INSTEAD of the cadence spread. */
      days: z.array(Weekday).min(1).max(7).optional(),
      coaching: ExamCoaching.optional(),
    })
    .optional(),
  createdAt: z.iso.datetime(),
});
export type ExamPlan = z.infer<typeof ExamPlan>;

/** Two doors, one shape: `examId` seeds from a preset and stays overridable
 *  field-by-field, or describe the exam yourself. */
export const CreateExamPlanRequest = z
  .object({
    examId: z.string().optional(),
    /** Required WITHOUT a preset. */
    label: z.string().min(1).max(80).optional(),
    /** Absent → reminders key off the preset's typical window instead. */
    examDate: z.iso.date().optional(),
    /** Takes precedence over `slotStart`/`slotEnd` when given. */
    windows: z.array(ExamSlotInput).min(1).optional(),
    /** The one-window path; practice pins here rather than rotating. */
    slotStart: ClockTime.optional(),
    slotEnd: ClockTime.optional(),
    /** Gaps are filled from the preset, then from defaults. */
    durationMin: z.number().int().min(15).max(480).optional(),
    cadencePerWeek: z.number().int().min(1).max(7).optional(),
    /** When set, these gate practice INSTEAD of the cadence spread. */
    days: z.array(Weekday).min(1).max(7).optional(),
    coaching: ExamCoaching.optional(),
  })
  .refine((v) => v.examId != null || v.label != null, {
    message: "pass examId or describe the exam (label)",
  });
export type CreateExamPlanRequest = z.infer<typeof CreateExamPlanRequest>;

/** The family rule from {@link UpdateTodoRequest} applies. */
export const UpdateExamPlanRequest = z.object({
  label: z.string().min(1).max(80).optional(),
  /**
   * `null` returns the plan to the state every plan starts in: `tentative`, its
   * practice rotating across the candidate windows. It also clears the pursuit's
   * target date, because a finish line for a date nobody knows is a countdown to
   * nothing.
   */
  examDate: z.iso.date().nullable().optional(),
  windows: z.array(ExamSlotInput).min(1).optional(),
  slotStart: ClockTime.optional(),
  slotEnd: ClockTime.optional(),
  durationMin: z.number().int().min(15).max(480).optional(),
  cadencePerWeek: z.number().int().min(1).max(7).optional(),
  /** `null` clears them back to the cadence spread. */
  days: z.array(Weekday).min(1).max(7).nullable().optional(),
  coaching: ExamCoaching.nullable().optional(),
});
export type UpdateExamPlanRequest = z.infer<typeof UpdateExamPlanRequest>;

export const ConfirmExamPlanRequest = z.object({
  examDate: z.iso.date(),
  slotLabel: z.string(),
});
export type ConfirmExamPlanRequest = z.infer<typeof ConfirmExamPlanRequest>;

/** AI prefill for the exam form: every field is a starting point the user
 *  reviews and edits. `aiAvailable: false` means no key is configured, and the
 *  manual form and presets carry on unaffected. Coaching is never guessed —
 *  it is the user's own circumstance, not a fact about the exam. */
export const ExamSuggestion = z.object({
  aiAvailable: z.boolean(),
  examDate: z.iso.date().optional(),
  /** All of an exam's shifts, not the likeliest one. `label` is cosmetic — the
   *  form derives its own from the time. */
  windows: z
    .array(
      z.object({
        label: z.string().default(""),
        start: ClockTime,
        end: ClockTime,
      }),
    )
    .optional(),
  /** Read only when `windows` is absent. */
  slotStart: ClockTime.optional(),
  slotEnd: ClockTime.optional(),
  durationMin: z.number().int().min(15).max(480).optional(),
  cadencePerWeek: z.number().int().min(1).max(7).optional(),
  note: z.string().max(280).optional(),
});
export type ExamSuggestion = z.infer<typeof ExamSuggestion>;

/** Request for AI exam prefill — just the exam name/description. */
export const SuggestExamRequest = z.object({
  label: z.string().min(1).max(80),
});
export type SuggestExamRequest = z.infer<typeof SuggestExamRequest>;

/** A per-user, per-day journal entry. `content` is the editor's Markdown:
 *  emoji/stickers ride inline as `:code:` / `::code::`, embedded images/videos
 *  as durable `library:<id>` refs (resolved to a fresh presigned URL at render).
 *  `preview` is a server-derived plain-text snippet for the digest. One row per
 *  user+date. */
export const JournalEntry = z.object({
  date: z.iso.date(),
  content: z.string().max(50000).default(""),
  preview: z.string().max(280).default(""),
  updatedAt: z.iso.datetime().optional(),
});
export type JournalEntry = z.infer<typeof JournalEntry>;

/** Save (full replace) a day's journal content. */
export const SaveJournalRequest = z.object({
  date: z.iso.date(),
  content: z.string().max(50000),
});
export type SaveJournalRequest = z.infer<typeof SaveJournalRequest>;

/** Debounced autosave patch for a day's journal content. */
export const UpdateJournalRequest = z.object({
  content: z.string().max(50000),
});
export type UpdateJournalRequest = z.infer<typeof UpdateJournalRequest>;

/** Plain-text snippet of a journal entry for digests — strips embedded media,
 *  HTML, emoji/sticker shortcodes, and Markdown punctuation. Pure + shared by the
 *  hosted service and the on-device local API so both store the same preview. */
export function journalPreview(content: string): string {
  return content
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "") // markdown images
    .replace(/<[^>]+>/g, "") // html tags (embedded <video> etc.)
    .replace(/::[a-z0-9_+-]+::/gi, "") // ::sticker::
    .replace(/:[a-z0-9_+-]+:/gi, "") // :emoji:
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // links -> their text
    .replace(/[#>*_`~|-]+/g, " ") // markdown punctuation
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

/**
 * The finished to-dos a plate set to {@link ClearDoneAfter} should no longer be
 * carrying — the ONE reading of that setting, so the board and the plate page
 * cannot come to different answers about the same to-do.
 *
 * A done to-do with no `completedAt` is never swept. The field is derived at the
 * repository on the write that finished it, so absent means the row predates
 * that and there is no instant to measure from; guessing one deletes work whose
 * age nobody knows.
 */
export function staleDoneTodos(
  todos: readonly Todo[],
  after: ClearDoneAfter | undefined,
  now: number = Date.now(),
): Todo[] {
  const keepMs = after ? CLEAR_DONE_MS[after] : null;
  if (keepMs === null) return [];
  return todos.filter((t) => {
    if (t.status !== "done" || !t.completedAt) return false;
    const at = Date.parse(t.completedAt);
    return Number.isFinite(at) && now - at >= keepMs;
  });
}
