import { z } from "zod";
import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import { DATE, type LlmTool } from "./types";

/**
 * Mirrors the todos widget's editor 1:1: complete/reopen, retitle, deadline,
 * reminder, priority, the do-not-surface-before gate, notes, estimate. Ids
 * come from the context's openTodos or a same-conversation create_todo.
 */
const Input = z.object({
  todoId: z.string().min(1),
  patch: z
    .object({
      title: z.string().min(1).max(200),
      status: z.enum(["open", "done"]),
      deadline: z.string().regex(DATE).nullable(),
      remindAt: z.iso.datetime().nullable(),
      priority: z.number().int().min(0).max(3).nullable(),
      notBefore: z.iso.datetime().nullable(),
      notes: z.string().max(2000).nullable(),
      estimatedMin: z.number().int().min(5).max(480).nullable(),
    })
    .partial(),
  confirm: z.boolean().optional(),
});

export const updateTodoTool: LlmTool = {
  declaration: {
    name: "update_todo",
    description:
      "Update an existing to-do (ids from the context's openTodos): status 'done' completes it ('open' reopens a mistaken check), retitle, deadline (null clears), remindAt (null clears the reminder too), priority P0-P3 (0 = most important, null clears), notBefore (hidden until then), notes, estimatedMin. Use when the user says they finished something ('paid the bill') or re-weights it ('actually the visa form is the urgent one').",
    input_schema: {
      type: "object",
      properties: {
        todoId: { type: "string" },
        patch: {
          type: "object",
          properties: {
            title: { type: "string" },
            status: { type: "string", enum: ["open", "done"] },
            deadline: { type: ["string", "null"], description: "YYYY-MM-DD" },
            remindAt: {
              type: ["string", "null"],
              description: "ISO datetime; null clears it and its reminder.",
            },
            priority: { type: ["integer", "null"], minimum: 0, maximum: 3 },
            notBefore: {
              type: ["string", "null"],
              description: "ISO datetime: not surfaced before this.",
            },
            notes: { type: ["string", "null"] },
            estimatedMin: {
              type: ["integer", "null"],
              minimum: 5,
              maximum: 480,
            },
          },
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["todoId", "patch"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const existing = (await ctx.todos.listByUser(ctx.userId)).find(
      (t) => t.id === req.todoId,
    );
    if (!existing) {
      return {
        result: { ok: false, reason: "not-found" },
        summary: "No such to-do",
      };
    }
    // The projected to-do after the patch — the preview and the committed card
    // read the same rows, so "what I'll do" and "what I did" never drift.
    const next = { ...existing, ...req.patch };
    const title = req.patch.title ?? existing.title;
    const fields = [
      ...row("Due", next.deadline),
      ...row(
        "Priority",
        next.priority != null ? `P${next.priority}` : undefined,
      ),
      ...row("Remind at", next.remindAt?.slice(0, 16).replace("T", " ")),
      ...row("Not before", next.notBefore?.slice(0, 16).replace("T", " ")),
      ...row(
        "Estimated",
        next.estimatedMin != null ? `${next.estimatedMin} min` : undefined,
      ),
      ...row("Notes", next.notes),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("todo", "update", title, fields),
        req.patch.status === "done"
          ? `Check off "${title}"?`
          : `Update to-do "${title}"?`,
      );
    }
    const updated = await ctx.todos.patch(
      ctx.userId,
      req.todoId,
      // SurrealDB MERGE stores null and the read strips it — null clears.
      req.patch as never,
    );
    if (!updated) {
      return {
        result: { ok: false, reason: "not-found" },
        summary: "No such to-do",
      };
    }
    return {
      result: { ok: true, id: updated.id, status: updated.status },
      summary:
        req.patch.status === "done"
          ? `Checked off "${updated.title}"`
          : `Updated to-do "${updated.title}" (${Object.keys(req.patch).join(", ")})`,
      card: anchorCard("todo", "updated", updated.title, fields, updated.id),
    };
  },
};
