import { z } from "zod";
import { localDay } from "../clock.js";
import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import { DATE, type LlmTool } from "./types";

const Input = z.object({
  trackerId: z.string().min(1).optional(),
  name: z.string().min(1).max(80).optional(),
  delta: z.number().finite().min(-10000).max(10000),
  date: z.string().regex(DATE).optional(),
  confirm: z.boolean().optional(),
});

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

    const day = req.date ?? localDay(ctx);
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
      return {
        ...needsConfirmation(
          previewCard("tracker", "update", target.name, fields),
          `Log ${change} on "${target.name}" for ${day}?`,
        ),
        // The day the card SHOWS is the day its Confirm writes, even if the
        // person answers it after midnight.
        commitInput: { date: day },
      };
    }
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
