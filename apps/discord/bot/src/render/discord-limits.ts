// Discord's numbers, in one file.
//
// Every limit this adapter has to respect is here rather than inline at the
// place it happens to bite, for one reason: they are not OUR numbers. They
// belong to a platform that changes them, and a constant repeated in four files
// is a constant that gets updated in three.
//
// ── Incoming contract (@pendi/bot-core, Track B) ───────────────────────────
// The core currently hard-codes the STRUCTURAL half of these limits — the
// custom-id budget, the select-option cap, the card-field cap, the form-field
// cap and the label length — inside `degrade`, and is moving them onto
// `ReplyCapabilities` as values the ADAPTER supplies, alongside exported
// `DISCORD_*` defaults. Three of them (select options, card fields, form
// fields) therefore have no entry below: nothing in this app spells them today,
// because `degrade` is the only thing that acts on them. When the contract
// lands they arrive here, `capabilitiesFor` (render/renderer.ts) starts passing
// them through, and that is the whole change — this file plus one caps object,
// and no other module, because no other module spells a Discord number.
//
// Note that two limits Discord happens to set to the same value are NOT the
// same limit. A select menu's row cap and a slash command's argument cap are
// both 25 today and answer to different parts of the API, so they keep separate
// names — collapsing them is how a change to one silently moves the other.

/**
 * Structural caps — what can be drawn at all.
 *
 * These are the ones the incoming `ReplyCapabilities` contract covers, and the
 * ones this app actually uses today.
 */
export const DISCORD_LIMITS = {
  /** Characters in a component or modal `custom_id`. The core budgets 96 to
   *  leave an adapter room for its own routing prefix; this one needs none. */
  customId: 100,
  /** A select option's label, and the ceiling for its description. */
  optionLabel: 100,
} as const;

/** Text caps — how much of a string survives being drawn. Clamped rather than
 *  refused: a clipped title is still a card, a rejected payload is nothing. */
export const DISCORD_TEXT_LIMITS = {
  message: 2000,
  embedTitle: 256,
  embedDescription: 4096,
  fieldName: 256,
  fieldValue: 1024,
  buttonLabel: 80,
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
  /** Arguments one slash command (or one of its subcommands) may declare, and
   *  choices one argument may offer. Registration, never rendering. */
  commandOptions: 25,
  commandChoices: 25,
  /** A command or option name, and the ceiling on its description. */
  commandNameLength: 32,
  commandDescriptionLength: 100,
} as const;
