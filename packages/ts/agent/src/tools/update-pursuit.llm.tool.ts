import { z } from "zod";
import { todayInTz } from "@pendi/engine";
import { DATE, type LlmTool } from "./types";
import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";

/**
 * Mirrors the pursuit editor's frame fields (Life page → You → Cultivate). Progress
 * numbers stay with log_pursuit_progress (which can also re-aim the total);
 * this covers everything else the manual editor can change.
 */
const Input = z.object({
  pursuitId: z.string().min(1),
  patch: z
    .object({
      title: z.string().min(1).max(120),
      targetDate: z.string().regex(DATE),
      status: z.enum(["active", "shelved", "done"]),
      nature: z.array(z.enum(["personal", "social", "obligation", "leisure"])),
      appeal: z.enum(["dread", "neutral", "love"]),
      linkedGoalLabel: z.string().max(80).nullable(),
    })
    .partial(),
  confirm: z.boolean().optional(),
});

export const updatePursuitTool: LlmTool = {
  declaration: {
    name: "update_pursuit",
    description:
      "Update an existing pursuit's frame (ids from list_pursuits): title, targetDate, status ('shelved' rests it warmly, 'active' picks it back up, 'done' closes it), nature tags, appeal ('neutral' clears), linkedGoalLabel (which practice it advances; null unlinks). Patch only the fields the user named; the rest keep their values. Progress numbers go through log_pursuit_progress instead. Use for 'shelve the racing game', 'my book club deadline moved to the 20th', 'this playthrough advances my gaming practice'.",
    input_schema: {
      type: "object",
      properties: {
        pursuitId: { type: "string" },
        patch: {
          type: "object",
          properties: {
            title: { type: "string" },
            targetDate: { type: "string", description: "YYYY-MM-DD" },
            status: { type: "string", enum: ["active", "shelved", "done"] },
            nature: {
              type: "array",
              items: {
                type: "string",
                enum: ["personal", "social", "obligation", "leisure"],
              },
            },
            appeal: { type: "string", enum: ["dread", "neutral", "love"] },
            linkedGoalLabel: { type: ["string", "null"] },
          },
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["pursuitId", "patch"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const current = (await ctx.pursuits.list(ctx.userId)).find(
      (p) => p.id === req.pursuitId,
    );
    if (!current) {
      return {
        result: { ok: false, reason: "not-found" },
        summary: `No pursuit with id ${req.pursuitId}`,
      };
    }
    const { appeal, linkedGoalLabel, ...rest } = req.patch;
    // The frame after the patch lands (progress isn't touched here) — built
    // once, shown in both the preview and the committed card. The merge
    // mirrors what pursuits.update writes, so the two never drift.
    const nextAppeal =
      appeal !== undefined
        ? appeal === "neutral"
          ? undefined
          : appeal
        : current.appeal;
    const nextLinked =
      linkedGoalLabel !== undefined
        ? (linkedGoalLabel ?? undefined)
        : current.linkedGoalLabel;
    const title = rest.title ?? current.title;
    const fields = [
      ...row("Kind", current.kind),
      ...row(
        "Progress",
        current.progress.total
          ? `${current.progress.current}/${current.progress.total} ${current.progress.unit}`
          : undefined,
      ),
      ...row("Target date", rest.targetDate ?? current.targetDate),
      ...row("Status", rest.status ?? current.status),
      ...row("Appeal", nextAppeal),
      ...row("Linked practice", nextLinked),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("pursuit", "update", title, fields),
        `Update pursuit "${title}"?`,
      );
    }
    const updated = await ctx.pursuits.update(ctx.userId, req.pursuitId, {
      ...rest,
      ...(appeal !== undefined
        ? { appeal: appeal === "neutral" ? undefined : appeal }
        : {}),
      ...(linkedGoalLabel !== undefined
        ? { linkedGoalLabel: linkedGoalLabel ?? undefined }
        : {}),
    });
    return {
      result: { ok: true, id: updated.id, status: updated.status },
      summary: `Updated pursuit "${updated.title}" (${Object.keys(req.patch).join(", ")})`,
      card: anchorCard("pursuit", "updated", updated.title, fields, updated.id),
      // Suggested sessions follow the pursuit's frame; today may reflow.
      mutatedDate: todayInTz(),
    };
  },
};
