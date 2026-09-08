import { z } from "zod";

import type { LlmTool } from "./types";
import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation, saveProfileAndRebuild } from "./life-profile";
import { localDay } from "../clock.js";

/**
 * Mirrors the appeal chips ("Not my thing" / "Love it") on commitments,
 * recurring practices, and pursuits — the per-task half of the attention
 * model (docs/ATTENTION_STYLE.md: the dials gate, the task decides). One-off
 * events and project steps set appeal through their own tools (add_event,
 * add_project_steps for new steps, update_project_step for existing ones).
 */
const Input = z.object({
  target: z.enum(["commitment", "practice", "pursuit"]),
  /** The commitment/practice label (as the user named it) or the pursuit id
   *  (from list_pursuits / the context block). */
  ref: z.string().min(1),
  appeal: z.enum(["dread", "neutral", "love"]),
  confirm: z.boolean().optional(),
});

export const setTaskAppealTool: LlmTool = {
  declaration: {
    name: "set_task_appeal",
    description:
      "Record how a SPECIFIC commitment, recurring practice, or pursuit sits with the user — the same 'Not my thing' / 'Love it' chips the forms have. Use ONLY when they say so in their own words ('I dread that coaching class' -> commitment dread; 'piano is my happy place' -> practice love; 'forcing myself through this book' -> pursuit dread). This is per-task, never per-category: someone can dread one class and love another. Effects: dread = hard to enter (extra runway + a first step when their activation dial is on) but fast to leave (no reset after; also never buffered as absorbing); love = absorbing (landing room after it when their stopping dial is on, never a start-small nudge). 'neutral' clears a previous mark. For commitments/practices pass the label; for pursuits pass the id from list_pursuits.",
    input_schema: {
      type: "object",
      properties: {
        target: {
          type: "string",
          enum: ["commitment", "practice", "pursuit"],
        },
        ref: {
          type: "string",
          description:
            "Commitment/practice label (user's naming) or pursuit id.",
        },
        appeal: { type: "string", enum: ["dread", "neutral", "love"] },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["target", "ref", "appeal"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const value = req.appeal === "neutral" ? undefined : req.appeal;
    const said =
      req.appeal === "neutral"
        ? "back to neutral"
        : req.appeal === "love"
          ? "as one they love"
          : "as not their thing";
    // The one row every branch shows — built once, shared by the preview and
    // the committed card. `neutral` reads as a clear.
    const fields = [
      ...row("Appeal", req.appeal === "neutral" ? "cleared" : req.appeal),
    ];

    if (req.target === "pursuit") {
      const pursuit = (await ctx.pursuits.list(ctx.userId)).find(
        (p) => p.id === req.ref,
      );
      if (!pursuit) {
        return {
          result: { ok: false, error: "No such pursuit" },
          summary: "Couldn't find that pursuit",
        };
      }
      if (!req.confirm) {
        return needsConfirmation(
          previewCard("pursuit", "update", pursuit.title, fields),
          `Mark "${pursuit.title}" ${said}?`,
        );
      }
      await ctx.pursuits.update(ctx.userId, pursuit.id, { appeal: value });
      return {
        result: { ok: true, id: pursuit.id },
        summary: `Marked "${pursuit.title}" ${said}`,
        card: anchorCard(
          "pursuit",
          "updated",
          pursuit.title,
          fields,
          pursuit.id,
        ),
      };
    }

    // Commitments and practices live on the profile — read fresh, patch the
    // one entry by label (case-insensitive), save the whole profile back.
    const profile = (await ctx.profiles.get(ctx.userId)) ?? ctx.profile;
    const label = req.ref.trim().toLowerCase();
    if (req.target === "commitment") {
      const hit = profile.commitments.find(
        (c) => c.label.trim().toLowerCase() === label,
      );
      if (!hit) {
        return {
          result: {
            ok: false,
            error: "No such commitment",
            have: profile.commitments.map((c) => c.label),
          },
          summary: "Couldn't find that commitment",
        };
      }
      if (!req.confirm) {
        return needsConfirmation(
          previewCard("commitment", "update", hit.label, fields),
          `Mark "${hit.label}" ${said}?`,
        );
      }
      // Appeal is stamped onto blocks at base-schedule build time, so the
      // save must rebuild — a bare profiles.save leaves standing blocks
      // wearing yesterday's mark.
      await saveProfileAndRebuild(ctx, {
        ...profile,
        commitments: profile.commitments.map((c) =>
          c === hit ? { ...c, appeal: value } : c,
        ),
      });
      return {
        result: { ok: true, label: hit.label },
        summary: `Marked "${hit.label}" ${said}`,
        mutatedDate: localDay(ctx),
        card: anchorCard("commitment", "updated", hit.label, fields, hit.id),
      };
    }

    const goal = profile.goals.find(
      (g) => g.label.trim().toLowerCase() === label,
    );
    if (!goal) {
      return {
        result: {
          ok: false,
          error: "No such practice",
          have: profile.goals.map((g) => g.label),
        },
        summary: "Couldn't find that practice",
      };
    }
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("practice", "update", goal.label, fields),
        `Mark "${goal.label}" ${said}?`,
      );
    }
    await saveProfileAndRebuild(ctx, {
      ...profile,
      goals: profile.goals.map((g) =>
        g === goal ? { ...g, appeal: value } : g,
      ),
    });
    return {
      result: { ok: true, label: goal.label },
      summary: `Marked "${goal.label}" ${said}`,
      mutatedDate: localDay(ctx),
      card: anchorCard("practice", "updated", goal.label, fields),
    };
  },
};
