// Turning an action into a Discord `custom_id`.
//
// This file is deliberately four lines of logic. The interesting decisions —
// the wire format, its version, the 96-character budget, the spill to a stored
// nonce when a payload will not fit — all live in `@pendi/bot-core`'s codec,
// where every adapter gets them for free. An adapter that invented its own
// encoding would be an adapter whose buttons stop working on the day the core's
// format changes, without the version check that exists to notice.
//
// What the adapter DOES own is Discord's own limit, which is the one number the
// core cannot know: 100 characters. The core budgets 96 to leave an adapter
// room to prefix its routing; this bot needs no prefix, so the check here is a
// guard rather than a policy, and it fails loudly because the alternative is a
// 400 that rejects the whole message and shows the person nothing.

import {
  encodeActionRef,
  type BotAction,
  type PendingActionStore,
} from '@pendi/bot-core';
import { DISCORD_LIMITS, PLATFORM_LIMITS } from './discord-limits';

/** Discord's maximum `custom_id` length, for components and modals alike. */
export const DISCORD_CUSTOM_ID_LIMIT = DISCORD_LIMITS.customId;

/**
 * The custom id for one action, spilling to the pending store when the payload
 * is too big to carry inline.
 *
 * The store is passed in rather than reached for: it is the same store the
 * runtime was built with, so a nonce minted here is one the runtime's dispatch
 * can resolve.
 */
export async function customIdFor(
  action: BotAction,
  store: PendingActionStore,
): Promise<string> {
  // The budget is passed explicitly rather than left to the encoder's default.
  // The default is deliberately conservative — it is what a caller holding no
  // platform gets — and this caller holds one, so it says so. Passing the
  // CORE's Discord number (96) rather than the true ceiling (100) is on
  // purpose: the four spare characters are the core's allowance for an adapter
  // routing prefix, and spending them here would leave nothing for the guard
  // below to catch.
  const id = await encodeActionRef(
    action,
    store,
    PLATFORM_LIMITS.actionIdChars,
  );
  if (id.length > DISCORD_CUSTOM_ID_LIMIT) {
    // Unreachable while the core's budget stays under Discord's: a `ref` is a
    // fixed-size envelope, so the spill path always fits. If it ever does fire,
    // the core's budget and this limit have drifted apart and both should move
    // together.
    throw new RangeError(
      `Action id is ${id.length} chars, over Discord's ${DISCORD_CUSTOM_ID_LIMIT}`,
    );
  }
  return id;
}

/**
 * The `custom_id` on a select MENU, as opposed to the ones on its options.
 *
 * A Discord select carries one id for the component and one value per row; the
 * routing lives in the values, because that is where the core put the actions.
 * The component's own id is therefore a marker and never decoded — routing on
 * it would decode this constant, find nothing, and answer "that button is from
 * an older Pendi" to a menu the person is looking at right now.
 */
export const CHOICE_MENU_ID = 'pendi.choice';
