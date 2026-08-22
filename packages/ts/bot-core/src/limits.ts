// The numbers that belong to a platform, in the one file allowed to know them.
// Every cap here is a fact about ONE vendor, so they are named for whose they
// are and travel on `ReplyCapabilities` — an adapter supplies its own, and
// **nothing downstream reads a literal.** Scattered instead, they make an
// "agnostic" core quietly Discord-shaped, and the next adapter inherits a
// stranger's arithmetic.

/** How much of each thing one platform will accept. Every field is a hard
 *  ceiling: `degrade` clamps to these at render time, so a reply that exceeds
 *  one is trimmed rather than rejected by the platform. */
export interface PlatformLimits {
  /** Characters in a button's opaque id. */
  actionIdChars: number;
  /** Buttons on one message — the RAW platform maximum, considered alone.
   *  Discord's is 25 (five rows of five) and NOT five: five is a per-ROW
   *  figure, and the core has no concept of rows. This is the FALLBACK for
   *  `ReplyCapabilities.maxButtons`, which is what `degrade` clamps to and
   *  where an adapter's composition reasoning goes. */
  buttons: number;
  /** Options in one select menu. */
  choiceOptions: number;
  /** Cards on one message — the ceiling on how many rows one message carries.
   *  `degrade` moves the remainder into `followUps` rather than dropping it,
   *  **but a handler expecting to exceed this wants `paging`**, or its per-card
   *  buttons end up on a different message from their cards. */
  cards: number;
  /** Rows on one card. */
  cardFields: number;
  /** Inputs in one form. */
  formFields: number;
  /** Characters in a button or option label. */
  labelChars: number;
  /** Characters in an option's secondary description line. */
  descriptionChars: number;
}

/** Discord's limits, as of the current API. `actionIdChars` is 96 rather than
 *  Discord's true 100: the four spare characters let an adapter prefix its own
 *  routing onto a generated id without silently overflowing. */
export const DISCORD_LIMITS: PlatformLimits = {
  actionIdChars: 96,
  // Five action rows of five. The select-menu subtraction is the adapter's to
  // make in `maxButtons`; this stays the raw ceiling.
  buttons: 25,
  choiceOptions: 25,
  // Embeds per message.
  cards: 10,
  cardFields: 25,
  formFields: 5,
  labelChars: 80,
  descriptionChars: 100,
};

/** A conservative floor for a caller with no platform in hand — the default
 *  budget of `encodeAction`, whose signature stays sync. Deliberately the
 *  SMALLEST of the limits we know: an id that fits here fits everywhere. */
export const CONSERVATIVE_LIMITS: PlatformLimits = {
  actionIdChars: 64,
  buttons: 3,
  choiceOptions: 10,
  // A platform that draws cards at all draws one. A caller assuming ten gets a
  // single message with nine rows missing.
  cards: 1,
  cardFields: 10,
  formFields: 5,
  labelChars: 40,
  descriptionChars: 60,
};

/**
 * Read one limit defensively. A limit arrives from an adapter, so it can be
 * `undefined`, `0`, `-1`, `2.5` or `NaN` — and `0` sends `degrade` into an
 * infinite loop that exhausts the heap in six seconds, because slicing a list
 * into chunks of zero never shortens it.
 *
 * **So nothing reads a limit directly.** `floor` is the smallest value that
 * keeps the consuming loop making progress — usually 1, and 0 only where "none"
 * is an answer the caller handles explicitly.
 */
export function limit(
  value: number | undefined,
  fallback: number,
  floor = 1,
): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return Math.max(floor, Math.floor(fallback));
  return Math.max(floor, Math.floor(n));
}
