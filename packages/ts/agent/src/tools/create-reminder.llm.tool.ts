import { z } from "zod";
import { anchorCard, row } from "./cards";
import type { LlmTool } from "./types";

const Input = z.object({
  message: z.string().min(1).max(300),
  dueAt: z.iso.datetime(),
  email: z.boolean().default(false),
  priority: z.number().int().min(0).max(3).optional(),
  notBefore: z.iso.datetime().optional(),
});

export const createReminderTool: LlmTool = {
  declaration: {
    name: "create_reminder",
    description:
      'Schedule a one-off nudge at a specific datetime ("remind me Friday 6pm to confirm the venue"). For tasks with substance prefer create_todo. priority P0-P3 (0 = most important) only when the user\'s words carry weight ("this one really matters"); notBefore hides it until that instant (a registration that opens later). On success, result.unfilledOptional lists the optional fields left blank — offer them in your confirmation instead of asking up front.',
    input_schema: {
      type: "object",
      properties: {
        message: { type: "string" },
        dueAt: { type: "string", description: "ISO datetime" },
        email: { type: "boolean" },
        priority: {
          type: "integer",
          minimum: 0,
          maximum: 3,
          description: "P0-P3, 0 = most important. Only when the user says so.",
        },
        notBefore: {
          type: "string",
          description: "ISO datetime: not surfaced before this instant.",
        },
      },
      required: ["message", "dueAt"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const r = await ctx.reminders.createFor(ctx.userId, {
      message: req.message,
      dueAt: req.dueAt,
      email: req.email,
      priority: req.priority,
      notBefore: req.notBefore,
      status: "pending",
      createdAt: new Date().toISOString(),
    });
    const unfilledOptional = (["priority", "notBefore"] as const).filter(
      (k) => req[k] === undefined,
    );
    return {
      result: {
        ok: true,
        id: r.id,
        ...(unfilledOptional.length ? { unfilledOptional } : {}),
      },
      summary: `Reminder set for ${req.dueAt.slice(0, 16).replace("T", " ")}`,
      card: anchorCard(
        "reminder",
        "created",
        r.message,
        [
          ...row("Due at", r.dueAt.slice(0, 16).replace("T", " ")),
          ...row("Priority", r.priority != null ? `P${r.priority}` : undefined),
          ...row("Not before", r.notBefore?.slice(0, 16).replace("T", " ")),
          ...row("Email", r.email ? "Yes" : undefined),
        ],
        r.id,
      ),
    };
  },
};
