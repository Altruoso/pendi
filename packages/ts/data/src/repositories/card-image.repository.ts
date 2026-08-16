// The row behind a card image URL — and the reason that URL is safe to hand out.
//
// **The record id IS the capability.** It is a 128-bit CSPRNG token minted by
// the API and derived from nothing: not from the user, not from the kind, not
// from the clock. That is the entire access-control story for the bytes,
// because the surfaces that fetch a card (an image proxy resolving a Discord
// embed) carry no session and can never present one. See docs/CARD_IMAGES.md
// §"The privacy story" and the doc comments on `CardImage` in `@pendi/types`.
//
// Two consequences shape this file:
//
//  - **Nothing here mints an id.** The token comes from the API's CSPRNG and is
//    handed in. A repository that generated it would put the one security-
//    critical value in the layer least able to say where its randomness came
//    from, and `create()` on the base class would let SurrealDB pick a
//    sequential-ish id, which is precisely the walkable identifier the scheme
//    refuses.
//  - **A lookup is by id ALONE, with no user predicate**, because the reader has
//    no identity to filter by. Expiry is enforced by the caller at the endpoint
//    rather than in the query, so that "expired" and "unknown" can be answered
//    identically — a query that filtered on `expiresAt` would still be correct,
//    but it would hide from the endpoint the one distinction it must
//    deliberately refuse to leak.

import { BaseRepository } from "../base.repository";

/**
 * One minted card image, as stored.
 *
 * Mirrors `CardImage` in `@pendi/types`, which is the parsed shape; this is the
 * row. `spec` stays `unknown` for the reason that type gives: naming every
 * card's spec here would put all of them in one declaration, and two tracks
 * adding two cards would conflict on it.
 */
export interface CardImageRow {
  /** The capability token, and the record id. 32 lowercase hex characters. */
  id: string;
  /** Owner — a top-level scalar, and the column the purge deletes by. */
  user: string;
  kind: string;
  spec: unknown;
  /** The viewer's appearance at mint time, snapshotted so an old link cannot
   *  silently repaint when they change theme. */
  appearance: unknown;
  createdAt: string;
  expiresAt: string;
}

export class CardImageRepository extends BaseRepository {
  protected tableName = "card_image";

  /**
   * Store a freshly minted card.
   *
   * `CREATE`, not `UPSERT`: the id is a CSPRNG token, so a collision is not a
   * re-mint to absorb but an event that should fail loudly. Overwriting on
   * collision would let a caller who guessed a live token replace somebody
   * else's picture.
   */
  async mint(row: CardImageRow): Promise<void> {
    await this.db.query(
      `CREATE type::record('card_image', $id) CONTENT $data;`,
      { id: row.id, data: row },
    );
  }

  /**
   * Fetch by capability token.
   *
   * Returns the row whether or not it has expired — see the file header. The
   * endpoint decides, so that an expired card and an id that never existed can
   * be answered by the same code path with the same words.
   */
  async byId(id: string): Promise<CardImageRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT meta::id(id) AS id, user, kind, spec, appearance, createdAt, expiresAt
         FROM type::record('card_image', $id);`,
      { id },
    );
    return (this.plain(rows?.[0]) as CardImageRow | null) ?? null;
  }

  /**
   * Drop rows whose expiry has passed.
   *
   * Housekeeping only — it reclaims storage and is NOT what stops an expired
   * card being served. The endpoint compares `expiresAt` on every request, so a
   * sweeper that never ran would cost disk and change no answer. Indexed on
   * `expiresAt` (`card_image_expires`).
   */
  async deleteExpired(nowIso: string): Promise<void> {
    await this.db.query(`DELETE card_image WHERE expiresAt <= $now;`, {
      now: nowIso,
    });
  }
}
