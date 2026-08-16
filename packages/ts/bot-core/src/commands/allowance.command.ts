// `/allowance` — what is left of your Pendi AI allowance.
//
// **This is the AI meter, and `/balance` beside it is the TIME side.** Both
// words mean hours in Pendi's vocabulary, which is why the meter could not have
// "balance": `DayBalance`, `BalanceDay`, `ProfileQuotas` and the Goals tab's
// Balance section all mean the same thing and none of them means this. A card
// kind is a wire value that may never be renamed, so the pair was decided once.
//
// ── One word for one thing: the bound is a LIMIT ────────────────────────────
//
// The quantity you HAVE is an allowance; the bound on it is a limit. The app
// says limit ("You've reached your Pendi AI limit for now"), the card says
// limit, and so does this. An earlier revision of the bot's own 429 line said
// "used up this stretch's chat" instead — three surfaces describing one
// quantity three ways, which teaches a reader there are three quantities. That
// line now says limit too.
//
// ── Four facts about a rolling window, and what each one removes ────────────
//
// `UsageSummary` is a token count against a budget over a SLIDING window of
// `periodDays`, and the service says outright that there is no `resetsAt`
// because usage ages off one UTC day at a time.
//
//  - **No date, no countdown, no "renews on".** There is nothing to count down
//    to. `EntitlementDTO` does carry `expiresAt` and `trialEndsAt`, and putting
//    either beside this would manufacture exactly the reset the API refuses to
//    emit.
//  - **No token counts.** Nothing in the product has ever shown a person one;
//    they render in the admin console and nowhere else. The share, and the
//    window's length, are the whole of what is said.
//  - **Running out is warm and never an upsell.** The over-budget path is a 429
//    whose own constant is documented "NEVER an upsell (upselling an
//    already-paying user is wrong)", and the limits are abuse-only. So the spent
//    state carries no alarm and no call to action — just when it frees up.
//  - **Free is not "0 left".** A free account's stored budget is 0, which makes
//    `exhausted` trivially true from minute one. Reading that as exhaustion
//    tells somebody they used up an allowance they never had, so `entitled` is
//    checked FIRST and the meter is not consulted at all when it is false.
//
// ── Why the reading is computed here as well as in the card ─────────────────
//
// The picture is an enrichment and `text` has to carry the whole answer without
// it (replies.ts's floor), so a mint that fails must still leave a complete
// sentence. `CardImageRef.alt` is the card's own words for its own picture, but
// it only exists once a mint has succeeded — which is the one case that does not
// need it. So the reading below is a second implementation, and the thing that
// keeps the two honest is that both are derived from the same `UsageSummary` and
// both take `exhausted` from the server rather than deciding it from arithmetic:
// the API gates the 429 on that field, so the picture, this sentence and the
// product agree about whether somebody is limited rather than agreeing by
// coincidence.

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
  // Says what lands and what a picture in a chat costs, in the place a person
  // reads BEFORE they run it.
  description: "See your Pendi AI allowance — as a picture this chat keeps",
  args,
  async handler(ctx): Promise<Reply> {
    const ent = await ctx.api.getEntitlement();
    const spec: AllowanceCardSpec = {
      entitled: ent.aiEntitled,
      ...(ent.usage ? { usage: ent.usage } : {}),
      // No `note`: the card supplies the line the spent state needs to stay warm
      // when the caller says nothing, and a bot has nothing warmer to add.
    };

    const lines = [words(spec)];
    const minted = await mintCard(ctx, CARD_KINDS.allowance, spec, "hero");
    lines.push(minted.drawn ? copy.card.publishes() : copy.card.noPicture());

    // The door, and only where it leads somewhere. An unentitled person is
    // shown plans; an entitled one who has spent their allowance is not sold
    // anything, because they are already paying and the thing they want is time
    // rather than a plan.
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

/**
 * The whole answer in words, for the tier that has no picture and for the mint
 * that did not answer.
 *
 * Ordered exactly as the card's own reading is, and the order is the honesty:
 * entitlement first, then whether anything is metered at all, then whether there
 * is a bound, then whether it has been reached.
 */
export function words(spec: AllowanceCardSpec): string {
  if (!spec.entitled) return copy.allowance.off();
  const u = spec.usage;
  // Nothing metered anywhere — a deployment with payments unconfigured. NOT the
  // same statement as unlimited, and it must not be said as one: nobody is
  // counting, which is different from counting with no bound.
  if (!u) return copy.allowance.unmetered();
  if (u.tokenBudget === null) return copy.allowance.uncapped();
  if (spent(u)) return copy.allowance.spent();
  return copy.allowance.left(share(u), u.periodDays);
}

/**
 * Whether the allowance is spent.
 *
 * `exhausted` is the server's own word over the same two numbers and it is what
 * the API gates the 429 on, so it leads — the arithmetic is a second opinion
 * kept only for the case where a budget of zero has not yet been flagged.
 */
function spent(u: UsageSummary): boolean {
  const budget = u.tokenBudget ?? 0;
  return u.exhausted || budget - u.tokensUsed <= 0;
}

/**
 * The share still available, as a whole number.
 *
 * **Clamped away from both ends**, exactly as the card clamps it. A remainder
 * that rounds to 0 would print "0%" at somebody who still has room, and a
 * barely-touched allowance that rounds to 100 would print "100%" at somebody who
 * has spent some — both are guarantees that are true of a number nobody would
 * ever see. Only an untouched allowance reaches 100.
 */
function share(u: UsageSummary): number {
  const budget = u.tokenBudget ?? 0;
  if (budget <= 0) return 0;
  const raw = (Math.max(0, budget - u.tokensUsed) / budget) * 100;
  if (raw >= 100) return 100;
  return Math.min(99, Math.max(1, Math.round(raw)));
}
