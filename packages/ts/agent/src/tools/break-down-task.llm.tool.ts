import { z } from "zod";
import type { TodoSubtask } from "@pendi/types";
import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import type { LlmTool } from "./types";

/**
 * Mirrors the to-do editor's "Break it down" section 1:1
 * (docs/ATTENTION_STYLE.md): a subtask checklist, a tiny first step, and an
 * if-then plan. The AI proposes; everything lands as editable fields the user
 * can rewrite or delete. Evidence rules baked into the prompt: the if-then
 * cue must be concrete and perceptible, one plan per task, and the scaffold
 * is for genuinely hard-to-start tasks, not everything.
 */
const Input = z.object({
  todoId: z.string().min(1),
  subtasks: z.array(z.string().min(1).max(200)).max(20).optional(),
  firstStep: z.string().max(200).optional(),
  ifThen: z.string().max(240).optional(),
  confirm: z.boolean().optional(),
});

export const breakDownTaskTool: LlmTool = {
  declaration: {
    name: "break_down_task",
    description:
      "Break a to-do into small doable steps and/or give it an activation scaffold: a tiny first step ('open the doc, write one sentence') and an if-then plan. The if-then MUST tie to a concrete, perceptible cue — a time, a place, or a preceding event ('When I finish lunch, I will open the file') — never a state of mind ('when I feel ready'). One plan per task. Use when the user says a task feels overwhelming or they can't start it; do NOT scaffold easy or enjoyable tasks. Steps should be small and concrete (a few minutes to ~an hour each). All of it prefills the same editable fields the to-do editor has; the user's edit wins. Get the todoId from the context block's to-do list; if the task isn't a to-do yet, create it first with create_todo.",
    input_schema: {
      type: "object",
      properties: {
        todoId: { type: "string", description: "Id of the to-do to scaffold." },
        subtasks: {
          type: "array",
          items: { type: "string" },
          description:
            "Small, concrete steps in doing order (max 20). Replaces the current checklist; completed steps with unchanged titles stay checked.",
        },
        firstStep: {
          type: "string",
          description: "The first two minutes, as one small physical action.",
        },
        ifThen: {
          type: "string",
          description:
            "'When <concrete cue>, I will <tiny action>.' The cue must be noticeable in the moment.",
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["todoId"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const existing = (await ctx.todos.listByUser(ctx.userId)).find(
      (t) => t.id === req.todoId,
    );
    if (!existing) {
      return {
        result: { ok: false, error: "No such to-do" },
        summary: "Couldn't find that to-do",
      };
    }
    // Built once, shown in both the preview and the committed card.
    const fields = [
      ...row(
        "Steps",
        req.subtasks?.length ? String(req.subtasks.length) : undefined,
      ),
      ...row("First step", req.firstStep),
      ...row("If-then", req.ifThen),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("todo", "update", existing.title, fields),
        `Break down "${existing.title}"?`,
      );
    }
    const patch: {
      subtasks?: TodoSubtask[];
      firstStep?: string;
      ifThen?: string;
    } = {};
    if (req.subtasks) {
      // Replace the list, preserving done-state where a title carries over.
      const prior = new Map(
        (existing.subtasks ?? []).map((s) => [s.title.toLowerCase(), s]),
      );
      patch.subtasks = req.subtasks.map((title) => {
        const kept = prior.get(title.toLowerCase());
        return {
          id: kept?.id ?? crypto.randomUUID(),
          title,
          done: kept?.done ?? false,
        };
      });
    }
    if (req.firstStep !== undefined) patch.firstStep = req.firstStep;
    if (req.ifThen !== undefined) patch.ifThen = req.ifThen;
    await ctx.todos.patch(ctx.userId, existing.id, patch);
    const bits = [
      patch.subtasks ? `${patch.subtasks.length} steps` : null,
      patch.firstStep ? "a first step" : null,
      patch.ifThen ? "an if-then plan" : null,
    ].filter(Boolean);
    return {
      result: { ok: true, id: existing.id },
      summary: `Broke down "${existing.title}" (${bits.join(", ")})`,
      card: anchorCard("todo", "updated", existing.title, fields, existing.id),
    };
  },
};
