import { z } from "zod";
import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import { DATE, type LlmTool } from "./types";

const Input = z.object({
  title: z.string().min(1).max(200),
  deadline: z.string().regex(DATE).optional(),
  remindAt: z.iso.datetime().optional(),
  priority: z.number().int().min(0).max(3).optional(),
  notBefore: z.iso.datetime().optional(),
  appeal: z.enum(["dread", "neutral", "love"]).optional(),
  confirm: z.boolean().optional(),
});

export const createTodoTool: LlmTool = {
  declaration: {
    name: "create_todo",
    description:
      "Add a to-do (optionally with a deadline, a reminder datetime, and a priority). Call when the user mentions something they must not forget that is a task, not a scheduled block. priority P0-P3 (0 = most important) only when their words carry weight ('this really matters'); notBefore hides it until that instant (e.g. a registration that opens later). On success, result.unfilledOptional lists the optional fields left blank — offer them in your confirmation instead of asking up front.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string" },
        deadline: { type: "string", description: "YYYY-MM-DD" },
        remindAt: { type: "string", description: "ISO datetime" },
        priority: {
          type: "integer",
          minimum: 0,
          maximum: 3,
          description: "P0-P3, 0 = most important. Only when the user says so.",
        },
        notBefore: {
          type: "string",
          description: "ISO datetime: not surfaced or nudged before this.",
        },
        appeal: {
          type: "string",
          enum: ["dread", "love"],
          description:
            "Only when the user said how the task sits with them. Never guessed.",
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
    // Built once, shown in both the preview and the committed card.
    const fields = [
      ...row("Due", req.deadline),
      ...row("Priority", req.priority != null ? `P${req.priority}` : undefined),
      ...row("Remind at", req.remindAt?.slice(0, 16).replace("T", " ")),
      ...row("Not before", req.notBefore?.slice(0, 16).replace("T", " ")),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("todo", "create", req.title, fields),
        `Add to-do "${req.title}"${req.remindAt ? " with a reminder" : ""}?`,
      );
    }
    const todo = await ctx.todos.createFor(ctx.userId, {
      title: req.title,
      deadline: req.deadline,
      remindAt: req.remindAt,
      priority: req.priority,
      notBefore: req.notBefore,
      appeal: req.appeal === "neutral" ? undefined : req.appeal,
      status: "open",
      createdAt: new Date().toISOString(),
    });
    if (req.remindAt) {
      await ctx.reminders.createFor(ctx.userId, {
        message: req.title,
        dueAt: req.remindAt,
        email: false,
        status: "pending",
        entityRef: { kind: "todo", id: todo.id },
        createdAt: new Date().toISOString(),
      });
    }
    const unfilledOptional = (
      ["deadline", "remindAt", "priority", "notBefore", "appeal"] as const
    ).filter((k) => req[k] === undefined);
    return {
      result: {
        ok: true,
        id: todo.id,
        ...(unfilledOptional.length ? { unfilledOptional } : {}),
      },
      summary: `Added to-do "${req.title}"`,
      card: anchorCard("todo", "created", todo.title, fields, todo.id),
    };
  },
};
