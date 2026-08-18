import { respond } from "../commands/hangout.command";
import type { ActionSpec } from "../spec";

/**
 * Answering a plan — "I'm in" and "Can't make it" both arrive here.
 *
 * No re-read before the write, and that is a considered exception rather than
 * an oversight: an RSVP is idempotent, so a button pressed twice from a message
 * somebody scrolled back to leaves one row saying one thing. The delta writes in
 * this package re-read because pressing `+1` twice logs two; pressing "I'm in"
 * twice is still one yes.
 */
export const hangoutRsvpAction: ActionSpec<"hangout.rsvp"> = {
  kind: "hangout.rsvp",
  run: (ctx, action) => respond(ctx, action.hangoutId, action.going),
};
