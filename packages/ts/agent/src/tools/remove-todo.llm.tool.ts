import { z } from "zod";
import { previewCard, removedCard, row } from "./cards";
import { sameLabel } from "./life-profile";
import type { LlmTool } from "./types";

const Input = z.object({
  todoId: z.string().min(1).optional(),
  title: z.string().min(1).optional(),
  confirm: z.boolean().optional(),
});

export const removeTodoTool: LlmTool = {
  declaration: {
    name: "remove_todo",
    description:
      "Delete a to-do outright — only when the user wants it gone, not done ('drop that', 'I don't need to do this anymore'). When they FINISHED it, use update_todo with status 'done' instead: that keeps the win. Resolve by todoId (from the context's openTodos) or by title (case-insensitive). If several to-dos match, the result lists them — ask the user which and call again with its todoId. Destructive. First call WITHOUT confirm to resolve and preview the target, restate it to the user, and only after their explicit yes IN THIS CONVERSATION call again with confirm:true.",
    input_schema: {
      type: "object",
      properties: {
        todoId: { type: "string" },
        title: { type: "string" },
        confirm: {
          type: "boolean",
          description:
            "true ONLY after the user's explicit yes in this conversation. Omit to preview the target without deleting.",
        },
      },
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    if (!req.todoId && !req.title) {
      return {
        result: { ok: false, reason: "missing-target" },
        summary: "Need a todoId or title to delete",
      };
    }
    const todos = await ctx.todos.listByUser(ctx.userId);
    const hits = req.todoId
      ? todos.filter((t) => t.id === req.todoId)
      : todos.filter((t) => sameLabel(t.title, req.title as string));
    if (hits.length === 0) {
      return {
        result: { ok: false, reason: "not-found" },
        summary: `No to-do matches "${req.title ?? req.todoId}"`,
      };
    }
    if (hits.length > 1) {
      return {
        result: {
          ok: false,
          status: "ambiguous",
          matches: hits.map((t) => ({
            id: t.id,
            title: t.title,
            deadline: t.deadline,
          })),
        },
        summary: `Multiple to-dos match "${req.title}"`,
      };
    }
    const found = hits[0];
    if (!req.confirm) {
      return {
        result: {
          ok: false,
          status: "needs_confirmation",
          target: {
            id: found.id,
            title: found.title,
            ...(found.deadline ? { deadline: found.deadline } : {}),
          },
        },
        summary: `Awaiting confirmation to delete "${found.title}"`,
        card: previewCard("todo", "remove", found.title, [
          ...row("Due", found.deadline),
          ...row(
            "Priority",
            found.priority != null ? `P${found.priority}` : undefined,
          ),
        ]),
      };
    }
    await ctx.todos.remove(ctx.userId, found.id);
    return {
      result: { ok: true },
      summary: `Deleted to-do "${found.title}"`,
      card: removedCard("todo", found.title),
    };
  },
};
