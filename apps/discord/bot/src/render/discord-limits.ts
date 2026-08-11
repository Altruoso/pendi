// Discord's numbers, in one file.
//
// Every limit this adapter has to respect is here rather than inline at the
// place it happens to bite, for one reason: they are not OUR numbers. They
// belong to a platform that changes them, and a constant repeated in four files
// is a constant that gets updated in three.
//
// ── Where the structural caps come from ────────────────────────────────────
// `@pendi/bot-core` owns the ones that decide what can be DRAWN AT ALL — the
// action-id budget, the select-option cap, the card-field cap, the form-field
// cap, the label and description lengths — and exports them as `DISCORD_LIMITS`
// on `PlatformLimits`. They travel to the core on `ReplyCapabilities.limits`,
// which `capabilitiesFor` (render/renderer.ts) supplies and which `degrade`
// clamps to. Re-typing any of those numbers here would create a second source
// for a value the core is already reading from the first, so this file DERIVES
// from theirs and adds only what the core has no concept of.
//
// **Omitting `limits` is not neutral.** The core falls back to
// `CONSERVATIVE_LIMITS` — a deliberately cramped floor for a caller with no
// platform in hand — so an adapter that forgets silently draws ten select rows
// where twenty-five fit. Passing them is the whole point of the contract.
//
// Note that two limits Discord happens to set to the same value are NOT the
// same limit. A select menu's row cap and a slash command's argument cap are
// both 25 today and answer to different parts of the API, so they keep separate
// names — collapsing them is how a change to one silently moves the other.

import { DISCORD_LIMITS as CORE_DISCORD_LIMITS } from '@pendi/bot-core';

/** Re-exported under the name the rest of this app already uses. One source. */
export { DISCORD_LIMITS as PLATFORM_LIMITS } from '@pendi/bot-core';

/**
 * Adapter-side structural caps: the ones the core does not model.
 *
 * `customId` is the interesting one. The core budgets 96 characters so an
 * adapter can prefix its own routing onto an id it did not generate; this
 * adapter needs no prefix, so the real ceiling here is Discord's own 100. The
 * core's number is what gets PASSED to the encoder (it is the portable one);
 * this is what the final guard checks against.
 */
export const DISCORD_LIMITS = {
  /** Characters in a component or modal `custom_id` — Discord's true maximum. */
  customId: 100,
  /** A select option's label, and the ceiling for its description. Derived, so
   *  the value the renderer clamps to is the value the core folds to. */
  optionLabel: CORE_DISCORD_LIMITS.labelChars,
  optionDescription: CORE_DISCORD_LIMITS.descriptionChars,
} as const;

/** Text caps — how much of a string survives being drawn. Clamped rather than
 *  refused: a clipped title is still a card, a rejected payload is nothing.
 *  These are Discord's alone; the core has no opinion about an embed. */
export const DISCORD_TEXT_LIMITS = {
  message: 2000,
  embedTitle: 256,
  embedDescription: 4096,
  fieldName: 256,
  fieldValue: 1024,
  /** An embed's footer — where "Page 2 of 5" goes, drawn small and grey. */
  footerText: 2048,
  /**
   * Every character of every embed on ONE message, summed.
   *
   * The odd one out: a ceiling on the whole message rather than on any string
   * in it, so no per-field clamp can enforce it and nothing noticed it while a
   * message carried a single embed. Discord rejects the message outright when
   * it is exceeded — the person sees nothing at all, which is the failure this
   * file's header says never to trade a clipped string for.
   */
  embedTotal: 6000,
  /** Derived: the core folds a button's label to this, so drawing it any wider
   *  would clip a string the core already considered final. */
  buttonLabel: CORE_DISCORD_LIMITS.labelChars,
  selectPlaceholder: 150,
  modalTitle: 45,
  inputLabel: 45,
  inputPlaceholder: 100,
} as const;

/** Layout caps — how many components fit on one message, and how big a command
 *  declaration may be. Registration and rendering, kept apart. */
export const DISCORD_LAYOUT = {
  actionRows: 5,
  buttonsPerRow: 5,
  /**
   * How long a card row can be and still read as a column.
   *
   * Discord lays `inline` fields three to a line, so each one gets roughly a
   * third of the embed's width; past about this many characters the value wraps
   * and the three columns stop lining up. Not a ceiling Discord enforces — it
   * is the point where side-by-side stops being an improvement, which is a
   * layout fact about the same vendor and belongs beside the rest of them.
   *
   * Safe to tune for layout: an instant is recognised by identity rather than
   * by length (see `toField`), so moving this number cannot silently decide
   * anything about timestamps.
   */
  inlineFieldChars: 24,
  /** Arguments one slash command (or one of its subcommands) may declare, and
   *  choices one argument may offer. Registration, never rendering. */
  commandOptions: 25,
  commandChoices: 25,
  /** A command or option name, and the ceiling on its description. */
  commandNameLength: 32,
  commandDescriptionLength: 100,
} as const;
