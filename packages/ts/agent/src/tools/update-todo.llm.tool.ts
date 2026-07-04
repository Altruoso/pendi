import { z } from "zod";
import { anchorCard, row } from "./cards";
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
});

export const updateTodoTool: LlmTool = {
  declaration: {
    name: "update_todo",
    description:
      "Update an existing to-do (ids from the context's openTodos): status 'done' completes it ('open' reopens a mistaken check), retitle, deadline (null clears), remindAt, priority P0-P3 (0 = most important, null clears), notBefore (hidden until then), notes, estimatedMin. Use when the user says they finished something ('paid the bill') or re-weights it ('actually the visa form is the urgent one').",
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
            remindAt: { type: ["string", "null"], description: "ISO datetime" },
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
      },
      required: ["todoId", "patch"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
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
      card: anchorCard(
        "todo",
        "updated",
        updated.title,
        [
          ...row("Due", updated.deadline),
          ...row(
            "Priority",
            updated.priority != null ? `P${updated.priority}` : undefined,
          ),
          ...row("Remind at", updated.remindAt?.slice(0, 16).replace("T", " ")),
          ...row(
            "Not before",
            updated.notBefore?.slice(0, 16).replace("T", " "),
          ),
          ...row(
            "Estimated",
            updated.estimatedMin != null
              ? `${updated.estimatedMin} min`
              : undefined,
          ),
          ...row("Notes", updated.notes),
        ],
        updated.id,
      ),
    };
  },
};
