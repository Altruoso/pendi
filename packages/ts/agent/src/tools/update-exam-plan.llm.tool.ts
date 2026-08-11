import { UpdateExamPlanRequest } from "@pendi/types";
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
 * Mirrors the exam plan dialog's edit + confirm-slot actions (Life page →
 * You → Cultivate → Exams & big deadlines). plan_exam_prep creates; this revises —
 * the two most common asks are a moved date and a finally-announced slot.
 * `coaching` is the dialog's one field this tool does not carry: fixed class
 * hours are a thing people read off a timetable, and the form is the better
 * place to type them.
 *
 * **The patch is `UpdateExamPlanRequest`'s own fields, picked — never restated**,
 * and the restated version is why: it declared its own `Slot` with an OPTIONAL
 * label and its own `days` with no minimum, then handed the result over as
 * `req.patch as never`. Both holes wrote a plan that `ExamPlan.parse` cannot
 * read — a window with no label, or an empty `days` array — and an unreadable
 * plan is silently dropped by `listByUser`. The user's exam disappeared from
 * the Life page while the row sat in the table. `tsc` was happy, because the
 * cast was there to make it happy.
 */
const Patch = UpdateExamPlanRequest.pick({
  label: true,
  examDate: true,
  windows: true,
  durationMin: true,
  cadencePerWeek: true,
  days: true,
});

const Input = z
  .object({
    examPlanId: z.string().min(1).optional(),
    label: z.string().min(1).optional(),
    patch: Patch.optional(),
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
      "Revise an existing exam/deadline prep plan (find it by its label, or examPlanId if known): a moved examDate (null when the date turns out not to be known after all — the plan goes back to tentative and practice rotates again), new sitting windows (each needs a short label like 'Morning'), a different study cadencePerWeek or explicit days (null returns to a spread), session durationMin, or a rename. Patch only the fields the user named; the rest keep their values. `confirm` locks the FINAL slot once it's announced ({examDate, slotLabel matching one of the plan's windows}) — practice stops rotating and trains for the real sitting. Use for 'the CAT moved to Dec 1', 'my slot is the morning shift'. Creating is plan_exam_prep's job.",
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
            examDate: {
              type: ["string", "null"],
              description:
                "YYYY-MM-DD; null removes the date and returns the plan to tentative.",
            },
            windows: {
              type: "array",
              minItems: 1,
              items: {
                type: "object",
                properties: {
                  label: {
                    type: "string",
                    description: "Short name for the sitting, e.g. 'Morning'.",
                  },
                  start: { type: "string", description: "HH:MM" },
                  end: { type: "string", description: "HH:MM" },
                },
                required: ["label", "start", "end"],
              },
            },
            durationMin: { type: "integer", minimum: 15, maximum: 480 },
            cadencePerWeek: { type: "integer", minimum: 1, maximum: 7 },
            days: {
              type: ["array", "null"],
              minItems: 1,
              maxItems: 7,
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
    /**
     * Removing the date is the one patch that changes more than the field it
     * names, so it is the one the preview has to spell out.
     *
     * `?? req.confirm?.examDate` swallowed the null and `row()` drops an empty
     * value, so a clear-only patch previewed as a card with ZERO fields under
     * "Update the … exam plan?" — and then un-confirmed the plan, dropped the
     * locked slot, restarted the rotation, cleared the pursuit's finish line
     * and re-issued the slot nudge. The sentence describing that lives in this
     * tool's DESCRIPTION, which is an instruction to the model rather than a
     * surface the person sees, so whether it reached them was the model's
     * choice. "Pendi proposes; the person decides" needs the person to be told
     * what they are deciding, and chat is currently the only door to this.
     */
    const clearingDate = req.patch?.examDate === null;
    const wasConfirmed = current.status === "confirmed";
    // `apply` gates the write (distinct from `confirm`, which locks the sitting
    // slot). Unset → PREVIEW the pending patch/confirm; true → COMMIT.
    if (!req.apply) {
      const previewFields = [
        ...row(
          "Exam date",
          clearingDate
            ? current.examDate
              ? `Removing ${current.examDate}`
              : "Removing it (there isn't one stored)"
            : (req.patch?.examDate ?? req.confirm?.examDate),
        ),
        ...(clearingDate && wasConfirmed
          ? row(
              "Confirmation",
              `Let go — ${current.slot ? slotText(current.slot) : "the locked slot"} stops being the sitting you're training for, and its eve-of-exam note goes with it`,
            )
          : []),
        // Said differently for the two states, because they are different
        // facts. A confirmed plan's practice was LOCKED to the slot and starts
        // rotating again; a tentative plan's was already rotating and does not
        // move at all, so telling that person their practice is "back to
        // rotating" would announce a change that isn't happening.
        ...(clearingDate
          ? row(
              wasConfirmed ? "Practice" : "Pursuit",
              wasConfirmed
                ? "Back to rotating across the sitting windows, and the pursuit loses its finish line"
                : "Loses its finish line — practice was already rotating across the sitting windows and stays there",
            )
          : []),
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
          : clearingDate
            ? `Take the date off "${current.label}"? Practice goes back to rotating across its windows${wasConfirmed ? ", and the slot you'd confirmed is let go" : ""}.`
            : `Update the "${current.label}" exam plan?`,
      );
    }
    // No cast: this IS the request type the exam dialog posts, so a `null`
    // examDate reaches the planner as the removal it says it is.
    let plan = req.patch
      ? await ctx.exams.update(ctx.userId, id, req.patch)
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
        : clearingDate
          ? // The summary is what the model relays, so it says what happened
            // rather than which key was touched.
            `Took the date off "${plan?.label ?? current.label}"${wasConfirmed ? " and let the confirmed slot go" : ""} — it's tentative again, practice rotating across its windows`
          : `Updated the exam plan (${Object.keys(req.patch ?? {}).join(", ")})`,
      ...(plan
        ? {
            card: anchorCard(
              "exam",
              "updated",
              plan.label,
              [
                // Said out loud rather than left out: a card that simply stops
                // carrying a row reads as "not mentioned", which is the exact
                // ambiguity this whole pass exists to delete.
                ...row("Exam date", plan.examDate ?? "Not set — tentative"),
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
