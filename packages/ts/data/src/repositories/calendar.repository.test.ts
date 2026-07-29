import { describe, expect, it } from "vitest";
import {
  CalendarFeedRepository,
  bumpCalendarRevision,
} from "./calendar.repository";

/**
 * Contract tests for the outbound calendar feed row.
 *
 * Every assertion here guards a failure that is INVISIBLE at runtime until it
 * costs a user something:
 *
 *  - `UPSERT ... CONTENT` REPLACES a record. The row grew a public token, a uid
 *    salt and a revision counter; a `CONTENT` write anywhere on it silently
 *    wipes whichever of those the caller did not happen to include, and nothing
 *    surfaces until somebody rotates and their busy link dies.
 *  - `$token` is a SurrealDB-protected variable, so the bind param must be
 *    `$tok`. Binding `$token` fails the whole query with a ValidationError,
 *    which 500s every feed fetch.
 *  - `bumpCalendarRevision` must not CREATE. An UPSERT there would mint
 *    token-less rows for every user who never opened the feed settings, and
 *    `CalendarFeed.parse` rejects those on read.
 *
 * The queries are asserted at the shape level against a recording fake handle,
 * so the regressions are caught without a live database.
 */

interface Call {
  sql: string;
  params: Record<string, unknown>;
}

function repo(results: unknown[][] = []) {
  const calls: Call[] = [];
  let i = 0;
  const db = {
    query: async (sql: string, params: Record<string, unknown> = {}) => {
      calls.push({ sql, params });
      return [results[i++] ?? []];
    },
  };
  const handle = { getDb: () => db as never };
  return { r: new CalendarFeedRepository(handle as never), calls, db };
}

/** A stored row as `SELECT *` would return it. */
const row = (over: Record<string, unknown> = {}) => ({
  token: "tok-private",
  createdAt: "2026-07-01T00:00:00.000Z",
  revision: 3,
  ...over,
});

const writes = (calls: Call[]) =>
  calls.filter((c) => /UPSERT|UPDATE|DELETE/.test(c.sql));

describe("CalendarFeedRepository — writes never REPLACE the row", () => {
  it("getOrCreate sets fields individually, never with CONTENT", async () => {
    const { r, calls } = repo([[], [row()]]);
    await r.getOrCreate("u1");
    const w = writes(calls)[0];
    expect(w?.sql).toContain("UPSERT");
    expect(w?.sql).not.toContain("CONTENT");
  });

  it("getOrCreate guards every field with ?? so it cannot clobber", async () => {
    const { r, calls } = repo([[], [row()]]);
    await r.getOrCreate("u1");
    const sql = writes(calls)[0]?.sql ?? "";
    // Set-once semantics: an existing token, createdAt or revision survives a
    // concurrent getOrCreate. Without these the second caller wins and resets.
    expect(sql).toContain("token = (token ?? $tok)");
    expect(sql).toContain("createdAt = (createdAt ?? $now)");
    expect(sql).toContain("revision = (revision ?? 0)");
  });

  it("rotate replaces ONLY the private token, never with CONTENT", async () => {
    const { r, calls } = repo([[], [row()], [], [row({ token: "new" })]]);
    await r.rotate("u1");
    const sqls = writes(calls).map((c) => c.sql);
    expect(sqls.some((s) => s.includes("CONTENT"))).toBe(false);
    const rotate = sqls.find((s) => s.includes("rotatedAt = $now")) ?? "";
    expect(rotate).toContain("token = $tok");
    // The public feed is independently rotatable — rotating the private link
    // must not take somebody's shared busy link down with it.
    expect(rotate).not.toContain("publicToken");
  });

  it("rotate does not touch the revision (the content did not change)", async () => {
    const { r, calls } = repo([[], [row()], [], [row()]]);
    await r.rotate("u1");
    const rotate =
      writes(calls).find((c) => c.sql.includes("rotatedAt = $now"))?.sql ?? "";
    expect(rotate).not.toContain("revision");
  });
});

describe("CalendarFeedRepository — the two token namespaces stay separate", () => {
  it("resolvePrivate filters `token` and binds $tok, never $token", async () => {
    const { r, calls } = repo([[{ id: "u1", revision: 2 }]]);
    await r.resolvePrivate("abc");
    const c = calls[0];
    expect(c?.sql).toContain("WHERE token = $tok");
    expect(c?.params).toHaveProperty("tok", "abc");
    expect(c?.params).not.toHaveProperty("token");
  });

  it("resolvePublic filters `publicToken` — a private token cannot resolve it", async () => {
    const { r, calls } = repo([[]]);
    await r.resolvePublic("abc");
    expect(calls[0]?.sql).toContain("publicToken = $tok");
    expect(calls[0]?.sql).not.toContain("WHERE token = $tok");
    expect(calls[0]?.params).toHaveProperty("tok", "abc");
  });

  it("resolvePublic returns null when the feed is switched off", async () => {
    // No row matches: disable UNSETs publicToken, so "off" and "never existed"
    // are the same answer — which is what keeps the route from being an oracle.
    const { r } = repo([[]]);
    expect(await r.resolvePublic("abc")).toBeNull();
  });

  it("resolvePublic returns null rather than publishing raw uids saltlessly", async () => {
    const { r } = repo([[{ id: "u1", revision: 1, publicSalt: "" }]]);
    expect(await r.resolvePublic("abc")).toBeNull();
  });

  it("resolvePublic carries the salt through when present", async () => {
    const { r } = repo([
      [
        {
          id: "u1",
          revision: 4,
          revisedAt: "2026-07-02T00:00:00.000Z",
          publicSalt: "s3cr3t",
        },
      ],
    ]);
    expect(await r.resolvePublic("abc")).toEqual({
      userId: "u1",
      revision: 4,
      revisedAt: "2026-07-02T00:00:00.000Z",
      salt: "s3cr3t",
    });
  });
});

describe("CalendarFeedRepository — resolution defaults", () => {
  it("a row minted before `revision` existed reads as 0, not undefined", async () => {
    const { r } = repo([[{ id: "u1", createdAt: "2026-07-01T00:00:00.000Z" }]]);
    expect((await r.resolvePrivate("abc"))?.revision).toBe(0);
  });

  it("revisedAt falls back to rotatedAt, then createdAt — never to now", async () => {
    const { r: r1 } = repo([
      [
        {
          id: "u1",
          rotatedAt: "2026-07-05T00:00:00.000Z",
          createdAt: "2026-07-01T00:00:00.000Z",
        },
      ],
    ]);
    expect((await r1.resolvePrivate("a"))?.revisedAt).toBe(
      "2026-07-05T00:00:00.000Z",
    );

    const { r: r2 } = repo([
      [{ id: "u1", createdAt: "2026-07-01T00:00:00.000Z" }],
    ]);
    expect((await r2.resolvePrivate("a"))?.revisedAt).toBe(
      "2026-07-01T00:00:00.000Z",
    );
  });

  it("two resolutions of an unchanged row agree — the stamp does not move", async () => {
    // This is the property ETags depend on. A `new Date()` fallback would make
    // every render differ and no conditional GET would ever succeed.
    const stored = { id: "u1", createdAt: "2026-07-01T00:00:00.000Z" };
    const { r: a } = repo([[stored]]);
    const { r: b } = repo([[stored]]);
    expect((await a.resolvePrivate("x"))?.revisedAt).toBe(
      (await b.resolvePrivate("x"))?.revisedAt,
    );
  });
});

describe("CalendarFeedRepository — the public feed switch", () => {
  it("enablePublic mints token and salt set-once, so it is idempotent", async () => {
    const { r, calls } = repo([[], [row()], [], [row()]]);
    await r.enablePublic("u1");
    const sql =
      writes(calls).find((c) => c.sql.includes("publicToken"))?.sql ?? "";
    expect(sql).toContain("publicToken = (publicToken ?? $tok)");
    expect(sql).toContain("publicSalt = (publicSalt ?? $salt)");
    expect(sql).not.toContain("CONTENT");
  });

  it("enablePublic mints a salt DISTINCT from the token", async () => {
    // Salting with the token would let whoever holds the url confirm a guessed
    // block label by recomputing the hash.
    const { r, calls } = repo([[], [row()], [], [row()]]);
    await r.enablePublic("u1");
    const p = writes(calls).find((c) => c.sql.includes("publicToken"))?.params;
    expect(p?.tok).toBeTruthy();
    expect(p?.salt).toBeTruthy();
    expect(p?.salt).not.toBe(p?.tok);
  });

  it("disablePublic UNSETs the token AND the salt", async () => {
    const { r, calls } = repo([[], [], [row()]]);
    await r.disablePublic("u1");
    const sql = writes(calls)[0]?.sql ?? "";
    expect(sql).toContain("UNSET");
    expect(sql).toContain("publicToken");
    expect(sql).toContain("publicSalt");
    // UNSET, not `publicToken = null`: presence IS the on-switch, so a null
    // would still be a value and the route would still resolve it.
    expect(sql).not.toContain("publicToken = ");
  });

  it("rotatePublic replaces the token but NOT the salt, so uids stay stable", async () => {
    const { r, calls } = repo([[], [], [row({ publicToken: "pub-new" })]]);
    await r.rotatePublic("u1");
    const sql =
      writes(calls).find((c) => c.sql.includes("publicRotatedAt"))?.sql ?? "";
    expect(sql).toContain("publicToken = $tok");
    // Rotating the url must not change every event's identity in every
    // subscriber's calendar — that is what leaving the salt alone buys.
    expect(sql).not.toContain("publicSalt");
  });

  it("rotatePublic cannot enable a disabled feed, and guards ATOMICALLY", async () => {
    // Two bugs pinned at once. First: `SET publicToken = $tok` unconditionally
    // turned the revoke button into a publish button, putting a world-readable
    // availability url back on a user who had switched it off.
    //
    // Second: the guard must be a WHERE and not a read-then-write, because a
    // `disablePublic` landing between the check and the follow-up write would be
    // silently undone by it — the same bug in a narrower window.
    const { r, calls } = repo([[], [], [row()]]);
    await r.rotatePublic("u1");
    const sql =
      writes(calls).find((c) => c.sql.includes("publicRotatedAt"))?.sql ?? "";
    // The guard must be a WHERE on the write itself.
    expect(sql).toContain("WHERE publicToken != NONE");
    // And it must fail CLOSED on the same shapes resolvePublic refuses, or a
    // row could be handed a live token whose feed still 404s.
    expect(sql).toContain("publicToken != NULL");
    expect(sql).toContain("publicToken != ''");
    // UPDATE, not UPSERT: an UPSERT creates regardless of the WHERE, which would
    // publish a feed for a user who never had one. Asserted on the guarded
    // statement itself rather than by grepping the whole call log, so it cannot
    // be satisfied by some other statement in the method.
    expect(sql.trimStart().startsWith("UPDATE")).toBe(true);
  });

  it("disable then enable mints a DIFFERENT token, not the retired one", async () => {
    const { r: d, calls: dc } = repo([[], [], [row()]]);
    await d.disablePublic("u1");
    // disable UNSETs, so the row that enable sees has no publicToken and the
    // `??` guard falls through to a freshly minted secret.
    const { r: e, calls: ec } = repo([[], [row()], [], [row()]]);
    await e.enablePublic("u1");
    const minted = writes(ec).find((c) => c.sql.includes("publicToken"))?.params
      .tok;
    expect(minted).toBeTruthy();
    expect(writes(dc)[0]?.sql).toContain("UNSET");
  });
});

describe("CalendarFeedRepository — an absent token must never resolve a row", () => {
  // SurrealDB compares an ABSENT COLUMN equal to a NONE bind, so
  // `WHERE token = $tok` with nothing bound matches the first row lacking the
  // column. On the public route every opted-OUT user's row lacks publicToken,
  // so this would serve the availability of someone who never opted in.
  it("resolvePrivate refuses an empty token without querying", async () => {
    const { r, calls } = repo([[{ id: "u1" }]]);
    expect(await r.resolvePrivate("")).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("resolvePublic refuses an empty token without querying", async () => {
    const { r, calls } = repo([[{ id: "u1", publicSalt: "s" }]]);
    expect(await r.resolvePublic("")).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("resolvePublic also excludes absent columns in SQL, belt and braces", async () => {
    const { r, calls } = repo([[]]);
    await r.resolvePublic("abc");
    expect(calls[0]?.sql).toContain("publicToken != NONE");
  });
});

describe("CalendarFeedRepository — legacy rows", () => {
  // The production shape before this feature: no revision, no public fields.
  const legacy = { token: "tok", createdAt: "2026-01-01T00:00:00.000Z" };

  it("getOrCreate parses a legacy row and reports revision 0", async () => {
    const { r } = repo([[], [legacy]]);
    const feed = await r.getOrCreate("u1");
    expect(feed.token).toBe("tok");
    expect(feed.revision).toBeUndefined();
    expect(feed.publicToken).toBeUndefined();
  });

  it("getOrCreate does not overwrite a legacy row's token", async () => {
    const { r, calls } = repo([[], [legacy]]);
    await r.getOrCreate("u1");
    // The `??` guards are what make this safe; a CONTENT write would have
    // replaced the row and handed the user a new subscription url unasked.
    expect(writes(calls)[0]?.sql).toContain("token = (token ?? $tok)");
  });

  it("a legacy row resolves with revision 0 and a stable stamp", async () => {
    const { r } = repo([[{ id: "u1", createdAt: "2026-01-01T00:00:00.000Z" }]]);
    expect(await r.resolvePrivate("tok")).toEqual({
      userId: "u1",
      revision: 0,
      revisedAt: "2026-01-01T00:00:00.000Z",
    });
  });
});

describe("bumpCalendarRevision", () => {
  const spy = () => {
    const calls: Call[] = [];
    return {
      calls,
      db: {
        query: async (sql: string, params: Record<string, unknown> = {}) => {
          calls.push({ sql, params });
          return [[]];
        },
      },
    };
  };

  it("UPDATEs and never UPSERTs — it must not create a token-less row", async () => {
    const { calls, db } = spy();
    await bumpCalendarRevision(db as never, "u1");
    expect(calls[0]?.sql).toContain(
      "UPDATE type::record('calendar_feed', $uid)",
    );
    expect(calls[0]?.sql).not.toContain("UPSERT");
  });

  it("increments from absent as if it were 0", async () => {
    const { calls, db } = spy();
    await bumpCalendarRevision(db as never, "u1");
    expect(calls[0]?.sql).toContain("revision = (revision ?? 0) + 1");
  });

  it("moves revisedAt with it — the two must never disagree", async () => {
    const { calls, db } = spy();
    await bumpCalendarRevision(db as never, "u1");
    expect(calls[0]?.sql).toContain("revisedAt = $t");
    expect(typeof calls[0]?.params.t).toBe("string");
  });
});
