import { z } from "zod";
import { todayInTz } from "@pendi/engine";
import type { ExamSlot } from "@pendi/types";
import type { LlmTool } from "./types";
import { needsConfirmation, sameLabel } from "./life-profile";
import {
  anchorCard,
  fmtDays,
  fmtList,
  fmtWindow,
  previewCard,
  row,
} from "./cards";

/**
 * Mirrors the exam plan dialog's edit + confirm-slot actions 1:1 (Life page →
 * You → Cultivate → Exams & big deadlines). plan_exam_prep creates; this revises —
 * the two most common asks are a moved date and a finally-announced slot.
 */
const Slot = z.object({
  label: z.string().max(40).optional(),
  start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
});
const Input = z
  .object({
    examPlanId: z.string().min(1).optional(),
    label: z.string().min(1).optional(),
    patch: z
      .object({
        label: z.string().min(1).max(80),
        examDate: z.iso.date(),
        windows: z.array(Slot).min(1),
        durationMin: z.number().int().min(15).max(480),
        cadencePerWeek: z.number().int().min(1).max(7),
        days: z
          .array(z.enum(["MO", "TU", "WE", "TH", "FR", "SA", "SU"]))
          .nullable(),
      })
      .partial()
      .optional(),
    confirm: z
      .object({ examDate: z.iso.date(), slotLabel: z.string().min(1) })
      .optional(),
    apply: z.boolean().optional(),
  })
  .refine((r) => r.examPlanId || r.label, {
    message: "Pass examPlanId or the plan's label.",
  })
  .refine((r) => r.patch || r.confirm, {
    message: "Pass a patch, a confirm, or both.",
  });

/** "Morning shift 09:00–12:00" — a sitting window with its label. */
const slotText = (s: ExamSlot) =>
  [s.label, fmtWindow(s.start, s.end)].filter(Boolean).join(" ");

export const updateExamPlanTool: LlmTool = {
  declaration: {
    name: "update_exam_plan",
    description:
      "Revise an existing exam/deadline prep plan (find it by its label, or examPlanId if known): a moved examDate, new sitting windows, a different study cadencePerWeek or explicit days (null returns to a spread), session durationMin, or a rename. Patch only the fields the user named; the rest keep their values. `confirm` locks the FINAL slot once it's announced ({examDate, slotLabel matching one of the plan's windows}) — practice stops rotating and trains for the real sitting. Use for 'the CAT moved to Dec 1', 'my slot is the morning shift'. Creating is plan_exam_prep's job.",
    input_schema: {
      type: "object",
      properties: {
        examPlanId: { type: "string" },
        label: {
          type: "string",
          description: "The plan's name, when the id isn't known.",
        },
        patch: {
          type: "object",
          properties: {
            label: { type: "string" },
            examDate: { type: "string", description: "YYYY-MM-DD" },
            windows: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  label: { type: "string" },
                  start: { type: "string", description: "HH:MM" },
                  end: { type: "string", description: "HH:MM" },
                },
                required: ["start", "end"],
              },
            },
            durationMin: { type: "integer", minimum: 15, maximum: 480 },
            cadencePerWeek: { type: "integer", minimum: 1, maximum: 7 },
            days: {
              type: ["array", "null"],
              items: {
                type: "string",
                enum: ["MO", "TU", "WE", "TH", "FR", "SA", "SU"],
              },
            },
          },
        },
        confirm: {
          type: "object",
          properties: {
            examDate: { type: "string", description: "YYYY-MM-DD" },
            slotLabel: {
              type: "string",
              description: "Must match one of the plan's window labels.",
            },
          },
          required: ["examDate", "slotLabel"],
        },
        apply: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: [],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    // Resolve the target first (by id or label) so the preview can name it and
    // a bad reference fails cleanly instead of throwing inside the update.
    const plans = await ctx.exams.list(ctx.userId);
    const current = req.examPlanId
      ? plans.find((p) => p.id === req.examPlanId)
      : plans.find((p) => sameLabel(p.label, req.label!));
    if (!current) {
      return {
        result: { ok: false, reason: "not-found" },
        summary: req.examPlanId
          ? `No exam plan with id ${req.examPlanId}`
          : `No exam plan named "${req.label}"`,
      };
    }
    const id = current.id;
    // `apply` gates the write (distinct from `confirm`, which locks the sitting
    // slot). Unset → PREVIEW the pending patch/confirm; true → COMMIT.
    if (!req.apply) {
      const previewFields = [
        ...row("Exam date", req.patch?.examDate ?? req.confirm?.examDate),
        ...row(
          "Sitting windows",
          req.patch?.windows
            ? fmtList(
                req.patch.windows.map((s) =>
                  [s.label, fmtWindow(s.start, s.end)]
                    .filter(Boolean)
                    .join(" "),
                ),
              )
            : undefined,
        ),
        ...row("Confirm slot", req.confirm?.slotLabel),
        ...row(
          "Cadence",
          req.patch?.days !== undefined
            ? req.patch.days
              ? fmtDays(req.patch.days)
              : "spread"
            : req.patch?.cadencePerWeek
              ? `${req.patch.cadencePerWeek}×/week`
              : undefined,
        ),
        ...row(
          "Duration",
          req.patch?.durationMin ? `${req.patch.durationMin} min` : undefined,
        ),
        ...row("Rename to", req.patch?.label),
      ];
      return needsConfirmation(
        previewCard("exam", "update", current.label, previewFields),
        req.confirm
          ? `Confirm the ${req.confirm.slotLabel} slot on ${req.confirm.examDate} for "${current.label}"?`
          : `Update the "${current.label}" exam plan?`,
      );
    }
    let plan = req.patch
      ? await ctx.exams.update(ctx.userId, id, req.patch as never)
      : undefined;
    if (req.confirm) {
      plan = await ctx.exams.confirm(ctx.userId, id, req.confirm);
    }
    return {
      result: {
        ok: true,
        id,
        ...(plan ? { label: plan.label, examDate: plan.examDate ?? null } : {}),
      },
      summary: req.confirm
        ? `Confirmed the slot — practice now trains for ${req.confirm.slotLabel} on ${req.confirm.examDate}`
        : `Updated the exam plan (${Object.keys(req.patch ?? {}).join(", ")})`,
      ...(plan
        ? {
            card: anchorCard(
              "exam",
              "updated",
              plan.label,
              [
                ...row("Exam date", plan.examDate),
                ...row(
                  "Practice slot",
                  plan.slot
                    ? slotText(plan.slot)
                    : fmtList(plan.config?.slots.map(slotText)),
                ),
                ...row(
                  "Cadence",
                  plan.config?.days?.length
                    ? fmtDays(plan.config.days)
                    : plan.config
                      ? `${plan.config.cadencePerWeek}×/week`
                      : undefined,
                ),
                ...row(
                  "Duration",
                  plan.config ? `${plan.config.durationMin} min` : undefined,
                ),
                ...row("Status", plan.status),
              ],
              plan.id,
            ),
          }
        : {}),
      mutatedDate: todayInTz(),
    };
  },
};
