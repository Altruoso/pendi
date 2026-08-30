// `/allowance` — what is left of your Pendi AI allowance. **This is the AI
// meter; `/balance` beside it is the TIME side**, which is why the meter could
// not have "balance" (docs/BOT.md § "How the bot sounds" for the naming rule,
// and cards.ts for why a wire value may never be renamed).
//
// **`UsageSummary` is a token count against a budget over a SLIDING window**,
// and the service says outright there is no `resetsAt`, because usage ages off
// one UTC day at a time. Four things follow:
//
//  - **No date, no countdown, no "renews on"** — there is nothing to count down
//    to, and `EntitlementDTO`'s `expiresAt` beside this would manufacture
//    exactly the reset the API refuses to emit.
//  - **No token counts.** The share and the window's length are the whole of
//    what is said.
//  - **Running out is warm and never an upsell.** The limits are abuse-only,
//    and the person is already paying.
//  - **Free is not "0 left".** A free account's stored budget is 0, which makes
//    `exhausted` trivially true from minute one, so `entitled` is checked FIRST
//    and the meter is not consulted at all when it is false.
//
// **The reading below is a second implementation of the card's**, because the
// picture is an enrichment and `text` has to carry the whole answer without it.
// What keeps the two honest is that both derive from the same `UsageSummary`
// and both take `exhausted` from the SERVER rather than from arithmetic — the
// same field the API gates the 429 on.

import { z } from "zod";
import type { UsageSummary } from "@pendi/types";
import { CARD_KINDS, mintCard } from "../cards";
import type { AllowanceCardSpec } from "../cards";
import { copy } from "../copy";
import { defineCommand } from "../spec";
import type { CommandSpec } from "../spec";
import type { BotButton, Reply } from "../replies";

const args = z.object({});

export const allowanceCommand: CommandSpec = defineCommand({
  name: "allowance",
  description: "See your Pendi AI allowance, as a picture",
  args,
  async handler(ctx): Promise<Reply> {
    const ent = await ctx.api.getEntitlement();
    ctx.log.info("allowance read", {
      entitled: ent.aiEntitled,
      metered: Boolean(ent.usage),
    });
    const spec: AllowanceCardSpec = {
      entitled: ent.aiEntitled,
      ...(ent.usage ? { usage: ent.usage } : {}),
      // No `note`: the card supplies the line the spent state needs, and a bot
      // has nothing warmer to add.
    };

    const lines = [words(spec)];
    const minted = await mintCard(ctx, CARD_KINDS.allowance, spec, "hero");
    ctx.log.info("allowance card", { drawn: minted.drawn });
    if (!minted.drawn) lines.push(copy.card.noPicture());

    // The door, and only where it leads somewhere: an entitled person who has
    // spent their allowance is not sold anything, because what they want is
    // time rather than a plan.
    const actions: BotButton[] = ent.aiEntitled
      ? []
      : [
          {
            label: copy.allowance.upgradeButton,
            style: "primary",
            url: ctx.links.upgradeUrl,
            textFallback: `See plans: ${ctx.links.upgradeUrl}`,
          },
        ];

    return {
      text: lines.join("\n"),
      card: {
        title: copy.allowance.cardTitle(),
        ...(minted.drawn ? { image: minted.image } : {}),
      },
      ...(actions.length > 0 ? { actions } : {}),
      ...(minted.drawn ? { accent: minted.accent } : {}),
    };
  },
});

/** The whole answer in words, for the tier that has no picture and the mint
 *  that did not answer. **The ORDER is the honesty**, and it is the card's own:
 *  entitlement, then whether anything is metered, then whether there is a
 *  bound, then whether it has been reached. */
export function words(spec: AllowanceCardSpec): string {
  if (!spec.entitled) return copy.allowance.off();
  const u = spec.usage;
  // Nothing metered anywhere. NOT the same statement as unlimited: nobody is
  // counting, which differs from counting with no bound.
  if (!u) return copy.allowance.unmetered();
  if (u.tokenBudget === null) return copy.allowance.uncapped();
  if (spent(u)) return copy.allowance.spent();
  return copy.allowance.left(share(u), u.periodDays);
}

/** Whether the allowance is spent. `exhausted` is the SERVER's own word and
 *  what the API gates the 429 on, so it leads; the arithmetic is a second
 *  opinion for a budget of zero not yet flagged. */
function spent(u: UsageSummary): boolean {
  const budget = u.tokenBudget ?? 0;
  return u.exhausted || budget - u.tokensUsed <= 0;
}

/** The share still available. **Clamped away from BOTH ends**, exactly as the
 *  card clamps it: a remainder rounding to 0 prints "0%" at somebody who still
 *  has room, and one rounding to 100 prints "100%" at somebody who has spent
 *  some. Only an untouched allowance reaches 100. */
function share(u: UsageSummary): number {
  const budget = u.tokenBudget ?? 0;
  if (budget <= 0) return 0;
  const raw = (Math.max(0, budget - u.tokensUsed) / budget) * 100;
  if (raw >= 100) return 100;
  return Math.min(99, Math.max(1, Math.round(raw)));
}
