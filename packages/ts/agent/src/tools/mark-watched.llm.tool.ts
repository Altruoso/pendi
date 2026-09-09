import { resolveWatchedPatch, seriesCanAutoComplete } from "@pendi/engine";
import { MediaKind } from "@pendi/types";
import { z } from "zod";
import { mediaCard, previewCard, row } from "./cards";
import { needsConfirmation, sameLabel } from "./life-profile";
import { DATE, type LlmTool } from "./types";
import { localDay } from "../clock.js";

const Input = z
  .object({
    mediaId: z.string().min(1).optional(),
    title: z.string().min(1).optional(),
    kind: MediaKind.optional(),
    episodes: z.array(z.number().int().min(1)).max(500).optional(),
    upTo: z.number().int().min(1).max(20000).optional(),
    unwatch: z.array(z.number().int().min(1)).max(500).optional(),
    completed: z.boolean().optional(),
    /** Not offered to the model: the day is the tool's to resolve, and this
     *  carries the resolved one from a preview into its Confirm. */
    captureDay: z.string().regex(DATE).optional(),
    confirm: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.episodes?.length ||
      v.upTo != null ||
      v.unwatch?.length ||
      v.completed != null,
    { message: "episodes, upTo, unwatch or completed required" },
  );

/** "ch" for page media, "ep" for screen media — matches the release labels. */
const unitWordOf = (kind: MediaKind): string =>
  kind === "manga" ||
  kind === "webtoon" ||
  kind === "book" ||
  kind === "fiction"
    ? "ch"
    : "ep";

export const markWatchedTool: LlmTool = {
  declaration: {
    name: "mark_watched",
    description:
      "Mark a TRACKED library title's episodes/chapters watched or unwatched — the chat twin of the watchlist's episode checkboxes. ALWAYS call when the user reports watching a tracked show ('watched ep 5 and 6 of Frieren', 'caught up through ep 8', 'finished Dune') — never just acknowledge it in words. `episodes` marks exact numbers, `upTo` marks everything through N, `unwatch` un-marks, `completed` marks the whole title done (movies/one-offs, or force-finish; false reopens). Resolve by mediaId (get_watch_backlog's trackedId) or by title. Full coverage of the known episode count auto-completes the title once its run is over; a still-airing/on-hiatus series just becomes caught up and stays tracked (pass completed:true only if the user explicitly wants it marked done anyway). This updates ONLY the library's watched state; when the result names a linked pursuit, ALSO call log_pursuit_progress so its counter keeps step.",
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
        episodes: {
          type: "array",
          items: { type: "number" },
          description: "Exact episode/chapter numbers to mark watched",
        },
        upTo: {
          type: "number",
          description: "Mark every episode/chapter from 1 through N watched",
        },
        unwatch: {
          type: "array",
          items: { type: "number" },
          description: "Episode/chapter numbers to un-mark",
        },
        completed: {
          type: "boolean",
          description:
            "Mark the whole title watched/done (movies, or force-finish); false reopens it",
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    if (!req.mediaId && !req.title) {
      return {
        result: { ok: false, reason: "missing-target" },
        summary: "Need a mediaId or title to mark watched",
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
        summary: `Nothing tracked matches "${req.title ?? req.mediaId}" — track_media first`,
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
    const unit = unitWordOf(found.kind);
    const epCount = found.meta?.episodes ?? undefined;
    // Merge the request into the stored set. Known episode counts bound the
    // marks (ep 26 of a 24-ep show would spuriously auto-complete otherwise).
    const inRange = (n: number) => !epCount || n <= epCount;
    const next = new Set(found.watchedEpisodes);
    for (const e of req.episodes ?? []) if (inRange(e)) next.add(e);
    if (req.upTo != null) {
      const top = epCount ? Math.min(req.upTo, epCount) : req.upTo;
      for (let e = 1; e <= top; e++) next.add(e);
    }
    for (const e of req.unwatch ?? []) next.delete(e);
    const resolved = resolveWatchedPatch(
      found,
      { watchedEpisodes: [...next], completed: req.completed },
      new Date().toISOString(),
    );
    const before = found.watchedEpisodes.length;
    const after = resolved.watchedEpisodes.length;
    const completesNow = !found.completedAt && resolved.completedAt != null;
    const reopensNow = !!found.completedAt && resolved.completedAt == null;
    // Full coverage of a still-running series is caught up, not completed —
    // the show stays on the tracking shelf until its run actually ends. Only
    // an OPEN run reads as "still airing" (a reopened finished show is just
    // fully watched).
    const stillOpenRun = !seriesCanAutoComplete(found.meta);
    const caughtUpNow =
      resolved.completedAt == null &&
      epCount != null &&
      after >= epCount &&
      stillOpenRun;
    const asked: string[] = [];
    if (req.upTo != null) asked.push(`through ${unit} ${req.upTo}`);
    if (req.episodes?.length) asked.push(`${unit} ${req.episodes.join(", ")}`);
    if (req.unwatch?.length)
      asked.push(`un-mark ${unit} ${req.unwatch.join(", ")}`);
    if (req.completed === true) asked.push("mark the whole title done");
    if (req.completed === false) asked.push("reopen");
    // No row for a one-off (movie) marked done — "0 → 0 eps" says nothing.
    const progress =
      before !== after || epCount
        ? `${before} → ${after}${epCount ? `/${epCount}` : ""} ${unit}s`
        : undefined;
    const fields = [
      ...row("Marking", asked.join(" · ")),
      ...row("Watched", progress),
      ...row(
        "Status",
        completesNow
          ? "Completed"
          : reopensNow
            ? "Reopened"
            : caughtUpNow
              ? "Caught up, still airing"
              : undefined,
      ),
    ];
    const captureDay = req.captureDay ?? localDay(ctx);
    if (!req.confirm) {
      return {
        ...needsConfirmation(
          previewCard("media", "update", found.title, fields, found.imageUrl),
          `Update "${found.title}" — ${asked.join(" · ")}?`,
        ),
        // The day the person was watching on is the day this counts towards,
        // even if they answer the card after midnight.
        commitInput: { captureDay },
      };
    }
    const updated = await ctx.trackedMedia.updateProgress(
      ctx.userId,
      found.id,
      resolved,
      { captureDay },
    );
    if (!updated) {
      return {
        result: { ok: false, reason: "not-found" },
        summary: `"${found.title}" is no longer tracked`,
      };
    }
    // A completed title closes its linked pursuit too, and an explicit
    // completed:false reopens a done one (same symmetric rule the manual
    // paths run through the engine mirror) — never a stranded card either
    // way. An un-completed mark just surfaces the active pursuit so the
    // model keeps its counter in step.
    const pursuitRows = await ctx.pursuits.list(ctx.userId).catch(() => []);
    const linkedOpen = pursuitRows.find(
      (p) => p.mediaId === found.id && p.status !== "done",
    );
    if (linkedOpen && updated.completedAt) {
      await ctx.pursuits
        .update(ctx.userId, linkedOpen.id, { status: "done" })
        .catch(() => undefined);
    }
    const linkedDone = pursuitRows.find(
      (p) => p.mediaId === found.id && p.status === "done",
    );
    const explicitReopen =
      req.completed === false && !!found.completedAt && !updated.completedAt;
    if (linkedDone && explicitReopen) {
      await ctx.pursuits
        .update(ctx.userId, linkedDone.id, { status: "active" })
        .catch(() => undefined);
    }
    const linked = updated.completedAt
      ? undefined
      : (pursuitRows.find(
          (p) => p.mediaId === found.id && p.status === "active",
        ) ?? (explicitReopen ? linkedDone : undefined));
    const watchedNow = updated.watchedEpisodes.length;
    const caughtUp =
      !updated.completedAt &&
      epCount != null &&
      watchedNow >= epCount &&
      !seriesCanAutoComplete(updated.meta);
    const summary = updated.completedAt
      ? epCount
        ? `"${updated.title}" is all watched — marked done`
        : `Marked "${updated.title}" watched`
      : caughtUp
        ? `"${updated.title}" is caught up (${watchedNow}/${epCount} ${unit}s), still airing so it stays on the tracking shelf`
        : `Marked "${updated.title}" ${watchedNow}${epCount ? `/${epCount}` : ""} ${unit}s watched`;
    return {
      result: {
        ok: true,
        watched: watchedNow,
        total: epCount ?? null,
        completed: !!updated.completedAt,
        ...(linked
          ? { linkedPursuit: { id: linked.id, title: linked.title } }
          : {}),
      },
      summary,
      card: mediaCard(
        updated,
        updated.completedAt
          ? "Completed"
          : caughtUp
            ? `Caught up · ${watchedNow}/${epCount} ${unit}s`
            : `${watchedNow}${epCount ? `/${epCount}` : ""} ${unit}s watched`,
      ),
    };
  },
};
