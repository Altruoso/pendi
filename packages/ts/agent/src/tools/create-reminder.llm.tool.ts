import { z } from "zod";
import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import type { LlmTool } from "./types";

const Input = z.object({
  message: z.string().min(1).max(300),
  dueAt: z.iso.datetime(),
  email: z.boolean().default(false),
  priority: z.number().int().min(0).max(3).optional(),
  notBefore: z.iso.datetime().optional(),
  confirm: z.boolean().optional(),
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
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["message", "dueAt"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    // Built once, shown in both the preview and the committed card.
    const fields = [
      ...row("Due at", req.dueAt.slice(0, 16).replace("T", " ")),
      ...row("Priority", req.priority != null ? `P${req.priority}` : undefined),
      ...row("Not before", req.notBefore?.slice(0, 16).replace("T", " ")),
      ...row("Email", req.email ? "Yes" : undefined),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("reminder", "create", req.message, fields),
        `Set a reminder for ${req.dueAt.slice(0, 16).replace("T", " ")}?`,
      );
    }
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
      card: anchorCard("reminder", "created", r.message, fields, r.id),
    };
  },
};
