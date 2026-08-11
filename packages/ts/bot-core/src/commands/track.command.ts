// `/track` — the atomic tap.
//
// This is the command most likely to be used from a phone, mid-sentence, and it
// is the one with a real concurrency story: a widget, a browser tab and this
// bot can all log the same glass of water in the same second. So every write
// here goes through `logTracker`, which applies a signed DELTA server-side in
// one transaction, and never through `updateTracker`, which replaces the whole
// series and loses one of two simultaneous taps (docs/BOT.md § "Logging a
// tracker").
//
// Creating trackers is NOT here, on purpose. The app's form is the canonical
// door — it has the unit, the target, the signal spec — and a chat
// reimplementation would be a worse version of it that immediately drifts.
// Pointing at the app is the honest answer, not a missing feature.

import { z } from "zod";
import type { Tracker } from "@pendi/types";
import { arg } from "../args";
import { copy } from "../copy";
import { matchByName } from "../match";
import { subjectLabel } from "./labels";
import { offsetMinutesFor } from "../time";
import { defineSubcommand } from "../spec";
import type { CommandSpec } from "../spec";
import { buttonBudget, capLimit } from "../replies";
import type {
  BotButton,
  BotChoiceOption,
  Reply,
  ReplyCapabilities,
} from "../replies";
import type { BotCtx } from "../ctx";

const logArgs = z.object({
  name: arg.string({ desc: "Which tracker", min: 1 }),
  delta: arg
    .number({
      desc: "How much (negative undoes a mis-tap)",
      min: -10000,
      max: 10000,
    })
    .optional(),
});

const log = defineSubcommand({
  name: "log",
  description: "Log a tracker by name",
  args: logArgs,
  async handler(ctx, args): Promise<Reply> {
    const manual = (await ctx.api.listTrackers()).filter(isManual);
    const hit = matchByName(manual, args.name, (t) => t.name);

    if (hit.kind === "one")
      return logTracker(ctx, hit.item.id, args.delta ?? 1);

    if (hit.kind === "many") {
      const delta = args.delta ?? 1;
      return {
        text: copy.track.ambiguous(args.name),
        choices: {
          placeholder: copy.track.pickPlaceholder,
          options: hit.items.map((t) => logOption(t, delta)),
        },
      };
    }

    // It might exist but compute itself — a different answer from "no such
    // tracker", and the one that stops somebody hunting for a typo.
    const derived = matchByName(
      (await ctx.api.listTrackers()).filter((t) => !isManual(t)),
      args.name,
      (t) => t.name,
    );
    if (derived.kind === "one") {
      return { text: copy.track.notManual(derived.item.name) };
    }
    return { text: copy.track.notFound(args.name) };
  },
});

const listArgs = z.object({});

const list = defineSubcommand({
  name: "list",
  description: "See today's counts",
  args: listArgs,
  async handler(ctx): Promise<Reply> {
    const manual = (await ctx.api.listTrackers()).filter(isManual);
    if (manual.length === 0) {
      return {
        text: copy.track.listEmpty(),
        actions: [openAppButton(ctx)],
      };
    }

    const day = ctx.zone.today();
    const counts = manual.map((t) => ({
      name: t.name,
      value: `${t.data.counts[day] ?? 0}${t.unit ? ` ${t.unit}` : ""}`,
    }));

    const reply: Reply = {
      text: [
        copy.track.listHeader(),
        ...counts.map((c) => `• ${c.name}: ${c.value}`),
      ].join("\n"),
      // A heading over the counts — not an empty box. The counts live in
      // `text`, and a rich adapter folds that text into THIS card's
      // description, so what a person sees is a titled card with today inside
      // it.
      //
      // They are deliberately not card FIELDS: `degrade` clamps a card's rows
      // to `cardFields` with no overflow path, so an eleventh tracker on a
      // platform reporting ten would simply vanish — silently, and only for
      // that person. Cards chain into follow-ups; fields stop. See the rule in
      // playlist.command.ts.
      card: { title: copy.track.cardTitle(day) },
    };
    if (manual.length <= buttonBudget(ctx.caps)) {
      reply.actions = manual.map((t) => plusOneButton(t, ctx.caps));
    } else {
      reply.choices = {
        placeholder: copy.track.pickPlaceholder,
        options: manual.map((t) => logOption(t, 1)),
      };
    }
    return reply;
  },
});

/**
 * Apply a delta to one tracker and report where the day landed.
 *
 * `date` is passed explicitly rather than leaving the server to infer it from
 * `tz`. Both are correct, but an explicit day is correct for a reason we can
 * see from here: we know the person's zone, so we know their calendar day, and
 * naming it removes a whole class of off-by-one at midnight. `tz` goes along
 * too, in the offset-minutes form the endpoint wants — see time.ts for why that
 * conversion is not the number you might expect.
 */
export async function logTracker(
  ctx: BotCtx,
  trackerId: string,
  delta: number,
): Promise<Reply> {
  const tracker = (await ctx.api.listTrackers()).find(
    (t) => t.id === trackerId,
  );
  if (!tracker) return { text: copy.track.notFound(trackerId) };
  if (!isManual(tracker)) return { text: copy.track.notManual(tracker.name) };

  const res = await ctx.api.logTracker(trackerId, {
    delta,
    date: ctx.zone.today(),
    ...(ctx.zone.timezone ? { tz: offsetMinutesFor(ctx.zone.timezone) } : {}),
  });

  return {
    text: copy.track.logged(tracker.name, res.value, tracker.unit),
    actions: [plusOneButton(tracker, ctx.caps)],
  };
}

/** Only `manual` trackers take a tap: a `derived` one recomputes its days from
 *  its signal spec on every read, and an `external` one belongs to whatever
 *  ingests it. Writing to either would be overwritten or refused. */
function isManual(t: Tracker): boolean {
  return t.source === "manual";
}

/** The tap. Named, because five trackers used to draw five buttons all reading
 *  "+1" under a card that named all five — five coin flips. */
function plusOneButton(t: Tracker, caps: ReplyCapabilities): BotButton {
  return {
    label: subjectLabel(
      copy.track.plusOne,
      t.name,
      capLimit(caps, "labelChars"),
    ),
    style: "secondary",
    action: { kind: "tracker.log", trackerId: t.id, delta: 1 },
    textFallback: `/track log ${t.name}`,
  };
}

function logOption(t: Tracker, delta: number): BotChoiceOption {
  return {
    label: t.name,
    ...(t.unit ? { description: t.unit } : {}),
    action: { kind: "tracker.log", trackerId: t.id, delta },
    textFallback: `/track log ${t.name}${delta === 1 ? "" : ` ${delta}`}`,
  };
}

function openAppButton(ctx: BotCtx): BotButton {
  return {
    label: copy.track.createButton,
    style: "primary",
    url: ctx.links.appUrl,
    textFallback: `${copy.track.createElsewhere()} ${ctx.links.appUrl}`,
  };
}

export const trackCommand: CommandSpec = {
  name: "track",
  description: "Log and review your trackers",
  subcommands: [log, list],
};
