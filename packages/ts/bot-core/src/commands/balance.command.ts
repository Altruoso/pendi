// `/balance` — how a cycle's hours landed against the quotas you tend.
//
// **This is the TIME balance and nothing else.** Pendi's vocabulary already
// spends the word on hours — `DayBalance` and `BalanceDay` in the types,
// `ProfileQuotas`, the Goals tab's own Balance section — and the AI meter is
// `/allowance` beside it. The card kinds are wire values that may never be
// renamed, so the two names had to be decided once and correctly; this is the
// side that means sleep, obligations, you-time and social.
//
// ── Per cycle, never per calendar day ───────────────────────────────────────
//
// A wake→sleep cycle is the engine's native unit — calendar dates are viewports
// over it, which is what keeps quotas meaningful for a night-shift rhythm. So
// nothing here says "today's 24 hours", and the `date` argument selects a cycle
// rather than a midnight-to-midnight window.
//
// ── Why this command takes a dependency on @pendi/engine ────────────────────
//
// `commands/media-status.ts` records that this package does not depend on the
// engine, and declined to add it there rather than duplicate one regex. This is
// the case that is different, and the difference is not size.
//
// The picture draws `CycleNeedRow[]`, which `cycleDonutModel` produces, and
// three decisions are already inside it that a caller must not re-make: the
// axis→hue mapping falls out of budget resolution, a social target of zero is a
// valid choice RESPECTED IN SILENCE by omitting its row entirely, and measured
// sleep and logged you-time have already won over what was merely allotted.
// Rebuilding four bars here from a `QuotaReport` would draw the suppressed row
// back and break a silence somebody chose — which is a product defect, not a
// duplication one. The engine is pure and framework-agnostic, and runs
// identically on the server, on-device and here.
//
// **What that costs, stated rather than waved away.** The engine is not
// dependency-free: it declares `ical.js` and imports it at the top level of
// `ics-parse.ts`, so it loads eagerly rather than on the path that parses a
// calendar. bot-core's dist keeps the engine external, which means every bot
// embedding this SDK from npm installs and loads the engine and ical.js whether
// or not anybody ever runs `/balance`. That is a real weight to put on a
// publishable SDK for one command. It is still the right trade — the
// alternative is not "no dependency", it is four bars re-derived here and a
// suppressed row drawn back — but the trade is between a heavier install and a
// product defect, not between a dependency and nothing.

import { z } from "zod";
import { cycleDonutModel } from "@pendi/engine";
import type { BalanceDay, CycleNeedRow, OnboardingProfile } from "@pendi/types";
import { arg } from "../args";
import { CARD_KINDS, mintCard } from "../cards";
import type { BalanceCardSpec, BalanceCardTense } from "../cards";
import { copy } from "../copy";
import { defineCommand } from "../spec";
import type { CommandSpec } from "../spec";
import type { Reply } from "../replies";

const args = z.object({
  date: arg
    .date({ desc: "Which cycle (YYYY-MM-DD) — defaults to today" })
    .optional(),
});

export const balanceCommand: CommandSpec = defineCommand({
  name: "balance",
  // Names what lands, and what a picture in a chat costs, in the place a person
  // reads BEFORE they run it — an argument hint is genuinely before, in a way a
  // line inside the answer can never be.
  description: "See how your hours landed — as a picture this chat keeps",
  args,
  async handler(ctx, a): Promise<Reply> {
    const profile = await ctx.api.getProfile();
    if (!profile) {
      // Nothing to measure against. A setup state rather than a failure, and it
      // is the same state `/day` meets, so it gets the same sentence — two
      // different lines about one situation would read as two situations.
      return {
        text: copy.day.noProfile(),
        actions: [
          {
            label: copy.day.setupButton,
            style: "primary",
            url: ctx.links.appUrl,
            textFallback: `Set up Pendi: ${ctx.links.appUrl}`,
          },
        ],
      };
    }

    const today = ctx.zone.today();
    const date = a.date ?? today;
    // One day at a time: `getBalanceHistory` is a range read and a single cycle
    // is the degenerate range, which is how the app asks for one too.
    const days = await ctx.api.getBalanceHistory(date, date);
    const day = days.find((d) => d.date === date);
    if (!day) return { text: copy.balance.empty(date) };

    const rows = rowsOf(day, profile);
    // Every need in the cycle holds nothing at all — an unshaped day rather than
    // a badly shaped one, and the same open-day reading `/day` gives it.
    if (rows.length === 0 || rows.every((r) => r.value === 0)) {
      return { text: copy.balance.empty(date) };
    }

    const tense = tenseFor(date, today);
    const lines = [
      copy.balance.header(tense, copy.when.shortDay(date)),
      // The engine's own label and its own right-hand reading, both passed
      // through. A bar in the app and a line here describe one set of hours, so
      // they say it in one set of words rather than two that agree today.
      ...rows.map((r) => copy.balance.line(r.label, r.amount)),
    ];

    const spec: BalanceCardSpec = { tense, rows };
    // No `note`: the card's contract is that it never invents encouragement it
    // has no basis for, and one read of one cycle is no basis for any.
    const minted = await mintCard(ctx, CARD_KINDS.balance, spec, "hero");
    lines.push(minted.drawn ? copy.card.publishes() : copy.card.noPicture());

    return {
      text: lines.join("\n"),
      card: {
        title: copy.balance.cardTitle(copy.when.shortDay(date)),
        ...(minted.drawn ? { image: minted.image } : {}),
      },
      ...(minted.drawn ? { accent: minted.accent } : {}),
    };
  },
});

/**
 * The bars, from the engine.
 *
 * Health is deliberately not passed. `measuredSleepMin` and `measuredMovementMin`
 * come off a device's own sensors, which a bot has no reader for — and passing a
 * zero or a guess would OVERRIDE the planned figure with a fabricated
 * measurement, since reality wins over allotment by design. Absent leaves the
 * plan speaking, which is the honest answer for a surface with no sensor.
 */
function rowsOf(day: BalanceDay, profile: OnboardingProfile): CycleNeedRow[] {
  return cycleDonutModel({
    balance: day.balance,
    quota: day.quota ?? null,
    profile,
    actuals: day.actuals ?? null,
  }).needRows;
}

/**
 * How to speak about this cycle, from the READER's own date.
 *
 * Anchored on `ctx.zone.today()` rather than on anything in the data, because
 * that is the only clock that knows which day the person is living in — and
 * because the picture takes the same value, so a sentence and the image beside
 * it cannot disagree about whether a day has happened yet.
 */
function tenseFor(date: string, today: string): BalanceCardTense {
  if (date === today) return "today";
  return date < today ? "past" : "ahead";
}
