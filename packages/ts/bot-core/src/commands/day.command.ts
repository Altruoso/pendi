// `/day` — the plan as it stands right now.
//
// Two decisions worth stating.
//
// **`refine: false`.** The deterministic plan only: no AI copy-rewrite, no
// credits spent, and — the part that matters — an answer that is identical for
// a person with no subscription. A day is not an AI feature (AI.md: "AI is a
// feature, never a gate"), and making the bot's most-used read cost credits
// would quietly turn it into one.
//
// **`nowMin`, but only for today.** It tells the planner not to suggest
// something for a time that has already passed. Sending it for a FUTURE date
// would clip that day at the current wall clock, which is meaningless there.

import { z } from "zod";
import { arg } from "../args";
import { copy } from "../copy";
import { clockAt } from "../time";
import { defineCommand } from "../spec";
import type { CommandSpec } from "../spec";
import type { Reply } from "../replies";

const args = z.object({
  date: arg
    .date({ desc: "Which day (YYYY-MM-DD) — defaults to today" })
    .optional(),
});

export const dayCommand: CommandSpec = defineCommand({
  name: "day",
  description: "See your plan for today, or another day",
  args,
  async handler(ctx, a): Promise<Reply> {
    const profile = await ctx.api.getProfile();
    if (!profile) {
      // Nothing to plan from. This is a setup state, not a failure, so it gets
      // an invitation rather than an error.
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
    const isToday = date === today;

    const plan = await ctx.api.generateDayPlan(profile, date, {
      refine: false,
      ...(isToday && ctx.zone.nowMin() != null
        ? { nowMin: ctx.zone.nowMin() }
        : {}),
    });

    if (plan.blocks.length === 0) return { text: copy.day.empty(date) };

    // Compact "HH:MM–HH:MM  Title" lines, rendered in the PERSON's zone — the
    // block times are instants, and an instant printed in the server's zone is
    // the right moment shown as the wrong number.
    const lines = plan.blocks.map((b) => {
      const start = clockAt(b.start, ctx.zone.timezone);
      const end = clockAt(b.end, ctx.zone.timezone);
      return `${start}–${end}  ${b.title}`;
    });

    return {
      // The whole day, in words. Every block of it, and that is load-bearing:
      // the schedule is deliberately NOT card fields, because `degrade` clamps
      // rows to `cardFields` and has no overflow path for them. A fourteen-
      // block day rendered as fourteen fields loses four on any platform
      // reporting ten — which is every platform that supplies no limits. Cards
      // chain into follow-ups; fields just stop. (The rule, in full, is in
      // playlist.command.ts.)
      text: [copy.day.header(date), ...lines].join("\n"),
      // A heading, and the encouraging line — the one thing here the words
      // above don't carry, which is also why the card cannot simply be dropped.
      //
      // This is not an empty box. The schedule lives in `text`, and a rich
      // adapter folds that text into THIS card's description, so what a person
      // sees is a titled card with their day inside it. `fields` stays empty
      // deliberately: `degrade` clamps rows to `cardFields` and has no overflow
      // path for them, so the same schedule as fields would be truncated on a
      // long day — and, once the text is folded in, printed twice besides.
      card: {
        title: copy.day.header(date),
        ...(plan.intro ? { subtitle: plan.intro } : {}),
      },
    };
  },
});
