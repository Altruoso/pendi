import { UpdateTodoRequest } from "@pendi/types";
import { z } from "zod";
import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import type { LlmTool } from "./types";

/**
 * The chat door onto the to-do the widget's editor writes through.
 *
 * **The patch is `UpdateTodoRequest`'s own fields, picked — never restated.**
 * `AI.md` requires an LLM tool's structured input to map 1:1 onto the manual
 * form's, and the only way two schemas cannot drift is for there to be one
 * schema. This file used to declare its own `Input` and then hand
 * `req.patch as never` to the repository, which is exactly how the two came
 * apart: the tool could clear a deadline and a not-before gate with an explicit
 * `null` while the request type had no way to say it, so the chat could remove
 * what the form could only ever set. `tsc` was happy the whole time, because
 * the cast was there to make it happy. There is no cast now, and adding a field
 * here that the DTO does not have will not compile.
 *
 * **What it covers, honestly:** a to-do's timing and weight — complete/reopen,
 * retitle, deadline, reminder, priority, the do-not-surface-before gate, notes
 * and the estimate. The widget's editor has a control for every one of those but
 * `status`, and both doors can now take the clearable ones back off with an
 * explicit `null`. `status` is not a gate: ticking a to-do off is what the
 * plate's row checkbox is for, which is the manual path that field means.
 *
 * It does NOT offer what the editor's activation scaffold writes — first step,
 * if-then plan, subtasks — nor the appeal chips, nor the create-time email flag.
 * That is not a gate either: the rule cares that a capability have a manual door,
 * and those five have one. So this is a mirror of a to-do's timing and weight,
 * not of the whole editor. (`goalLabel` is neither side's: the plate's hobby menu
 * owns the link to a goal.)
 */
const Patch = UpdateTodoRequest.pick({
  title: true,
  status: true,
  deadline: true,
  remindAt: true,
  priority: true,
  notBefore: true,
  notes: true,
  estimatedMin: true,
});

const Input = z.object({
  todoId: z.string().min(1),
  patch: Patch,
  confirm: z.boolean().optional(),
});

export const updateTodoTool: LlmTool = {
  declaration: {
    name: "update_todo",
    description:
      "Update an existing to-do (ids from the context's openTodos): status 'done' completes it ('open' reopens a mistaken check), retitle, deadline (null clears), remindAt (null clears the reminder too), priority P0-P3 (0 = most important), notBefore (hidden until then, null clears), notes (null clears), estimatedMin (null clears). Use when the user says they finished something ('paid the bill') or re-weights it ('actually the visa form is the urgent one').",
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
            // Not nullable, and that is not an oversight: an absent priority IS
            // P2 (`DEFAULT_PRIORITY`), so "clear it" and "set it to 2" are the
            // same row. The tool used to advertise a clear that removed
            // nothing anybody could see.
            priority: { type: "integer", minimum: 0, maximum: 3 },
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
    //
    // A cleared field is `null` here rather than absent, so every read below
    // has to treat null as "gone" and not as a value. `row()` already drops an
    // empty field, and `!= null` covers both halves for the two numbers.
    const next = { ...existing, ...req.patch };
    const title = req.patch.title ?? existing.title;
    const fields = [
      ...row("Due", next.deadline ?? undefined),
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
      ...row("Notes", next.notes ?? undefined),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("todo", "update", title, fields),
        req.patch.status === "done"
          ? `Check off "${title}"?`
          : `Update to-do "${title}"?`,
      );
    }
    // No cast: `TodosPort.patch` takes the same nullable-clear shape this
    // request parses into, and SurrealDB MERGE stores the null while the read
    // strips it — so null clears, end to end.
    const updated = await ctx.todos.patch(ctx.userId, req.todoId, req.patch);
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
