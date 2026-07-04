import { z } from "zod";
import { anchorCard, row } from "./cards";
import { DATE, type LlmTool } from "./types";

const Input = z.object({
  title: z.string().min(1).max(200),
  deadline: z.string().regex(DATE).optional(),
  remindAt: z.iso.datetime().optional(),
  priority: z.number().int().min(0).max(3).optional(),
  notBefore: z.iso.datetime().optional(),
  appeal: z.enum(["dread", "neutral", "love"]).optional(),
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
      },
      required: ["title"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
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
      card: anchorCard(
        "todo",
        "created",
        todo.title,
        [
          ...row("Due", todo.deadline),
          ...row(
            "Priority",
            todo.priority != null ? `P${todo.priority}` : undefined,
          ),
          ...row("Remind at", todo.remindAt?.slice(0, 16).replace("T", " ")),
          ...row("Not before", todo.notBefore?.slice(0, 16).replace("T", " ")),
          ...row(
            "Estimated",
            todo.estimatedMin != null ? `${todo.estimatedMin} min` : undefined,
          ),
          ...row("Notes", todo.notes),
        ],
        todo.id,
      ),
    };
  },
};
