import { z } from "zod";

import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import type { LlmTool } from "./types";
import { localDay } from "../clock.js";

/**
 * Mirrors the step row's log popover + done checkbox 1:1 (docs/PROJECTS.md).
 * Logged minutes and completions recompute the schedule and health on the
 * spot; corrections are negative deltas.
 *
 * The 1:1 is field-for-field and was re-checked: the popover holds a SIGNED
 * minutes box (`LOG_MINUTES` in app-core's `minutes-input`, whose helper text
 * says "A negative takes minutes back off") and a note, and the row's checkbox
 * both completes and reopens. Two bounds live on the manual field and not on
 * the wire — ±1440 per entry, and zero refused — and both are that FIELD's
 * policy rather than a capability the assistant holds alone: a longer stretch
 * goes in a couple of entries, and a zero-delta note-only annotation lands in
 * a `project.log` nothing renders yet. `minutes-input.ts` states both, and
 * says where they would move to if either turns out to be a rule.
 */
const Input = z
  .object({
    projectId: z.string().min(1),
    stepId: z.string().min(1),
    deltaMin: z.number().optional(),
    note: z.string().max(200).optional(),
    done: z.boolean().optional(),
    confirm: z.boolean().optional(),
  })
  .refine((r) => r.deltaMin != null || r.done != null, {
    message: "Log minutes, mark it done, or both.",
  });

export const logProjectStepTool: LlmTool = {
  declaration: {
    name: "log_project_step",
    description:
      "Log time on a project step and/or mark it done (ids from list_projects). Use when the user says they worked on a project ('put two hours into the thesis chapter' -> deltaMin 120; 'finished the outline' -> done true). Corrections are negative deltas. Returns the recomputed schedule so you can relay the honest new finish/health.",
    input_schema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        stepId: { type: "string" },
        deltaMin: {
          type: "number",
          description: "Signed minutes worked (negative corrects).",
        },
        note: { type: "string" },
        done: {
          type: "boolean",
          description: "true completes; false reopens.",
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["projectId", "stepId"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const before = await ctx.projects.detail(ctx.userId, req.projectId);
    const stepTitle =
      before.steps.find((s) => s.id === req.stepId)?.title ?? "the step";
    if (!req.confirm) {
      const fields = [
        ...row("Step", stepTitle),
        ...row(
          "Logged",
          req.deltaMin != null ? `${req.deltaMin} min` : undefined,
        ),
        ...row("Done", req.done ? "Yes" : undefined),
      ];
      // The card is labelled with the PROJECT, and the step moves into a field.
      //
      // Not cosmetic: `previewCard` files only `label`, never an `entityId`, so
      // the label IS the anchor both "Edit in form" consumers resolve against —
      // and both resolve it among PROJECT titles. Labelling the card with the
      // step's title (or the literal "the step") matched nothing, so choosing
      // "Edit in form" dismissed the proposal and then opened a blank New
      // Project form, losing the work. `add_project_steps` names the project
      // here for exactly the same reason. Naming the container is also the
      // better card: it says where the work sits.
      return needsConfirmation(
        previewCard("project", "update", before.project.title, fields),
        req.done
          ? `Mark "${stepTitle}" done?`
          : `Log ${req.deltaMin} min on "${stepTitle}"?`,
      );
    }
    const detail = await ctx.projects.logStep(
      ctx.userId,
      req.projectId,
      req.stepId,
      { deltaMin: req.deltaMin, note: req.note, done: req.done },
      "llm",
    );
    const step = detail.steps.find((s) => s.id === req.stepId);
    return {
      result: {
        ok: true,
        step: step
          ? { id: step.id, status: step.status, loggedMin: step.loggedMin }
          : null,
        projectedFinish: detail.schedule.projectedFinish ?? null,
        health: detail.schedule.health,
      },
      summary: req.done
        ? `Marked "${step?.title ?? "the step"}" done`
        : `Logged ${req.deltaMin} min on "${step?.title ?? "the step"}"`,
      // The day mirrors the timeline: logged work reflows today's sessions.
      mutatedDate: localDay(ctx),
      card: anchorCard(
        "project",
        "updated",
        step?.title ?? stepTitle,
        [
          ...row(
            "Logged",
            req.deltaMin != null ? `${req.deltaMin} min` : undefined,
          ),
          ...row("Status", step?.status),
          ...row("Lands around", detail.schedule.projectedFinish),
        ],
        req.projectId,
      ),
    };
  },
};
