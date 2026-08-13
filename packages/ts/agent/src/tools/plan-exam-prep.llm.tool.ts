import { ClockTime, ExamCoaching, ExamSlotInput, Weekday } from "@pendi/types";
import { z } from "zod";
import { anchorCard, fmtDays, fmtWindow, previewCard, row } from "./cards";
import { needsConfirmation, needsFields } from "./life-profile";
import type { LlmTool } from "./types";

/**
 * The create side of the exam flow, speaking the shared field schemas rather
 * than restating them.
 *
 * It cannot `pick()` from `CreateExamPlanRequest` the way `update_exam_plan`
 * picks from its DTO: that shape carries a `.refine()` ("pass examId or
 * describe the exam"), and `.pick()`/`.partial()`/`.omit()` on a refined schema
 * THROW at module evaluation — which takes the API down at import and is
 * invisible to `tsc`. So it borrows the pieces instead: `ExamSlotInput`,
 * `ClockTime`, `Weekday`, `ExamCoaching`, every one of them the exact object
 * the DTO uses.
 *
 * `windows` is the one that was not merely duplicated but WRONG. It restated
 * the slot with `label: z.string().default("")`, so a model that named two
 * shifts without naming them MANUFACTURED an empty label — and there is no
 * runtime parse between here and storage (`ExamsService.create` does none; the
 * controller's `safeParse` is on the HTTP path, not the chat one). The result
 * was blank chips, and a sitting that {@link ConfirmExamPlanRequest.slotLabel}
 * can only pick by a name that does not exist. `ExamSlotInput` requires a real
 * one, at this door as at the other two.
 */
const Input = z
  .object({
    examId: z.string().optional(),
    label: z.string().min(1).max(80).optional(),
    examDate: z.iso.date().optional(),
    /** Multiple candidate sitting windows — practice rotates across them until
     *  the slot is confirmed. Use when the exam offers several shifts/sessions. */
    windows: z.array(ExamSlotInput).min(1).optional(),
    /** Single sitting window (when there's just one). */
    slotStart: ClockTime.optional(),
    slotEnd: ClockTime.optional(),
    durationMin: z.number().int().min(15).max(480).optional(),
    cadencePerWeek: z.number().int().min(1).max(7).optional(),
    /** Explicit weekdays to self-study; overrides the cadence spread. */
    days: z.array(Weekday).min(1).max(7).optional(),
    coaching: ExamCoaching.optional(),
    /** Delegation flag — covers durationMin/cadencePerWeek/days only, never
     *  the exam date or sitting window (facts only the user knows). */
    useDefaults: z.boolean().optional(),
    confirm: z.boolean().optional(),
  })
  .refine((v) => v.examId != null || v.label != null, {
    message: "pass examId or describe the exam (label)",
  });

/** Mirrors the exam form 1:1 — same fields, same endpoint. The user can
 *  edit everything later from the Life page's You tab (Cultivate section). */
export const planExamPrepTool: LlmTool = {
  declaration: {
    name: "plan_exam_prep",
    description:
      "Set up exam/deadline prep: creates an OBLIGATION pursuit whose self-study practice the engine places automatically (kind work — under the ceiling, never out of leisure). ASK the user for the exam name, the date, and when it sits — never guess; catalog knowledge goes stale, the user's answer wins. Creating a NEW plan without a preset structurally requires examDate AND a sitting window (windows or slotStart/slotEnd): missing either returns needs_fields — relay it as ONE warm question (the missing facts first, durationMin/cadencePerWeek/days as a light optional tail) and create only once answered. useDefaults can stand in for durationMin/cadencePerWeek/days, and lets examDate stay empty for a TENTATIVE plan when the user explicitly says they don't know the date yet — NEVER for the sitting window. If the exam offers SEVERAL sitting windows/shifts that aren't fixed until close to the date, pass them all in `windows` — practice then ROTATES across them so the user is trained for whichever turns out real, until they confirm a slot. ALSO ask whether they're taking coaching/tuition classes: if so, capture the class days and time window (`coaching`) — fixed obligation anchors that self-study flows around. Use durationMin for session length and EITHER cadencePerWeek (how many days/week, Pendi spreads them) OR explicit `days` (the exact weekdays to study) — the user picks the days, never assume them. On success, `unfilledOptional` lists the optional fields left to defaults — offer them in your confirmation. Everything stays editable later from the Life page's You tab (Cultivate section) (or via update_exam_plan).",
    input_schema: {
      type: "object",
      properties: {
        label: { type: "string", description: "Exam name ('CAT', 'AWS SAA')" },
        examDate: {
          type: "string",
          description:
            "YYYY-MM-DD — required when creating without a preset; ask the user, never guess",
        },
        windows: {
          type: "array",
          description:
            "Multiple candidate sitting windows when the exam runs several shifts — practice rotates across them until a slot is confirmed. Prefer this over slotStart/slotEnd when more than one window exists.",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              label: {
                type: "string",
                description:
                  "Short name for the sitting, e.g. 'Morning', 'Slot 2' — required, because confirming a slot later picks it BY this name.",
              },
              start: { type: "string", description: "HH:MM" },
              end: { type: "string", description: "HH:MM" },
            },
            required: ["label", "start", "end"],
          },
        },
        slotStart: {
          type: "string",
          description: "Single sitting window start HH:MM (when there is one)",
        },
        slotEnd: {
          type: "string",
          description: "Single sitting window end HH:MM",
        },
        durationMin: {
          type: "integer",
          description: "Self-study session minutes (default 60)",
        },
        cadencePerWeek: {
          type: "integer",
          description:
            "Self-study sessions per week, spread automatically (default 4). Omit if passing explicit `days`.",
        },
        days: {
          type: "array",
          items: {
            type: "string",
            enum: ["MO", "TU", "WE", "TH", "FR", "SA", "SU"],
          },
          description:
            "Exact weekdays to self-study (e.g. ['SA','SU']) — overrides cadencePerWeek. Only set when the user names the days.",
        },
        coaching: {
          type: "object",
          description:
            "Fixed coaching/tuition classes, if the user takes them — becomes obligation anchors on the timeline. Omit for self-study only.",
          properties: {
            days: {
              type: "array",
              items: {
                type: "string",
                enum: ["MO", "TU", "WE", "TH", "FR", "SA", "SU"],
              },
              description: "Class weekdays",
            },
            start: { type: "string", description: "Class start HH:MM" },
            end: { type: "string", description: "Class end HH:MM" },
          },
          required: ["days", "start", "end"],
        },
        useDefaults: {
          type: "boolean",
          description:
            "true ONLY when the user explicitly delegated ('use defaults', 'just fill it in', 'you pick') or explicitly said a field is unknown — never on your own initiative. Covers durationMin/cadencePerWeek/days only; the exam date and sitting window are facts and never default.",
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["label"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    if (req.examId == null) {
      const missing: string[] = [];
      // The manual form allows a dateless tentative plan (reminders key off
      // the typical window) — so an explicit "I don't know the date yet"
      // (useDefaults) waives the date. The sitting window never waives.
      if (!req.examDate && !req.useDefaults) missing.push("examDate");
      const hasWindow =
        (req.windows?.length ?? 0) > 0 ||
        (req.slotStart != null && req.slotEnd != null);
      if (!hasWindow)
        missing.push("sitting window (windows or slotStart/slotEnd)");
      if (missing.length > 0) {
        return needsFields("exam", req.label ?? "the exam", missing, [
          "durationMin",
          "cadencePerWeek",
          "days",
        ]);
      }
    }
    if (!req.confirm) {
      // Preview from the user's inputs; the committed card below reads the
      // normalized server plan (labeled slots + computed status).
      // "Your slot" is the name the SERVER gives a single slotStart/slotEnd
      // window (`configFrom`), so the preview shows the row the person will
      // actually get rather than an unnamed one that then appears named.
      const previewSlots = req.windows?.length
        ? req.windows
        : req.slotStart && req.slotEnd
          ? [{ label: "Your slot", start: req.slotStart, end: req.slotEnd }]
          : [];
      const previewSlotText = previewSlots.length
        ? previewSlots
            .map(
              (s) =>
                `${s.label ? `${s.label} ` : ""}${fmtWindow(s.start, s.end)}`,
            )
            .join(" · ") + (previewSlots.length > 1 ? " · rotating" : "")
        : undefined;
      const label = req.label ?? "the exam";
      return needsConfirmation(
        previewCard("exam", "create", label, [
          ...row(
            "Exam date",
            req.examDate ?? (req.useDefaults ? "tentative" : undefined),
          ),
          ...row("Practice slot", previewSlotText),
          ...row(
            "Cadence",
            req.days?.length
              ? undefined
              : req.cadencePerWeek
                ? `${req.cadencePerWeek}×/week`
                : undefined,
          ),
          ...row("Days", fmtDays(req.days)),
          ...row(
            "Duration",
            req.durationMin ? `${req.durationMin} min` : undefined,
          ),
          ...row(
            "Coaching",
            req.coaching
              ? `${fmtDays(req.coaching.days)} ${fmtWindow(req.coaching.start, req.coaching.end)}`
              : undefined,
          ),
        ]),
        `Set up exam prep for "${label}"?`,
      );
    }
    const { useDefaults, confirm, ...createReq } = req;
    const plan = await ctx.exams.create(ctx.userId, createReq);
    const unfilledOptional: string[] = [];
    if (!useDefaults) {
      if (req.durationMin == null) unfilledOptional.push("durationMin");
      if (req.cadencePerWeek == null && !req.days?.length)
        unfilledOptional.push("cadencePerWeek", "days");
    }
    const slots = plan.slot ? [plan.slot] : (plan.config?.slots ?? []);
    const slotText = slots.length
      ? slots
          .map(
            (s) =>
              `${s.label ? `${s.label} ` : ""}${fmtWindow(s.start, s.end)}`,
          )
          .join(" · ") + (slots.length > 1 ? " · rotating" : "")
      : undefined;
    const coaching = plan.config?.coaching;
    return {
      result: {
        ok: true,
        planId: plan.id,
        pursuitId: plan.pursuitId,
        ...(unfilledOptional.length > 0 ? { unfilledOptional } : {}),
      },
      summary: `${plan.label} prep is set — practice ${slots.length > 1 ? "rotates across the sitting windows" : `pinned to ${slots[0]?.start ?? "the sitting time"}`}, editable from the You tab (Cultivate section)`,
      card: anchorCard(
        "exam",
        "created",
        plan.label,
        [
          ...row("Exam date", plan.examDate),
          ...row("Practice slot", slotText),
          ...row(
            "Cadence",
            plan.config && !plan.config.days?.length
              ? `${plan.config.cadencePerWeek}×/week`
              : undefined,
          ),
          ...row("Days", fmtDays(plan.config?.days)),
          ...row(
            "Duration",
            plan.config ? `${plan.config.durationMin} min` : undefined,
          ),
          ...row(
            "Coaching",
            coaching
              ? `${fmtDays(coaching.days)} ${fmtWindow(coaching.start, coaching.end)}`
              : undefined,
          ),
          ...row(
            "Status",
            plan.status === "confirmed" ? "confirmed" : "pencilled",
          ),
        ],
        plan.id,
      ),
    };
  },
};
