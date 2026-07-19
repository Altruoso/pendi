import { healTrackedCounts } from "@pendi/engine";
import { TrackMediaRequest } from "@pendi/types";
import { z } from "zod";
import {
  MEDIA_PROVIDER_NAMES,
  fmtMediaKind,
  mediaCard,
  previewCard,
  row,
} from "./cards";
import { needsConfirmation } from "./life-profile";
import type { LlmTool } from "./types";

/** Kinds whose count reads as chapters, mirroring the watchlist UI's unit. */
const CHAPTER_KINDS = new Set(["manga", "webtoon", "book", "fiction"]);

// `search_media` shows the model each match's counts FLATTENED on top
// (episodes/runtimeMin/hltb hours) — accept them the same way here and fold
// them back into the request's nested `meta`, so a count the model echoes is
// persisted instead of stripped. Nested `meta` (the picker tile's commit
// payload) rides TrackMediaRequest itself and wins on overlap.
const Input = TrackMediaRequest.extend({
  confirm: z.boolean().optional(),
  episodes: z.number().int().nullish(),
  runtimeMin: z.number().int().nullish(),
  hltbMainHours: z.number().nullish(),
  hltbMainExtraHours: z.number().nullish(),
  hltbCompletionistHours: z.number().nullish(),
});

function foldMeta(req: z.infer<typeof Input>): TrackMediaRequest["meta"] {
  const flat = {
    episodes: req.episodes,
    runtimeMin: req.runtimeMin,
    hltbMainHours: req.hltbMainHours,
    hltbMainExtraHours: req.hltbMainExtraHours,
    hltbCompletionistHours: req.hltbCompletionistHours,
  };
  const entries = Object.entries({ ...flat, ...req.meta }).filter(
    ([, v]) => v != null,
  );
  if (!entries.length) return undefined;
  return Object.fromEntries(entries) as TrackMediaRequest["meta"];
}

export const trackMediaTool: LlmTool = {
  declaration: {
    name: "track_media",
    description:
      "Start tracking a show/manga/game/book for release alerts. ALWAYS the first step when the user names a title: search_media, confirm the pick (title + year) with the user when more than one result plausibly matches, then this tool with the chosen result's provider/externalId/kind/title, its imageUrl, and any episodes/runtimeMin/hltb hours it carried — so the poster AND the finish line ride along. Use list_upcoming_releases to check what is already tracked.",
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
        episodes: {
          type: "integer",
          description:
            "Episode/chapter count — copy it from the chosen search result so the watchlist gets a finish line",
        },
        runtimeMin: {
          type: "integer",
          description:
            "Minutes per episode (or a movie's runtime) from the search result",
        },
        hltbMainHours: {
          type: "number",
          description: "HowLongToBeat main-story hours from a game result",
        },
        hltbMainExtraHours: { type: "number" },
        hltbCompletionistHours: { type: "number" },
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
    const kindName = fmtMediaKind(req.kind);
    const providerName = MEDIA_PROVIDER_NAMES[req.provider] ?? req.provider;
    const meta = foldMeta(req);
    const countLabel = (episodes?: number | null) =>
      episodes != null
        ? `${episodes} ${CHAPTER_KINDS.has(req.kind) ? "chapters" : "episodes"}`
        : undefined;
    const fields = [
      ...row("Kind", kindName),
      ...row("Provider", providerName),
      ...row(
        CHAPTER_KINDS.has(req.kind) ? "Chapters" : "Episodes",
        meta?.episodes,
      ),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("media", "create", req.title, fields, req.imageUrl),
        `Track "${req.title}" for release alerts?`,
      );
    }
    const tracked = await ctx.trackedMedia.track(ctx.userId, {
      provider: req.provider,
      externalId: req.externalId,
      kind: req.kind,
      title: req.title,
      imageUrl: req.imageUrl,
      url: req.url,
      ...(meta ? { meta } : {}),
    });
    // Counts the search hit lacked come from provider detail NOW — the same
    // heal the manual track endpoint runs — so the watchlist "x/y" + backlog
    // shelf light up without waiting for a read-side repair.
    const [healed] = await healTrackedCounts(
      [tracked],
      (provider, externalId, kind) =>
        ctx.mediaSearch.detail(provider, externalId, kind),
      (t, m) => ctx.trackedMedia.setMeta(ctx.userId, t.id, m),
    );
    // Await the first sync so "Coming up" is populated by the time the client
    // refetches on the life-signal — best-effort, a provider hiccup must not
    // fail the track (the manual endpoint makes the same trade).
    await ctx.releaseSync.syncFor([healed]).catch(() => undefined);
    return {
      result: {
        ok: true,
        id: healed.id,
        ...(healed.meta?.episodes != null
          ? { episodes: healed.meta.episodes }
          : {}),
      },
      summary: `Now tracking "${req.title}"`,
      card: mediaCard(
        healed,
        [kindName, providerName, countLabel(healed.meta?.episodes)]
          .filter(Boolean)
          .join(" · "),
      ),
    };
  },
};
