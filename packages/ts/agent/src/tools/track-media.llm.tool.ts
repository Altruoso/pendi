import { TrackMediaRequest } from "@pendi/types";
import { z } from "zod";
import { mediaCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import type { LlmTool } from "./types";

const PROVIDER_NAMES: Record<string, string> = {
  anilist: "AniList",
  tmdb: "TMDB",
  igdb: "IGDB",
  openlibrary: "Open Library",
};

const Input = TrackMediaRequest.extend({ confirm: z.boolean().optional() });

export const trackMediaTool: LlmTool = {
  declaration: {
    name: "track_media",
    description:
      "Start tracking a show/manga/game/book for release alerts. ALWAYS the first step when the user names a title: search_media, confirm the pick (title + year) with the user when more than one result plausibly matches, then this tool with the chosen result's provider/externalId/kind/title and its imageUrl so the poster rides along. Use list_upcoming_releases to check what is already tracked.",
    input_schema: {
      type: "object",
      properties: {
        provider: { type: "string" },
        externalId: { type: "string" },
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
        },
        title: { type: "string" },
        imageUrl: {
          type: "string",
          description: "The chosen search result's poster/cover url",
        },
        url: {
          type: "string",
          description: "The chosen search result's provider page url",
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["provider", "externalId", "kind", "title"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const kindName =
      req.kind === "tv"
        ? "TV"
        : req.kind.charAt(0).toUpperCase() + req.kind.slice(1);
    const providerName = PROVIDER_NAMES[req.provider] ?? req.provider;
    const fields = [...row("Kind", kindName), ...row("Provider", providerName)];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("media", "create", req.title, fields, req.imageUrl),
        `Track "${req.title}" for release alerts?`,
      );
    }
    const tracked = await ctx.trackedMedia.track(ctx.userId, req);
    void ctx.releaseSync.syncFor([tracked]);
    return {
      result: { ok: true, id: tracked.id },
      summary: `Now tracking "${req.title}"`,
      card: mediaCard(tracked, `${kindName} · ${providerName}`),
    };
  },
};
