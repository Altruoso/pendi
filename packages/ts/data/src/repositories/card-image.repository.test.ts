import { describe, expect, it } from "vitest";
import {
  CardImageRepository,
  type CardImageRow,
} from "./card-image.repository";

/**
 * The row behind a capability URL.
 *
 * Two properties are worth a test here, and neither is "does CRUD work".
 *
 * **Every id travels as a BINDING.** The id reaching {@link
 * CardImageRepository.byId} came out of a URL path segment, so it is
 * attacker-supplied at this layer whatever the endpoint does about it first.
 * The service does validate it to 32 hex characters, and this is the second
 * lock: interpolating it into the statement would make that regex the only
 * thing standing between a path segment and SurrealQL, and a later refactor
 * that relaxes the regex would silently hand the statement away.
 *
 * **A lookup does not filter on expiry, deliberately.** It would be easy to
 * read that as a missing `WHERE`, and easy to "fix". The endpoint compares
 * `expiresAt` itself so that an expired card and an id that never existed take
 * the same path and get the same 404 — see the file header and
 * docs/CARD_IMAGES.md §"The privacy story".
 */

interface Call {
  sql: string;
  params: Record<string, unknown>;
}

function repo(...answers: unknown[][]) {
  const calls: Call[] = [];
  let i = 0;
  const db = {
    query: async (sql: string, params: Record<string, unknown> = {}) => {
      calls.push({ sql, params });
      return answers[i++] ?? [[]];
    },
  };
  return {
    calls,
    repo: new CardImageRepository({
      getDb: () => db,
    } as never),
  };
}

const row: CardImageRow = {
  id: "0123456789abcdef0123456789abcdef",
  user: "user:someone",
  kind: "progress",
  spec: { title: "Reading" },
  appearance: { theme: "dawn", accent: "clementine" },
  createdAt: "2026-08-10T09:00:00.000Z",
  expiresAt: "2026-08-11T09:00:00.000Z",
};

describe("CardImageRepository", () => {
  it("mints with the id bound, never spliced into the statement", async () => {
    const { repo: r, calls } = repo([[row]]);
    await r.mint(row);

    const [call] = calls;
    expect(call?.params.id).toBe(row.id);
    expect(call?.params.data).toEqual(row);
    // The token appears in the bindings and NOWHERE in the SQL text.
    expect(call?.sql).not.toContain(row.id);
    expect(call?.sql).toContain("type::record('card_image', $id)");
  });

  it("creates rather than upserts, so a collision cannot overwrite", async () => {
    // A CSPRNG collision is not a re-mint to absorb. UPSERT here would let
    // anyone who guessed a live token replace the picture behind it.
    const { repo: r, calls } = repo([[row]]);
    await r.mint(row);
    expect(calls[0]?.sql).toContain("CREATE");
    expect(calls[0]?.sql).not.toContain("UPSERT");
  });

  it("reads back by token, with the token bound", async () => {
    const { repo: r, calls } = repo([[row]]);
    const found = await r.byId(row.id);

    expect(found).toEqual(row);
    expect(calls[0]?.params).toEqual({ id: row.id });
    expect(calls[0]?.sql).not.toContain(row.id);
  });

  it("keeps a hostile id inside the bindings", async () => {
    const hostile = "x'); DELETE card_image; --";
    const { repo: r, calls } = repo([[]]);
    await r.byId(hostile);

    expect(calls[0]?.params.id).toBe(hostile);
    expect(calls[0]?.sql).not.toContain("DELETE");
  });

  it("answers null for a token that resolves to nothing", async () => {
    const { repo: r } = repo([[]]);
    expect(await r.byId("deadbeefdeadbeefdeadbeefdeadbeef")).toBeNull();
  });

  it("returns an EXPIRED row rather than hiding it", async () => {
    // The endpoint owns expiry. If this filtered, the service could no longer
    // tell the two cases apart in order to answer them identically — and the
    // reason the query looks permissive would be lost.
    const expired = { ...row, expiresAt: "2020-01-01T00:00:00.000Z" };
    const { repo: r, calls } = repo([[expired]]);

    expect(await r.byId(expired.id)).toEqual(expired);
    // `expiresAt` is SELECTED — the endpoint needs it to decide — but nothing
    // is filtered on: the lookup is by record id and by nothing else.
    expect(calls[0]?.sql).not.toContain("WHERE");
  });

  /**
   * The sweep's predicate, and the DIRECTION of it.
   *
   * Asserting "the statement says DELETE card_image and binds the moment" is
   * not enough, and the gap is not theoretical: `DELETE card_image;` and
   * `DELETE card_image WHERE expiresAt >= $now;` both satisfy that — the first
   * deletes every row alive or dead, the second deletes exactly the LIVE ones
   * and keeps the expired. Either ships green.
   *
   * What makes it worth this much care is the composition with the endpoint's
   * own design: a deleted row and an expired row are deliberately
   * indistinguishable, both answering one bare 404, so a wrong predicate has no
   * signature anywhere. The symptom is every card link in the product dying
   * within the hour and nothing in a log saying why. The sweeper is hourly, so
   * the blast radius is the whole table.
   */
  it("sweeps rows whose expiry has PASSED, and binds the moment", async () => {
    const now = "2026-08-11T10:00:00.000Z";
    const { repo: r, calls } = repo([[]]);
    await r.deleteExpired(now);

    const sql = calls[0]?.sql ?? "";
    expect(calls[0]?.params).toEqual({ now });
    expect(sql).toContain("DELETE card_image");
    // The predicate, and which way round it points. `<=` keeps every live row
    // and takes every dead one; `>=` would do exactly the reverse.
    expect(sql).toMatch(/WHERE\s+expiresAt\s*<=\s*\$now/);
    // A bound parameter, never an interpolated timestamp.
    expect(sql).not.toContain(now);
  });
});
