// A picture Pendi drew for someone, and the capability that reaches it. A card
// image is referenced by URL rather than uploaded, so something has to serve the
// bytes, and this is the record saying what to draw and who may see it.
//
// **The record id IS the capability**: a high-entropy CSPRNG token deriving from
// no user id, tracker id or timestamp, so the URL cannot be guessed, walked, or
// reversed into who it belongs to. That is the whole access-control story —
// possession of the link is the authorization, because an image proxy fetching
// an embed carries no session and can never present one.
//
// docs/CARD_IMAGES.md holds the serving contract and its honest limit: a proxy's
// cached copy outlives any expiry set here.

import { z } from "zod";
import { AppearancePrefs } from "./appearance.js";

/**
 * Which card to draw. A free string DELIBERATELY, not an enum: the registry
 * lives in `@pendi/card-images`, so adding a card touches that package alone
 * rather than shared types as well.
 *
 * It is a WIRE value, appearing in served URLs and cache keys, so a kind may be
 * added but never renamed. The renderer validates it against the registry, and a
 * row naming a kind nobody serves is a 404 rather than a crash.
 */
export const CardImageKind = z.string().min(1).max(64);
export type CardImageKind = z.infer<typeof CardImageKind>;

/**
 * One minted card image.
 *
 * **A snapshot, not a live window.** `spec` holds what was rendered, not a query
 * that would re-run — so leaving a circle does not retract a card already
 * minted, but an old link can never surface anything NEW either. `appearance` is
 * snapshotted for the same reason, and because a theme change should mint a new
 * card rather than repaint every link the person ever shared.
 */
export const CardImage = z.object({
  /** The capability token, and the record id. */
  id: z.string().min(1),
  /** A top-level scalar, and the column the purge deletes by. */
  user: z.string().min(1),
  kind: CardImageKind,
  /** Opaque here: naming every card's spec in a union would put two tracks
   *  adding two cards on the same declaration. The renderer parses it against
   *  the definition `kind` selects. */
  spec: z.unknown(),
  /** The viewer's appearance at mint time. */
  appearance: AppearancePrefs,
  createdAt: z.iso.datetime(),
  /** After this, the endpoint answers 404 and the sweeper may delete the row. */
  expiresAt: z.iso.datetime(),
});
export type CardImage = z.infer<typeof CardImage>;

/**
 * Mint a card image. No `id`, no `user`: the token must come from the server's
 * CSPRNG or it is not a capability, and a client able to name either could mint
 * a link to someone else's picture.
 */
export const CreateCardImageRequest = z.object({
  kind: CardImageKind,
  spec: z.unknown(),
  appearance: AppearancePrefs,
  /** Seconds. The floor is what an image proxy needs to fetch at all; the
   *  ceiling is longer than any card stays accurate. */
  ttlSeconds: z
    .number()
    .int()
    .min(60)
    .max(60 * 60 * 24 * 7)
    .default(60 * 60 * 24),
});
export type CreateCardImageRequest = z.infer<typeof CreateCardImageRequest>;

export const CardImageRef = z.object({
  id: z.string().min(1),
  url: z.string().min(1),
  /** Must stand alone: a client that cannot render the image shows only this. */
  alt: z.string().min(1),
  expiresAt: z.iso.datetime(),
});
export type CardImageRef = z.infer<typeof CardImageRef>;
