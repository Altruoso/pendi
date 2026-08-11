// The things a person owes themselves: todos, reminders, focus sessions,
// exam plans, and the day's journal entry.

import { z } from "zod";
import { ClockTime, TaskAppeal, Weekday } from "./core.js";
import { ExamSlot, ExamSlotInput } from "./pursuits.js";

// ── Todos, reminders, focus sessions, exam plans ─────────────────────────────

/**
 * Task priority P0–P3 — 0 is the MOST important. It's an urgency *multiplier*:
 * the lower the number, the higher the weight (P0 ×4, P1 ×3, P2 ×2, P3 ×1), so a
 * P0 always outranks the same-deadline P3. Combined with deadline proximity by
 * {@link urgencyScore} in @pendi/engine to rank what to do first. Optional on the
 * wire (legacy items have none); treated as the default {@link DEFAULT_PRIORITY}.
 */
export const TaskPriority = z.number().int().min(0).max(3);
export type TaskPriority = z.infer<typeof TaskPriority>;
/** The priority assumed when none is set (P2 — a normal task). */
export const DEFAULT_PRIORITY = 2;

/** One sub-step of a broken-down to-do — a checklist row, not a child todo. */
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
  /** Hard deadline (date) — sorts and badges the list. */
  deadline: z.iso.date().optional(),
  /** When to nudge (datetime) — creates/feeds a reminder. */
  remindAt: z.iso.datetime().optional(),
  status: z.enum(["open", "done"]).default("open"),
  /** Priority P0–P3 (0 = most important). See {@link TaskPriority}. */
  priority: TaskPriority.optional(),
  /** Do-not-surface-before gate: this to-do is NOT recommended or nudged before
   *  this instant (e.g. an exam registration that opens later). The moment it
   *  passes, the item can still be P0. Optional ISO datetime. */
  notBefore: z.iso.datetime().optional(),
  /** Link back to a goal this advances, if any. */
  goalLabel: z.string().optional(),
  estimatedMin: z.number().int().min(5).max(480).optional(),
  /** A tiny, concrete first action ("open the doc, write one sentence") —
   *  the activation scaffold (docs/ATTENTION_STYLE.md). */
  firstStep: z.string().max(200).optional(),
  /** If-then plan ("When I finish lunch, I will open the file") — an
   *  implementation intention (Gollwitzer & Sheeran 2006; large effects in
   *  ADHD samples, Gawrilow 2011 d≈1.09). Surfaced on the card + reminder. */
  ifThen: z.string().max(240).optional(),
  /** "Break it down" checklist. Manual path: the user types them; AI only
   *  prefills the same editable list. */
  subtasks: z.array(TodoSubtask).max(20).optional(),
  /** How this task sits with them — see {@link TaskAppeal}. */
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
 * Patch a to-do. The write is a MERGE, so **an absent key leaves the stored
 * value alone** — which is why every field a person can EMPTY is nullable here
 * rather than merely optional.
 *
 * `.optional()` alone cannot tell "I didn't touch this" from "I took this
 * off": both travel as an absent key, and the stored value outlives the
 * gesture that removed it. Each nullable field below had (or would have had)
 * that bug in the product: the reminder that kept firing after its time was
 * emptied, the "Unlink" item on a to-do's hobby menu that linked it right back,
 * the deadline and the not-before gate the chat could clear and the form could
 * not.
 *
 * **Absent leaves it; `null` REMOVES it; a value replaces it.** Nullability is
 * layered onto the create side's OWN field schemas, so a limit can never drift
 * between the two doors.
 *
 * Two fields deliberately stay merely optional:
 * - `priority` — absent IS {@link DEFAULT_PRIORITY}, so "clear it" and "set P2"
 *   are the same row. There is no removed state to reach.
 * - `subtasks` — an empty list already says "none left", the schema accepts it,
 *   and a nullable would be a second spelling of the same thing.
 *
 * **A form built on this must SEED every nullable field from the to-do it is
 * editing** — `sveltekit-superforms` defaults a nullable to `null`, so a form
 * started on the bare schema submits a clear for everything nobody touched.
 * See {@link UpdateTrackerRequest} for the seeding rule in full.
 */
export const UpdateTodoRequest = CreateTodoRequest.partial().extend({
  status: z.enum(["open", "done"]).optional(),
  /**
   * NULLABLE on purpose. `.optional()` alone cannot say "the user cleared the
   * reminder time": absent and cleared look identical on the wire, so emptying
   * the field left the linked reminder standing and it fired anyway. An
   * explicit `null` means clear it, and the data layer removes the reminder.
   */
  remindAt: z.iso.datetime().nullable().optional(),
  /** A deadline someone set and then decided they were wrong about. */
  deadline: CreateTodoRequest.shape.deadline.nullable(),
  /** The do-not-surface-before gate: removing it lets the item come back now. */
  notBefore: CreateTodoRequest.shape.notBefore.nullable(),
  notes: CreateTodoRequest.shape.notes.nullable(),
  estimatedMin: CreateTodoRequest.shape.estimatedMin.nullable(),
  /** `null` unlinks the to-do from the goal it was advancing — the "Unlink"
   *  the plate's hobby menu already offers. Same rule, same reason as
   *  {@link UpdateProjectRequest.linkedGoalLabel}. */
  goalLabel: CreateTodoRequest.shape.goalLabel.nullable(),
  firstStep: CreateTodoRequest.shape.firstStep.nullable(),
  ifThen: CreateTodoRequest.shape.ifThen.nullable(),
  /** How the task sits with them is a thing they can stop saying — the editor's
   *  chips already toggle OFF. Mirrors {@link UpdateProjectStepRequest.appeal}. */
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
  /** Priority P0–P3 (0 = most important). See {@link TaskPriority}. */
  priority: TaskPriority.optional(),
  /** Do-not-surface-before gate (see {@link Todo.notBefore}). */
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

/** A completed Pomodoro run (recorded client-side, stored for the day stat). */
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

/** Fixed coaching/tuition classes for an exam — real obligation blocks on the
 *  timeline (days + class window). Self-study (the standing practice block)
 *  fills around them; the form shows the resulting weekly split so the user
 *  can balance the two. Coaching has set hours, so it's commitment-shaped. */
export const ExamCoaching = z.object({
  days: z.array(Weekday).min(1).max(7),
  start: ClockTime,
  end: ClockTime,
});
export type ExamCoaching = z.infer<typeof ExamCoaching>;

/** An exam the user is preparing for (drives slot-pinned practice + reminders). */
export const ExamPlan = z.object({
  id: z.string(),
  /** Preset id from @pendi/presets (e.g. "exam-cat"). */
  examId: z.string(),
  label: z.string(),
  status: z.enum(["tentative", "confirmed"]).default("tentative"),
  /** The confirmed sitting slot, once known. */
  slot: ExamSlot.optional(),
  examDate: z.iso.date().optional(),
  /** The obligation pursuit this plan tracks (exams are pursuits, not hobbies). */
  pursuitId: z.string().optional(),
  /** The plan's own practice config — preset values only SEED this; the
   *  user's edits live here and win (catalog data goes stale). */
  config: z
    .object({
      /** Candidate sitting windows — practice rotates across these while the
       *  exam is tentative, then locks to the confirmed one. */
      slots: z.array(ExamSlot),
      durationMin: z.number().int().min(15).max(480),
      cadencePerWeek: z.number().int().min(1).max(7),
      /** Explicit training weekdays; when set they gate practice instead of the
       *  cadence spread (the user picks the days). */
      days: z.array(Weekday).min(1).max(7).optional(),
      /** Fixed coaching/tuition classes, when the user takes them — the
       *  self-study practice block is sized/placed around these. */
      coaching: ExamCoaching.optional(),
    })
    .optional(),
  createdAt: z.iso.datetime(),
});
export type ExamPlan = z.infer<typeof ExamPlan>;

/** Create an exam/deadline plan. Two doors, one shape: pass `examId` to
 *  seed from a preset (still overridable field-by-field), or skip it and
 *  describe the exam yourself — the manual form and the LLM tool both
 *  speak exactly this. */
export const CreateExamPlanRequest = z
  .object({
    /** Preset to seed from (optional — custom exams skip it). */
    examId: z.string().optional(),
    /** Exam name ("CAT", "AWS SAA") — required without a preset. */
    label: z.string().min(1).max(80).optional(),
    /** Known exam date (else reminders key off the typical window). */
    examDate: z.iso.date().optional(),
    /** Candidate sitting windows — practice rotates across them until the slot
     *  is confirmed. Takes precedence over slotStart/slotEnd when given. */
    windows: z.array(ExamSlotInput).min(1).optional(),
    /** Single sitting window (legacy / one-window path) — practice pins here. */
    slotStart: ClockTime.optional(),
    slotEnd: ClockTime.optional(),
    /** Practice session length + cadence; preset/defaults fill the gaps. */
    durationMin: z.number().int().min(15).max(480).optional(),
    cadencePerWeek: z.number().int().min(1).max(7).optional(),
    /** Explicit training weekdays — when set they gate practice instead of the
     *  cadence spread. Omit to let Pendi spread by cadencePerWeek. */
    days: z.array(Weekday).min(1).max(7).optional(),
    /** Fixed coaching/tuition classes, if any — omit when self-study only. */
    coaching: ExamCoaching.optional(),
  })
  .refine((v) => v.examId != null || v.label != null, {
    message: "pass examId or describe the exam (label)",
  });
export type CreateExamPlanRequest = z.infer<typeof CreateExamPlanRequest>;

/** Patch an existing plan — everything stays editable after creation.
 *  `coaching: null` explicitly drops coaching; omitting it leaves it as-is. */
export const UpdateExamPlanRequest = z.object({
  label: z.string().min(1).max(80).optional(),
  /**
   * The sitting date, once it is known. NULLABLE, not merely optional: the
   * update is a merge over the stored plan, so an absent key keeps whatever is
   * there, and a date entered by mistake could never be taken back out — the
   * dialog said "Updated" and reopened showing the date the person had just
   * deleted.
   *
   * **Absent leaves the stored date; `null` REMOVES it; a date replaces it.**
   * Removing it returns the plan to the state every plan starts in — a
   * `tentative` exam whose practice rotates across its candidate windows and
   * whose confirm-your-slot reminder is still the honest thing to send. It also
   * clears the pursuit's target date, because a finish line for a date nobody
   * knows is a countdown to nothing.
   */
  examDate: z.iso.date().nullable().optional(),
  windows: z.array(ExamSlotInput).min(1).optional(),
  slotStart: ClockTime.optional(),
  slotEnd: ClockTime.optional(),
  durationMin: z.number().int().min(15).max(480).optional(),
  cadencePerWeek: z.number().int().min(1).max(7).optional(),
  /** Explicit training weekdays (override the cadence spread); `null` clears
   *  them back to the auto-spread, omitting leaves them as-is. */
  days: z.array(Weekday).min(1).max(7).nullable().optional(),
  coaching: ExamCoaching.nullable().optional(),
});
export type UpdateExamPlanRequest = z.infer<typeof UpdateExamPlanRequest>;

export const ConfirmExamPlanRequest = z.object({
  examDate: z.iso.date(),
  slotLabel: z.string(),
});
export type ConfirmExamPlanRequest = z.infer<typeof ConfirmExamPlanRequest>;

/** AI prefill for the exam form (the "✨ Autofill" button). Every field is a
 *  starting point the user reviews and edits — catalog/AI knowledge goes
 *  stale, so the user's word always wins. `aiAvailable: false` means no key is
 *  configured; the manual form and presets carry on unaffected. Coaching is
 *  never guessed — it's the user's own circumstance. */
export const ExamSuggestion = z.object({
  aiAvailable: z.boolean(),
  examDate: z.iso.date().optional(),
  /** Candidate sitting windows the AI looked up — many exams run multiple
   *  shifts; the form fills them all and practice rotates across them. Label
   *  is cosmetic (the form derives its own from the time). */
  windows: z
    .array(
      z.object({
        label: z.string().default(""),
        start: ClockTime,
        end: ClockTime,
      }),
    )
    .optional(),
  /** Single-window fallback (used only when `windows` is absent). */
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

// ── Journal (per-day rich entry) ─────────────────────────────────────────────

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
