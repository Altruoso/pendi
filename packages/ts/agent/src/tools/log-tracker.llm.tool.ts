import { z } from "zod";
import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import { DATE, type LlmTool, type ToolCtx } from "./types";

const Input = z.object({
  trackerId: z.string().min(1).optional(),
  name: z.string().min(1).max(80).optional(),
  delta: z.number().finite().min(-10000).max(10000),
  date: z.string().regex(DATE).optional(),
  tz: z.number().int().optional(),
  confirm: z.boolean().optional(),
});

/**
 * The local day this log belongs to.
 *
 * Resolved HERE and then sent explicitly, so the day the preview card shows is
 * the day the write lands on — otherwise a confirmation held across midnight
 * would file the number under a different date than the one the person read.
 *
 * The clock the turn shipped is preferred because it is the user's own. Failing
 * that, `tz` is the `getTimezoneOffset()` convention: minutes UTC is AHEAD of
 * local, so it is positive WEST of UTC and subtracting it walks the clock home.
 */
function localDay(ctx: ToolCtx, tz?: number): string {
  const fromClock = ctx.clock?.localTime?.slice(0, 10);
  if (fromClock && DATE.test(fromClock)) return fromClock;
  return new Date(Date.now() - (tz ?? 0) * 60_000).toISOString().slice(0, 10);
}

export const logTrackerTool: LlmTool = {
  declaration: {
    name: "log_tracker",
    description:
      "Log against one of the user's trackers — the tap ('another glass of water', 'two more episodes', 'undo that last one'). `delta` is SIGNED: negative undoes a mis-log rather than being a second verb, and the result floors at 0. Name the tracker with `name` (matched against their trackers) or `trackerId` when you already have one; if the name is ambiguous the tool returns the candidates and you ask which — never guess between two of somebody's trackers. Omit `date` for today. Only MANUAL trackers take logs: a derived one is computed from the user's own activity and the tool will say so.",
    input_schema: {
      type: "object",
      properties: {
        trackerId: { type: "string" },
        name: {
          type: "string",
          description: "The tracker's name, as the user said it.",
        },
        delta: {
          type: "number",
          description: "Signed change. Negative undoes an earlier log.",
        },
        date: { type: "string", description: "YYYY-MM-DD. Omit for today." },
        tz: {
          type: "integer",
          description:
            "The user's getTimezoneOffset() in minutes (positive west of UTC). Only used when `date` is omitted.",
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["delta"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const trackers = await ctx.trackers.list(ctx.userId);

    let target = req.trackerId
      ? trackers.find((t) => t.id === req.trackerId)
      : undefined;
    if (!target && req.name) {
      const q = req.name.trim().toLowerCase();
      // An exact name wins outright, so "Water" is never ambiguous against
      // "Water (sparkling)"; only when nothing matches exactly does the
      // substring pass run, and THEN a tie is a real question.
      const exact = trackers.filter((t) => t.name.toLowerCase() === q);
      const matches = exact.length
        ? exact
        : trackers.filter((t) => t.name.toLowerCase().includes(q));
      if (matches.length > 1) {
        return {
          result: {
            ok: false,
            reason: "ambiguous",
            candidates: matches.map((t) => ({ id: t.id, name: t.name })),
          },
          summary: `More than one tracker matches "${req.name}": ${matches
            .map((t) => t.name)
            .join(", ")} — ask which one they meant.`,
        };
      }
      target = matches[0];
    }
    if (!target) {
      return {
        result: {
          ok: false,
          reason: "not-found",
          trackers: trackers.map((t) => ({ id: t.id, name: t.name })),
        },
        summary: req.name
          ? `No tracker called "${req.name}"`
          : "No tracker named — pass a name or a trackerId",
      };
    }
    // The same gate the server enforces, said in words rather than as a failure:
    // a derived tracker's days are computed from the user's own activity on
    // every read, so there is nothing here a log could move.
    if (target.source !== "manual") {
      return {
        result: { ok: false, reason: "not-manual", source: target.source },
        summary: `"${target.name}" is derived from their activity — it doesn't take manual logs.`,
      };
    }

    const day = req.date ?? localDay(ctx, req.tz);
    const unit = target.unit ? ` ${target.unit}` : "";
    const before = target.data.counts[day] ?? 0;
    const after = Math.max(0, before + req.delta);
    const change = `${req.delta >= 0 ? "+" : ""}${req.delta}${unit}`;
    const fields = [
      ...row("Day", day),
      ...row("Change", change),
      ...row("Now", `${before}${unit} → ${after}${unit}`),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("tracker", "update", target.name, fields),
        `Log ${change} on "${target.name}" for ${day}?`,
      );
    }
    // `date` goes out explicitly even when the user did not name one: the day
    // was decided above and shown, so letting the server re-derive it would be
    // a second opinion nobody asked for.
    const out = await ctx.trackers.log(ctx.userId, target.id, {
      delta: req.delta,
      date: day,
    });
    return {
      result: { ok: true, id: target.id, date: out.date, value: out.value },
      summary: `Logged ${change} on "${target.name}" — ${out.date} now reads ${out.value}${unit}`,
      card: anchorCard(
        "tracker",
        "updated",
        target.name,
        [
          ...row("Day", out.date),
          ...row("Change", change),
          ...row("Now", `${out.value}${unit}`),
        ],
        target.id,
      ),
    };
  },
};
