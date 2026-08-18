// The numbers that belong to a platform, in the one file allowed to know them.
//
// Every cap in this package started life as a Discord limit: 100 characters of
// `custom_id`, 25 options in a select, 25 fields on an embed, 5 inputs in a
// modal, 80 characters of button label. Those are facts about ONE vendor, and
// scattering them through `degrade` and nine command files made the "agnostic"
// core quietly Discord-shaped — a Matrix adapter would have inherited a
// stranger's arithmetic.
//
// So they live here, named for whose they are, and travel on
// {@link ReplyCapabilities}. An adapter supplies its own; the Discord adapter
// passes `DISCORD_LIMITS`. Nothing downstream reads a literal.

/**
 * How much of each thing one platform will accept.
 *
 * Every field is a hard ceiling, not a suggestion: `degrade` clamps to these at
 * render time, so a reply that exceeds one is trimmed rather than rejected by
 * the platform.
 */
export interface PlatformLimits {
  /** Characters in a button's opaque id. */
  actionIdChars: number;
  /**
   * Buttons on one message — the RAW platform maximum, considered alone.
   *
   * Discord's is 25: five action rows of five. It is NOT five; five is a
   * per-ROW figure, and the core has no concept of rows — how buttons are
   * arranged is a rendering detail only the adapter sees.
   *
   * This is the FALLBACK for `ReplyCapabilities.maxButtons`, which is what
   * `degrade` actually clamps to. An adapter that has done composition
   * reasoning — a select occupies one of the five rows, so only twenty buttons
   * fit beside one — puts that number in `maxButtons` and leaves this as the
   * platform's honest ceiling.
   */
  buttons: number;
  /** Options in one select menu. */
  choiceOptions: number;
  /**
   * Cards on one message.
   *
   * A list of tracked titles is one card per title, so this is the ceiling on
   * how many rows one message can carry before the rest has to go somewhere.
   * `degrade` moves the remainder into `followUps` rather than dropping it —
   * but a handler that expects to exceed this wants `paging`, not overflow, or
   * its per-card buttons end up on a different message from their cards.
   *
   * Discord's is 10: embeds per message.
   */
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

/**
 * Discord's limits, as of the current API.
 *
 * `actionIdChars` is 96 rather than Discord's true 100: the four spare
 * characters let an adapter prefix its own routing onto an id we generated
 * without silently overflowing.
 */
export const DISCORD_LIMITS: PlatformLimits = {
  actionIdChars: 96,
  // Five action rows of five. A message carrying a select menu has one fewer
  // row for buttons, but that subtraction is the adapter's to make in
  // `maxButtons` — see the field's doc. This stays the raw ceiling.
  buttons: 25,
  choiceOptions: 25,
  // Embeds per message.
  cards: 10,
  cardFields: 25,
  formFields: 5,
  labelChars: 80,
  descriptionChars: 100,
};

/**
 * A conservative floor for a caller that has no platform in hand.
 *
 * Used only as the default budget of {@link encodeAction}, whose signature
 * predates this file and stays sync. It is deliberately the SMALLEST of the
 * limits we know rather than the most generous: an id that fits here fits
 * everywhere, so a caller that never passes caps still produces something
 * portable. An adapter should pass its own.
 */
export const CONSERVATIVE_LIMITS: PlatformLimits = {
  actionIdChars: 64,
  buttons: 3,
  choiceOptions: 10,
  // One. A platform that draws cards at all draws one, and a caller with no
  // platform in hand that gets one card everywhere is right; one that assumes
  // ten and gets a single message with nine rows missing is not.
  cards: 1,
  cardFields: 10,
  formFields: 5,
  labelChars: 40,
  descriptionChars: 60,
};

/**
 * Read one limit defensively.
 *
 * A limit arrives from an adapter, which is to say from outside this package,
 * which is to say it can be `undefined`, `0`, `-1`, `2.5` or `NaN`. Every one of
 * those has bitten something: `0` sent `degrade` into an infinite loop that
 * exhausted the heap in six seconds, because slicing a list into chunks of zero
 * never shortens it.
 *
 * So nothing reads a limit directly. `floor` is the smallest value that keeps
 * the consuming loop making progress — usually 1, and 0 only where "none" is a
 * meaningful answer the caller handles explicitly.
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
