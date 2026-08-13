import { UpdatePursuitRequest } from "@pendi/types";
import { z } from "zod";
import { todayInTz } from "@pendi/engine";
import type { LlmTool } from "./types";
import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";

/**
 * Mirrors the pursuit editor's frame fields (Life page → You → Cultivate). Progress
 * numbers stay with log_pursuit_progress (which can also re-aim the total);
 * this covers everything else the manual editor can change.
 *
 * **The patch is `UpdatePursuitRequest`'s own fields, picked — never restated**,
 * for the reason `AI.md` gives: two schemas can drift, and one cannot. Restated,
 * this tool spelled both of its clears as `undefined` — `appeal: 'neutral'` and
 * `linkedGoalLabel: null` were each mapped to a missing key, which is what "I
 * didn't touch it" looks like on a merge. Both advertised removals therefore
 * did nothing, and `neutral` — a real reading somebody can hold about a
 * pursuit, and one the editor's chips offer — could not be set at all, because
 * the tool had spent that word on the eraser. `null` is the eraser now, and
 * `neutral` means neutral.
 */
const Patch = UpdatePursuitRequest.pick({
  title: true,
  targetDate: true,
  status: true,
  nature: true,
  appeal: true,
  linkedGoalLabel: true,
});

const Input = z.object({
  pursuitId: z.string().min(1),
  patch: Patch,
  confirm: z.boolean().optional(),
});

export const updatePursuitTool: LlmTool = {
  declaration: {
    name: "update_pursuit",
    description:
      "Update an existing pursuit's frame (ids from list_pursuits): title, targetDate (null removes the finish line), status ('shelved' rests it warmly, 'active' picks it back up, 'done' closes it), nature tags, appeal ('dread'/'neutral'/'love' — null clears it back to unsaid), linkedGoalLabel (which practice it advances; null unlinks). Patch only the fields the user named; the rest keep their values. Progress numbers go through log_pursuit_progress instead. Use for 'shelve the racing game', 'my book club deadline moved to the 20th', 'this playthrough advances my gaming practice'.",
    input_schema: {
      type: "object",
      properties: {
        pursuitId: { type: "string" },
        patch: {
          type: "object",
          properties: {
            title: { type: "string" },
            targetDate: {
              type: ["string", "null"],
              description: "YYYY-MM-DD; null removes the finish line.",
            },
            status: { type: "string", enum: ["active", "shelved", "done"] },
            nature: {
              type: "array",
              items: {
                type: "string",
                enum: ["personal", "social", "obligation", "leisure"],
              },
            },
            appeal: {
              type: ["string", "null"],
              enum: ["dread", "neutral", "love", null],
              description:
                "How it sits with them, in their words. null clears it.",
            },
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
    // The frame after the patch lands (progress isn't touched here) — built
    // once, shown in both the preview and the committed card. Three states per
    // field, not two: absent keeps what is stored, a value shows the value, and
    // `null` yields undefined here so `row()` DROPS the row entirely — the card
    // shows the field gone rather than showing it empty, because a card only
    // carries what a pursuit will actually have.
    const kept = <T>(sent: T | null | undefined, stored: T | undefined) =>
      sent === undefined ? stored : (sent ?? undefined);
    const title = req.patch.title ?? current.title;
    const fields = [
      ...row("Kind", current.kind),
      ...row(
        "Progress",
        current.progress.total
          ? `${current.progress.current}/${current.progress.total} ${current.progress.unit}`
          : undefined,
      ),
      ...row("Target date", kept(req.patch.targetDate, current.targetDate)),
      ...row("Status", req.patch.status ?? current.status),
      ...row("Appeal", kept(req.patch.appeal, current.appeal)),
      ...row(
        "Linked practice",
        kept(req.patch.linkedGoalLabel, current.linkedGoalLabel),
      ),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("pursuit", "update", title, fields),
        `Update pursuit "${title}"?`,
      );
    }
    // No mapping and no cast: this IS the request type the manual form posts,
    // so a `null` reaches the MERGE as the clear it says it is.
    const updated = await ctx.pursuits.update(
      ctx.userId,
      req.pursuitId,
      req.patch,
    );
    return {
      result: { ok: true, id: updated.id, status: updated.status },
      summary: `Updated pursuit "${updated.title}" (${Object.keys(req.patch).join(", ")})`,
      card: anchorCard("pursuit", "updated", updated.title, fields, updated.id),
      // Suggested sessions follow the pursuit's frame; today may reflow.
      mutatedDate: todayInTz(),
    };
  },
};
