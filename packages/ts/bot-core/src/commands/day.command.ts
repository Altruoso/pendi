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
    const spans = plan.blocks.map((b) => ({
      when: `${clockAt(b.start, ctx.zone.timezone)}–${clockAt(b.end, ctx.zone.timezone)}`,
      title: b.title,
    }));

    return {
      // The whole day in words, every block of it. That matters more here than
      // anywhere else in the package: the card's rows are clamped to the
      // platform's `cardFields`, so on a surface that reports ten a fourteen-
      // block day would lose four of them — and this line is what makes that
      // clamp a cosmetic one rather than four appointments quietly missing.
      text: [
        copy.day.header(date),
        ...spans.map((s) => `${s.when}  ${s.title}`),
      ].join("\n"),
      card: {
        title: copy.day.header(date),
        ...(plan.intro ? { subtitle: plan.intro } : {}),
        // The schedule IS the card. It used to carry the title and the intro
        // and stop there, which made it a decorated repeat of the first line
        // while the day itself sat underneath as raw text.
        fields: spans.map((s) => ({ label: s.when, value: s.title })),
      },
    };
  },
});
