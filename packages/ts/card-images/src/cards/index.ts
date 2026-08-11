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

import { progressCard } from "./progress.js";

export { type ProgressCardSpec, progressCard } from "./progress.js";

export const CARD_DEFINITIONS = {
  progress: progressCard,
} as const;

/** The name of a card, as it appears in a URL and a cache key. */
export type CardKind = keyof typeof CARD_DEFINITIONS;
