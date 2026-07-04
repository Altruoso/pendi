import { CreateProjectRequest } from "@pendi/types";
import { todayInTz } from "@pendi/engine";
import { z } from "zod";
import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import { DATE, type LlmTool } from "./types";

/**
 * Mirrors the project editor + the step decomposition form 1:1
 * (docs/PROJECTS.md). The AI's decomposition PREFILLS the same editable
 * steps the user could type by hand; the schedule math is the engine's
 * alone. Inline steps reference each other by position (dependsOnIndex),
 * mapped to real ids at the door.
 */
const Input = CreateProjectRequest.and(
  z.object({ confirm: z.boolean().optional() }),
);

export const createProjectTool: LlmTool = {
  declaration: {
    name: "create_project",
    description:
      "Create a project: a goal broken into ordered steps with rough effort, optionally a deadline, that Pendi schedules into real days (distinct from a pursuit or a todo). Use when the user describes multi-step work: a thesis, an app, a renovation, an exam portfolio. DECOMPOSITION RULES (evidence-backed, docs/PROJECTS.md): steps are concrete deliverables sized ~15 minutes to ~4 hours of focused effort each (bigger belongs split); estimateMin is the LIKELY effort; when unsure add an honest optimisticMin/pessimisticMin with the pessimistic leg wider (overruns skew up); dependsOnIndex ONLY for real blockers (earlier array positions), not for mere niceness of order; NEVER invent a targetDate the user didn't give. Ask when the goal is too vague to decompose honestly (one clarifying question beats ten invented steps). Everything lands as editable form fields; the user's edit wins.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string", description: "1-120 chars." },
        description: {
          type: "string",
          description: "What done looks like, why it matters (optional).",
        },
        targetDate: {
          type: "string",
          description: "YYYY-MM-DD deadline; omit for paced, not deadlined.",
        },
        nature: {
          type: "array",
          items: {
            type: "string",
            enum: ["personal", "social", "obligation", "leisure"],
          },
          description:
            "Whose time sessions draw from; default obligation (deadline work, honestly counted against the obligated ceiling).",
        },
        dailyBudgetMin: {
          type: "number",
          minimum: 15,
          maximum: 480,
          description:
            "The user's minutes per day for this project, if stated.",
        },
        workingDays: {
          type: "array",
          items: {
            type: "string",
            enum: ["MO", "TU", "WE", "TH", "FR", "SA", "SU"],
          },
          description: "Only if the user restricts which days; omit = any day.",
        },
        steps: {
          type: "array",
          maxItems: 50,
          description:
            "The decomposition, in doing order. Each step's dependsOnIndex points at EARLIER positions in this array.",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              note: { type: "string" },
              estimateMin: { type: "number", minimum: 5, maximum: 4800 },
              optimisticMin: { type: "number", minimum: 5, maximum: 4800 },
              pessimisticMin: { type: "number", minimum: 5, maximum: 9600 },
              targetDate: { type: "string", description: "YYYY-MM-DD" },
              requiredSkill: {
                type: "string",
                description:
                  "Group projects: skill tag this step wants ('design', 'code'…).",
              },
              appeal: {
                type: "string",
                enum: ["dread", "love"],
                description:
                  "Only when the user said how a step sits with them; dread widens its honest risk leg, love marks it absorbing.",
              },
              dependsOnIndex: {
                type: "array",
                items: { type: "number" },
                description: "Indices of earlier steps this one waits on.",
              },
            },
            required: ["title"],
          },
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["title"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    if (req.targetDate && !DATE.test(req.targetDate)) {
      throw new Error("targetDate must be YYYY-MM-DD");
    }
    if (!req.confirm) {
      const fields = [
        ...row(
          "Steps",
          req.steps.length ? String(req.steps.length) : undefined,
        ),
        ...row("Target date", req.targetDate),
      ];
      return needsConfirmation(
        previewCard("project", "create", req.title, fields),
        `Start project "${req.title}"${
          req.steps.length
            ? ` with ${req.steps.length} step${req.steps.length === 1 ? "" : "s"}`
            : ""
        }?`,
      );
    }
    const detail = await ctx.projects.create(ctx.userId, req);
    const finish = detail.schedule.projectedFinish;
    return {
      result: {
        ok: true,
        id: detail.project.id,
        stepIds: detail.steps.map((s) => ({ id: s.id, title: s.title })),
        projectedFinish: finish ?? null,
        health: detail.schedule.health,
      },
      summary: `Started project "${req.title}"${
        req.steps.length
          ? ` with ${req.steps.length} step${req.steps.length === 1 ? "" : "s"}`
          : ""
      }${finish ? `, landing around ${finish}` : ""}`,
      // The day mirrors the timeline: a new project can claim today.
      mutatedDate: todayInTz(),
      card: anchorCard(
        "project",
        "created",
        detail.project.title,
        [
          ...row(
            "Steps",
            detail.steps.length ? String(detail.steps.length) : undefined,
          ),
          ...row("Target date", detail.project.targetDate),
          ...row("Lands around", finish),
        ],
        detail.project.id,
      ),
    };
  },
};
