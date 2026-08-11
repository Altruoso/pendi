// A picture Pendi drew for someone, and the capability that reaches it.
//
// A card image is referenced by URL, never uploaded — the bot asked for Embed
// Links and explicitly not Attach Files, and every existing installer is on that
// grant. So something has to serve the bytes, and this is the record that says
// what to draw and who is allowed to see it.
//
// **The record id IS the capability.** It is a high-entropy token from a
// CSPRNG, and nothing about it derives from a user id, a tracker id or a
// timestamp — so the URL cannot be guessed, walked, or reversed into who it
// belongs to. That is the whole access-control story: possession of the link is
// the authorization, because an image proxy fetching an embed carries no session
// and can never present one.
//
// See docs/CARD_IMAGES.md for the serving contract and its honest limit (an
// image proxy's cached copy outlives any expiry we set).

import { z } from "zod";
import { AppearancePrefs } from "./appearance.js";

/**
 * Which card to draw.
 *
 * A free string, deliberately, rather than an enum in this file. The card
 * registry lives in `@pendi/card-images` so that adding a card is a new FILE
 * plus one line in that package's registry; pulling the value set up here would
 * make every new card a change to shared types as well, which is the second
 * shared-file edit the registry exists to avoid. Adding a card stays a new
 * VALUE, which is what the agnostic-shapes rule actually asks for.
 *
 * It is a WIRE value — it appears in served URLs and in cache keys — so a kind
 * may be added but never renamed. The renderer validates it against the
 * registry at the boundary; a row naming a kind nobody serves is a 404, not a
 * crash.
 */
export const CardImageKind = z.string().min(1).max(64);
export type CardImageKind = z.infer<typeof CardImageKind>;

/**
 * One minted card image.
 *
 * **A snapshot, not a live window.** `spec` holds what was rendered, not a
 * query that would re-run. Leaving a circle does not retract a card already
 * minted — but an old link can never surface anything NEW either, which a
 * re-querying URL absolutely could. That trade is deliberate and it is the safer
 * half.
 *
 * `appearance` is snapshotted for the same reason and one more: the picture is
 * drawn in the viewer's theme, so a person who changes theme should get a new
 * card rather than have every link they ever shared silently repaint.
 */
export const CardImage = z.object({
  /** The capability token; also the record id. */
  id: z.string().min(1),
  /**
   * Who this was minted for and by.
   *
   * A top-level scalar, and the column the purge deletes by. A user-owned row
   * that could only be reached through a parent would leak every orphan the day
   * a parent went missing, permanently.
   */
  user: z.string().min(1),
  kind: CardImageKind,
  /**
   * The card's own spec, opaque here.
   *
   * `unknown` rather than a union of every card's spec: this file would
   * otherwise have to name each card, and two tracks adding two cards would
   * conflict on the same declaration. The renderer parses it against the
   * definition `kind` selects.
   */
  spec: z.unknown(),
  /** The viewer's appearance at mint time. */
  appearance: AppearancePrefs,
  createdAt: z.iso.datetime(),
  /** After this, the endpoint answers 404 and the sweeper may delete the row. */
  expiresAt: z.iso.datetime(),
});
export type CardImage = z.infer<typeof CardImage>;

/**
 * Mint a card image.
 *
 * No `id`, no `user`, no `createdAt`: the token must come from the server's
 * CSPRNG or it is not a capability, and the owner is whoever is authenticated.
 * A client that could name either could mint a link to someone else's picture.
 */
export const CreateCardImageRequest = z.object({
  kind: CardImageKind,
  spec: z.unknown(),
  appearance: AppearancePrefs,
  /**
   * How long the link should live, in seconds. Bounded at both ends: under a
   * minute is not long enough for an image proxy to fetch it, and a week is
   * already longer than any card stays accurate.
   */
  ttlSeconds: z
    .number()
    .int()
    .min(60)
    .max(60 * 60 * 24 * 7)
    .default(60 * 60 * 24),
});
export type CreateCardImageRequest = z.infer<typeof CreateCardImageRequest>;

/** What a caller gets back: where the picture lives and what it says. */
export const CardImageRef = z.object({
  id: z.string().min(1),
  url: z.string().min(1),
  /** The words the picture says — bot-core's floor is that they stand alone. */
  alt: z.string().min(1),
  expiresAt: z.iso.datetime(),
});
export type CardImageRef = z.infer<typeof CardImageRef>;
