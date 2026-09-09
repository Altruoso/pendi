import { CreateProjectRequest } from "@pendi/types";

import { z } from "zod";
import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation, needsFields } from "./life-profile";
import { pairingLabel, resolvePairing } from "./project-block";
import { DATE, type LlmTool } from "./types";
import { localDay } from "../clock.js";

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
      "Create a project: a goal broken into ordered steps with rough effort, optionally a deadline, that Pendi schedules into real days (distinct from a pursuit or a todo). Use when the user describes multi-step work: a thesis, an app, a renovation, an exam portfolio. PAIRING: when the user says the work BELONGS to a commitment they already have ('this is part of my job', 'it's for my Tuesday class'), pass `commitment` with that commitment's id from the context's profile.commitments. Only on their word: never infer a pairing from a title, and ask which one when several could fit. DECOMPOSITION RULES (evidence-backed, docs/PROJECTS.md): steps are concrete deliverables sized ~15 minutes to ~4 hours of focused effort each (bigger belongs split); estimateMin is the LIKELY effort; when unsure add an honest optimisticMin/pessimisticMin with the pessimistic leg wider (overruns skew up); dependsOnIndex ONLY for real blockers (earlier array positions), not for mere niceness of order; NEVER invent a targetDate the user didn't give. Ask when the goal is too vague to decompose honestly (one clarifying question beats ten invented steps). Everything lands as editable form fields; the user's edit wins.",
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
        linkedGoalLabel: {
          type: "string",
          description:
            "The recurring goal this project is a kind of, by EXACT label from the context's profile.goals (a drawing project -> 'Digital art'). Its sessions then prefer to sit inside the time they already keep for that, instead of taking a separate slot for the same activity. ONLY on the user's word or an obvious exact-label match they confirm: never infer it from a title, because guessing this silently relocates their work. Omit when unsure.",
        },
        commitment: {
          type: "object",
          description:
            "The commitment this project is part of (their job, school, a class). Omit for a personal project.",
          properties: {
            id: {
              type: "string",
              description:
                "Id of one of the user's own commitments, from the context's profile.commitments.",
            },
            timing: {
              type: "string",
              enum: ["during", "around"],
              description:
                "Only when the user said WHERE the work happens: 'during' = inside the commitment's own hours (the report written at work), 'around' = its calendar and context but sessions in free time (the lab report for a lecture). Omit and the engine picks the honest default for that commitment's type; the user can change it in the form.",
            },
          },
          required: ["id"],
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
    // A pairing must name a commitment the user actually has. Resolving it here
    // means an id that matches nothing becomes a warm question instead of the
    // door's 400, and the card can name the commitment the way the user does.
    const pairing = req.commitment
      ? await resolvePairing(ctx, req.commitment)
      : undefined;
    if (req.commitment && !pairing) {
      return needsFields("project", req.title, ["commitment"], []);
    }
    if (!req.confirm) {
      const fields = [
        ...row(
          "Steps",
          req.steps.length ? String(req.steps.length) : undefined,
        ),
        ...row("Part of", pairingLabel(pairing)),
        // Named on the card because confirming is the ONLY gate on it, and
        // this is the field that decides WHERE in the day the work happens.
        // A value the user never sees is a value they cannot refuse.
        ...row("A kind of", req.linkedGoalLabel),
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
      mutatedDate: localDay(ctx),
      card: anchorCard(
        "project",
        "created",
        detail.project.title,
        [
          ...row(
            "Steps",
            detail.steps.length ? String(detail.steps.length) : undefined,
          ),
          ...row(
            "Part of",
            detail.project.commitment ? pairingLabel(pairing) : undefined,
          ),
          ...row("A kind of", detail.project.linkedGoalLabel),
          ...row("Target date", detail.project.targetDate),
          ...row("Lands around", finish),
        ],
        detail.project.id,
      ),
    };
  },
};
