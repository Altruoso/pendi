// The row behind a card image URL. **The record id IS the capability** — a
// 128-bit CSPRNG token derived from nothing — because the surfaces that fetch a
// card carry no session and can never present one. See docs/CARD_IMAGES.md
// §"The privacy story".
//
// Two consequences shape this file:
//
//  - **Nothing here mints an id.** It is handed in by the API. `create()` on the
//    base class would let SurrealDB pick a sequential-ish id, which is precisely
//    the walkable identifier the scheme refuses.
//  - **A lookup is by id ALONE, with no user predicate**, because the reader has
//    no identity to filter by. Expiry is the CALLER's comparison, so "expired"
//    and "unknown" can be answered identically — filtering on `expiresAt` here
//    would hide from the endpoint the one distinction it must refuse to leak.

import { BaseRepository } from "../base.repository";

/**
 * One minted card image, as stored — the row behind `CardImage`'s parsed shape.
 * `spec` stays `unknown` for the reason that type gives: naming every card's
 * spec here would put all of them in one declaration.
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

  /** `CREATE` and not `UPSERT`: the id is a CSPRNG token, so a collision must
   *  fail loudly rather than let a caller who guessed a live token replace
   *  somebody else's picture. */
  async mint(row: CardImageRow): Promise<void> {
    await this.db.query(
      `CREATE type::record('card_image', $id) CONTENT $data;`,
      { id: row.id, data: row },
    );
  }

  /** Fetch by capability token, EXPIRED OR NOT — see the file header. The
   *  endpoint decides, so an expired card and an id that never existed are
   *  answered by the same path with the same words. */
  async byId(id: string): Promise<CardImageRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT meta::id(id) AS id, user, kind, spec, appearance, createdAt, expiresAt
         FROM type::record('card_image', $id);`,
      { id },
    );
    return (this.plain(rows?.[0]) as CardImageRow | null) ?? null;
  }

  /** Drop rows whose expiry has passed. Housekeeping only — it is NOT what
   *  stops an expired card being served, so a sweeper that never ran would cost
   *  disk and change no answer. */
  async deleteExpired(nowIso: string): Promise<void> {
    await this.db.query(`DELETE card_image WHERE expiresAt <= $now;`, {
      now: nowIso,
    });
  }
}
