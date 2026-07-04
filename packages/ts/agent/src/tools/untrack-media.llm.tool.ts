import { MediaKind } from "@pendi/types";
import { z } from "zod";
import { previewCard, removedCard, row } from "./cards";
import { sameLabel } from "./life-profile";
import type { LlmTool } from "./types";

const Input = z.object({
  mediaId: z.string().min(1).optional(),
  title: z.string().min(1).optional(),
  kind: MediaKind.optional(),
  confirm: z.boolean().optional(),
});

export const untrackMediaTool: LlmTool = {
  declaration: {
    name: "untrack_media",
    description:
      "Stop tracking a title for release alerts (the Life page's tracked media list) — only when the user explicitly drops it ('stop tracking One Piece', 'I don't care about that show anymore'). This ONLY ends release tracking; it never touches a pursuit linked to the same title. Resolve by mediaId when you have one, else by title (case-insensitive); pass kind to narrow when two tracked kinds share a title. If several titles match, the result lists them — ask the user which and call again with its mediaId. Destructive. First call WITHOUT confirm to resolve and preview the target, restate it to the user, and only after their explicit yes IN THIS CONVERSATION call again with confirm:true.",
    input_schema: {
      type: "object",
      properties: {
        mediaId: { type: "string" },
        title: { type: "string" },
        kind: {
          type: "string",
          enum: [
            "anime",
            "manga",
            "movie",
            "tv",
            "game",
            "book",
            "webtoon",
            "fiction",
          ],
          description: "Narrows a title match when two kinds share it",
        },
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
    if (!req.mediaId && !req.title) {
      return {
        result: { ok: false, reason: "missing-target" },
        summary: "Need a mediaId or title to untrack",
      };
    }
    const tracked = await ctx.trackedMedia.listByUser(ctx.userId);
    const hits = req.mediaId
      ? tracked.filter((t) => t.id === req.mediaId)
      : tracked.filter(
          (t) =>
            sameLabel(t.title, req.title as string) &&
            (!req.kind || t.kind === req.kind),
        );
    if (hits.length === 0) {
      return {
        result: { ok: false, reason: "not-found" },
        summary: `Nothing tracked matches "${req.title ?? req.mediaId}"`,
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
            kind: t.kind,
          })),
        },
        summary: `Multiple tracked titles match "${req.title}"`,
      };
    }
    const found = hits[0];
    if (!req.confirm) {
      return {
        result: {
          ok: false,
          status: "needs_confirmation",
          target: { id: found.id, title: found.title, kind: found.kind },
        },
        summary: `Awaiting confirmation to stop tracking "${found.title}"`,
        card: previewCard("media", "remove", found.title, [
          ...row("Kind", found.kind),
        ]),
      };
    }
    await ctx.trackedMedia.untrack(ctx.userId, found.id);
    return {
      result: { ok: true },
      summary: `Stopped tracking "${found.title}"`,
      card: removedCard("media", found.title),
    };
  },
};
