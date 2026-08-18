// Every card this package can draw, keyed by the name a URL carries.
//
// A card is its own file exporting a `CardDefinition`, and this registry is the
// ONE line a new card adds to shared territory. That is deliberate: a
// discriminated union of specs would put every card in the same declaration and
// make two tracks building two cards conflict on it, which is exactly the
// merge the territory split exists to avoid.
//
// `kind` is a wire value — it appears in a served URL and in every cache key —
// so it may be added to but never renamed.

import { allowanceCard } from "./allowance.js";
import { balanceCard } from "./balance.js";
import { progressCard } from "./progress.js";
import { watchingCard } from "./watching.js";

export { type AllowanceCardSpec, allowanceCard } from "./allowance.js";
export {
  type BalanceCardSpec,
  type BalanceCardTense,
  balanceCard,
} from "./balance.js";
export { type ProgressCardSpec, progressCard } from "./progress.js";
export {
  type WatchingCardPerson,
  type WatchingCardPoint,
  type WatchingCardSpec,
  watchingCard,
} from "./watching.js";

export const CARD_DEFINITIONS = {
  progress: progressCard,
  // `balance` is the TIME balance (ProfileQuotas / QuotaReport / the Goals tab's
  // Balance section); `allowance` is the AI meter. Both words mean TIME in this
  // product's vocabulary, which is why the meter is not called balance — and a
  // kind may be added to but never renamed.
  balance: balanceCard,
  allowance: allowanceCard,
  watching: watchingCard,
} as const;

/** The name of a card, as it appears in a URL and a cache key. */
export type CardKind = keyof typeof CARD_DEFINITIONS;
