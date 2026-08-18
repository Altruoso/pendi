// `/free` — when you, or you and somebody you tagged, are free.
//
// **The single most important line in this file is the one that gives two
// different failures the same answer.** Tagging somebody who has not connected
// Pendi, and tagging somebody who has but is not connected to you in the app,
// both produce a 404 — and both produce identical copy.
//
// That is a privacy property, not a convenience. The lookup maps a platform
// handle to a real person's name; the API gates it behind BOTH a user session
// and an accepted friendship for exactly that reason (docs/BOT.md § "Resolving
// somebody a person tagged"). If the bot's replies distinguished the two cases,
// anyone could paste platform ids and learn which of them belong to Pendi
// users — reassembling the people-search primitive the API refused to be, out
// of nothing but the difference between two error messages.
//
// So: one warm line for both, and it says what to do next.

import { z } from "zod";
import { PendiApiError } from "@pendi/client";
import type { MutualFreeWindow } from "@pendi/types";
import { arg } from "../args";
import { copy } from "../copy";
import { addDays } from "../time";
import { defineCommand } from "../spec";
import type { CommandSpec } from "../spec";
import type { Reply } from "../replies";
import type { BotCtx } from "../ctx";

/** A week is the useful default: far enough to plan something, near enough that
 *  the answer still means anything. */
const DEFAULT_DAYS = 7;
/** Beyond a fortnight the list stops being readable in a chat message. */
const MAX_DAYS = 14;

const args = z.object({
  user: arg
    .userRef({ desc: "Who to compare with — leave empty for just you" })
    .optional(),
  days: arg
    .integer({
      desc: `How many days ahead (default ${DEFAULT_DAYS})`,
      min: 1,
      max: MAX_DAYS,
    })
    .optional(),
});

export const freeCommand: CommandSpec = defineCommand({
  name: "free",
  description: "See when you're free, or when you and a friend both are",
  args,
  async handler(ctx, a): Promise<Reply> {
    const days = a.days ?? DEFAULT_DAYS;
    if (!a.user) return ownFreeTime(ctx, days);

    let name: string;
    let userId: string;
    try {
      const found = await ctx.api.lookupIntegrationUser(
        ctx.platform.kind,
        a.user.platformUserId,
      );
      name = found.name;
      userId = found.userId;
    } catch (err) {
      // A 404 is "no shared view", and deliberately does not distinguish WHY.
      // See the file header — the indistinguishability is the feature.
      if (err instanceof PendiApiError && err.status === 404) {
        return { text: copy.free.noSharedView() };
      }
      throw err;
    }

    let windows: MutualFreeWindow[];
    try {
      windows = await ctx.api.getMutualAvailability(userId, days);
    } catch (err) {
      // The friendship can lapse between the two calls, and the answer to that
      // is the same sentence — for the same reason.
      if (err instanceof PendiApiError && err.status === 404) {
        return { text: copy.free.noSharedView() };
      }
      throw err;
    }

    if (windows.length === 0) return { text: copy.free.none() };

    const who = a.user.display ?? name;
    const byDay = groupByDay(windows);
    return {
      text: [copy.free.header(who), ...byDay.map(dayLine)].join("\n"),
      card: freeCard(copy.free.windowTitle(who, days)),
    };
  },
});

/**
 * Your own free gaps, day by day.
 *
 * `getFreeGaps` answers one date at a time, so this fans out over the window.
 * Bounded by `MAX_DAYS`, and each day's failure is swallowed rather than
 * failing the whole answer — a single unreadable day should not cost somebody
 * the other six.
 */
async function ownFreeTime(ctx: BotCtx, days: number): Promise<Reply> {
  const start = ctx.zone.today();
  const dates = Array.from({ length: Math.min(days, MAX_DAYS) }, (_, i) =>
    addDays(start, i),
  );
  const perDay = await Promise.all(
    dates.map(async (date) => {
      try {
        return { date, gaps: await ctx.api.getFreeGaps(date), failed: false };
      } catch (err) {
        return { date, gaps: [], failed: true, error: err };
      }
    }),
  );

  // Swallowing a day's failure is right when the others answered — one
  // unreadable day should not cost somebody the rest of the week. It is WRONG
  // when every day failed: an outage then renders as "no free time all week",
  // which is a confident, wrong answer to a question we could not reach the
  // server to ask.
  const failures = perDay.filter((d) => d.failed);
  if (failures.length === perDay.length && perDay.length > 0) {
    throw failures[0].error;
  }

  const byDay: DayEntry[] = [];
  for (const { date, gaps } of perDay) {
    if (gaps.length === 0) continue;
    byDay.push({ date, spans: gaps.map((g) => `${g.start}–${g.end}`) });
  }
  if (byDay.length === 0) return { text: copy.free.none() };
  return {
    text: [copy.free.selfHeader(), ...byDay.map(dayLine)].join("\n"),
    card: freeCard(copy.free.windowTitle(undefined, days)),
  };
}

/** One day, and the stretches that are open in it. */
interface DayEntry {
  date: string;
  spans: string[];
}

/** One line per day, windows joined — a shape that stays readable at seven
 *  days and does not pretend to be a calendar. */
function groupByDay(windows: MutualFreeWindow[]): DayEntry[] {
  const byDate = new Map<string, string[]>();
  for (const w of windows) {
    const bucket = byDate.get(w.date) ?? [];
    bucket.push(`${w.start}–${w.end}`);
    byDate.set(w.date, bucket);
  }
  return [...byDate.entries()].map(([date, spans]) => ({ date, spans }));
}

function dayLine(d: DayEntry): string {
  return `${d.date}: ${d.spans.join(", ")}`;
}

/**
 * A heading over the days.
 *
 * Not an empty box: the days live in `text`, and a rich adapter folds that text
 * into THIS card's description, so what a person sees is a titled card with the
 * window inside it.
 *
 * They are deliberately not card FIELDS. `degrade` clamps a card's rows to
 * `cardFields` and there is no overflow path for them, so a fourteen-day window
 * would lose four days on any platform reporting ten — which is every platform
 * that supplies no limits at all. Cards chain into follow-ups; fields simply
 * stop. (The rule, in full, is in playlist.command.ts.)
 */
function freeCard(title: string) {
  return { title };
}
