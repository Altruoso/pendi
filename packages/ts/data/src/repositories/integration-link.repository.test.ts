import { describe, expect, it } from "vitest";
import { IntegrationLinkRepository } from "./integration-link.repository";

/**
 * The handshake that lets a bot act as somebody, and the two things that must
 * be true of it for that to be safe.
 *
 * **A code is worth exactly one attempt.** The read and the invalidation are a
 * single `DELETE … RETURN BEFORE`; split into a SELECT and a DELETE, two
 * browsers replaying the same approval link could both pass the read, and the
 * second one links an account nobody meant to link.
 *
 * **One platform account speaks for one Pendi account.** The identity index is
 * UNIQUE, so a second approval MOVES the link rather than adding a row a lookup
 * would have to choose between — and the displaced account is reported, because
 * somebody has just silently lost a door into their own data.
 *
 * **These fakes answer in the shape the SDK really answers in.** `db.query()`
 * rejects with only the FIRST statement's error, so a transaction's real
 * failure — including the COMMIT conflict that says "can be retried" — is
 * reachable only through the per-statement responses. Faking a plain array hid
 * exactly that class of bug elsewhere in this package.
 *
 * **Verified against the pinned engine (surrealdb/surrealdb:v3.1.3) with the
 * pinned SDK (2.0.3).** Confirmed on a real database: `DELETE … RETURN BEFORE`
 * returns the row to the first caller and nothing to the second; the
 * delete-then-create pair satisfies the UNIQUE identity index inside one
 * transaction and reports the displaced owner; and a `RETURN { … }` closing a
 * transaction carries both halves out as one value, so nothing depends on
 * counting statements.
 */

interface Call {
  sql: string;
  params: Record<string, unknown>;
}

/** One statement's answer, in the shape `.responses()` really returns. */
const ok = (result?: unknown) => ({ success: true, result });

/** `script[i]` is the per-statement response list for the i-th query call. */
function repo(...script: unknown[][]) {
  const calls: Call[] = [];
  let i = 0;
  const db = {
    query: (sql: string, params: Record<string, unknown> = {}) => {
      calls.push({ sql, params });
      const responses = script[i++] ?? [ok([])];
      return { responses: async () => responses };
    },
  };
  return {
    r: new IntegrationLinkRepository({ getDb: () => db as never } as never),
    calls,
  };
}

/** A transaction's answer: BEGIN, the closing RETURN's value, COMMIT. */
const tx = (payload: unknown) => [ok(), ok(payload), ok()];

describe("IntegrationLinkRepository.findRequestByCodeHash — the peek", () => {
  const pending = {
    codeHash: "h1",
    platform: "discord",
    platformUserId: "99",
    label: "sam",
    expiresAt: "2026-08-11T09:10:00.000Z",
    createdAt: "2026-08-11T09:00:00.000Z",
  };

  it("returns the pending request the hash names", async () => {
    const { r } = repo([ok([pending])]);
    const out = await r.findRequestByCodeHash("h1");
    expect(out?.platform).toBe("discord");
    expect(out?.label).toBe("sam");
  });

  it("answers null for a code nobody issued", async () => {
    const { r } = repo([ok([])]);
    expect(await r.findRequestByCodeHash("nope")).toBeNull();
  });

  it("SPENDS NOTHING — it selects, it never deletes", async () => {
    // The bug this method exists to prevent: peeking through `consumeRequest`
    // would burn the code while the approval page was still drawing, so the
    // button the person then clicked would 404 the link they were reading.
    const { r, calls } = repo([ok([pending])]);
    await r.findRequestByCodeHash("h1");
    expect(calls[0]?.sql).toContain("SELECT * FROM integration_link_request");
    expect(calls[0]?.sql).not.toContain("DELETE");
    expect(calls[0]?.sql).not.toContain("RETURN BEFORE");
  });

  it("leaves the code usable, so a peek then an approve still works", async () => {
    // Both doors in sequence, against a store that only the DELETE empties.
    const { r } = repo([ok([pending])], [ok([pending])], [ok([])]);
    expect(await r.findRequestByCodeHash("h1")).not.toBeNull();
    expect(await r.consumeRequest("h1")).not.toBeNull();
    // …and only THEN is it spent.
    expect(await r.findRequestByCodeHash("h1")).toBeNull();
  });

  it("does not filter on expiry — the caller compares the window", async () => {
    // Same division as `consumeRequest`. A clock in the predicate would let a
    // code read as absent to the page and present to the approve.
    const { r, calls } = repo([ok([pending])]);
    await r.findRequestByCodeHash("h1");
    expect(calls[0]?.sql).not.toContain("expiresAt");
  });
});

describe("IntegrationLinkRepository.consumeRequest — single use", () => {
  it("reads and burns the code in one statement", async () => {
    const { r, calls } = repo([
      ok([
        {
          codeHash: "h1",
          platform: "discord",
          platformUserId: "99",
          expiresAt: "2026-08-11T09:10:00.000Z",
          createdAt: "2026-08-11T09:00:00.000Z",
        },
      ]),
    ]);
    const out = await r.consumeRequest("h1");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.sql).toContain("DELETE integration_link_request");
    expect(calls[0]?.sql).toContain("RETURN BEFORE");
    expect(out?.platformUserId).toBe("99");
  });

  it("does not filter expired rows out of the predicate", async () => {
    // A code past its window is still CONSUMED by the attempt — that is what
    // single-use means. Filtering here would leave a burnt code sitting in the
    // table looking valid until the sweep.
    const { r, calls } = repo([ok([])]);
    await r.consumeRequest("h1");
    expect(calls[0]?.sql).not.toContain("expiresAt");
  });

  it("answers null for a code nobody issued", async () => {
    const { r } = repo([ok([])]);
    expect(await r.consumeRequest("nope")).toBeNull();
  });
});

describe("IntegrationLinkRepository.createRequest — bounded by design", () => {
  it("sweeps what has expired in the same write that adds one", async () => {
    // Opportunistic rather than a cron: these rows are single-use and ten
    // minutes old at most, so the one write that creates them can also be the
    // thing that keeps the table bounded.
    const { r, calls } = repo([ok(), ok(), ok(), ok()]);
    await r.createRequest({
      codeHash: "h1",
      platform: "discord",
      platformUserId: "99",
      expiresAt: "2026-08-11T09:10:00.000Z",
    });
    const sql = calls[0]?.sql ?? "";
    expect(sql).toContain("DELETE integration_link_request WHERE expiresAt <");
    expect(sql).toContain("CREATE integration_link_request");
    expect(sql.startsWith("BEGIN TRANSACTION;")).toBe(true);
  });

  it("stores the hash and never the code", async () => {
    const { r, calls } = repo([ok(), ok(), ok(), ok()]);
    await r.createRequest({
      codeHash: "hashed",
      platform: "discord",
      platformUserId: "99",
      label: "sam",
      expiresAt: "2026-08-11T09:10:00.000Z",
    });
    const row = calls[0]?.params.row as Record<string, unknown>;
    expect(row.codeHash).toBe("hashed");
    expect(row.label).toBe("sam");
    // Nothing pasteable into an approval page may exist in a database dump.
    expect(Object.keys(row)).not.toContain("code");
  });
});

describe("IntegrationLinkRepository.upsertLink — moving a link, out loud", () => {
  const displaced = [
    { id: "l1", user: "alice", platform: "discord", platformUserId: "99" },
  ];
  const created = [
    {
      id: "l2",
      user: "bob",
      platform: "discord",
      platformUserId: "99",
      createdAt: "2026-08-11T09:00:00.000Z",
    },
  ];

  it("displaces and creates in ONE transaction", async () => {
    const { r, calls } = repo(tx({ displaced, made: created }));
    await r.upsertLink("bob", { platform: "discord", platformUserId: "99" });
    const sql = calls[0]?.sql ?? "";
    expect(calls).toHaveLength(1);
    expect(sql.startsWith("BEGIN TRANSACTION;")).toBe(true);
    // Interrupted between the two, the platform account would be linked to
    // NOBODY — and no later write repairs that, because the link it would have
    // replaced is already gone.
    expect(sql).toContain("DELETE integration_link");
    expect(sql).toContain("CREATE type::record('integration_link', $lid)");
    // Both halves ride out on the closing RETURN, so nothing here counts
    // statements to find them.
    expect(sql).toContain("RETURN { displaced: $displaced, made: $made }");
  });

  it("reports the account that just lost the link", async () => {
    const { r, calls } = repo(tx({ displaced, made: created }));
    const out = await r.upsertLink("bob", {
      platform: "discord",
      platformUserId: "99",
    });
    expect(out.displacedUserId).toBe("alice");
    // The id is the one this repository MINTED, not whatever the row echoed
    // back: it addressed the record by that id, so nothing else can be right.
    expect(out.link.id).toBe(calls[0]?.params.lid);
    expect(out.link.platformUserId).toBe("99");
  });

  it("does not call a person their own displacement", async () => {
    // Re-approving your OWN link is a refresh, not a takeover; nobody is owed
    // a notification for it.
    const { r } = repo(
      tx({
        displaced: [
          { id: "l1", user: "bob", platform: "discord", platformUserId: "99" },
        ],
        made: created,
      }),
    );
    const out = await r.upsertLink("bob", {
      platform: "discord",
      platformUserId: "99",
    });
    expect(out.displacedUserId).toBeUndefined();
  });

  it("carries the approval's timezone onto the link", async () => {
    const { r, calls } = repo(tx({ displaced: [], made: created }));
    await r.upsertLink("bob", {
      platform: "discord",
      platformUserId: "99",
      timezone: "Asia/Kolkata",
    });
    const row = calls[0]?.params.row as Record<string, unknown>;
    // The approval page is the one moment a real browser is present, so it is
    // the only chance to learn which day "today" is for this person.
    expect(row.timezone).toBe("Asia/Kolkata");
  });

  it("leaves an uncaptured timezone ABSENT rather than storing a blank", async () => {
    const { r, calls } = repo(tx({ displaced: [], made: created }));
    await r.upsertLink("bob", { platform: "discord", platformUserId: "99" });
    const row = calls[0]?.params.row as Record<string, unknown>;
    expect("timezone" in row).toBe(false);
    expect("label" in row).toBe(false);
  });
});

describe("IntegrationLinkRepository — reads", () => {
  it("returns the OWNER with an identity lookup", async () => {
    // The wire shape has no `user` because it is what the owner is shown; this
    // lookup runs before anybody is authenticated, precisely to learn who that
    // owner is.
    const { r, calls } = repo([
      ok([
        {
          id: "l2",
          user: "bob",
          platform: "discord",
          platformUserId: "99",
          createdAt: "2026-08-11T09:00:00.000Z",
        },
      ]),
    ]);
    const out = await r.findByIdentity("discord", "99");
    expect(out?.user).toBe("bob");
    expect(calls[0]?.sql).toContain(
      "platform = $platform AND platformUserId =",
    );
  });

  it("scopes a disconnect to its owner, so an id alone reaches nothing", async () => {
    const { r, calls } = repo([ok([])]);
    await r.deleteById("bob", "l2");
    expect(calls[0]?.sql).toContain("user = $uid");
    expect(calls[0]?.params.uid).toBe("bob");
  });

  it("stamps a use without re-asserting the owner", async () => {
    // The caller has just resolved this link BY identity and is about to act as
    // its owner; a `user` clause here would only restate the row it was handed.
    const { r, calls } = repo([ok([])]);
    await r.touchLastUsed("l2");
    expect(calls[0]?.sql).toContain("lastUsedAt = $now");
    expect(calls[0]?.params.lid).toBe("l2");
  });
});

/**
 * The batched read the chat fan-out runs on. Its whole reason to exist is the
 * N+1 it replaces: a broadcast sweep asks about thousands of people at once and
 * gets "nothing" for almost all of them, so the interesting properties are that
 * it is ONE query, that it stays index-shaped, and that it groups by owner
 * without ever handing one person's links to another.
 */
describe("IntegrationLinkRepository.listForUsers — the batched read", () => {
  const row = (user: string, over: Record<string, unknown> = {}) => ({
    id: `l-${user}`,
    user,
    platform: "discord",
    platformUserId: `p-${user}`,
    createdAt: "2026-08-11T09:00:00.000Z",
    ...over,
  });

  it("asks once for an audience that fits in one indexed statement", async () => {
    const { r, calls } = repo([ok([row("bob"), row("ann")])]);
    await r.listForUsers(["bob", "ann"]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.params.uids).toEqual(["bob", "ann"]);
  });

  it("groups every link under its own owner", async () => {
    const { r } = repo([
      ok([
        row("bob"),
        row("ann"),
        row("bob", { id: "l-bob2", platformUserId: "p-bob2" }),
      ]),
    ]);
    const out = await r.listForUsers(["bob", "ann"]);
    expect(out.get("bob")?.map((l) => l.platformUserId)).toEqual([
      "p-bob",
      "p-bob2",
    ]);
    expect(out.get("ann")?.map((l) => l.platformUserId)).toEqual(["p-ann"]);
  });

  it("leaves a user with no link ABSENT rather than present-and-empty", async () => {
    // The convention every batched read here follows, and the common case by a
    // wide margin: a caller reads a miss as "linked nothing".
    const { r } = repo([ok([row("bob")])]);
    const out = await r.listForUsers(["bob", "ann"]);
    expect(out.has("ann")).toBe(false);
    expect(out.size).toBe(1);
  });

  it("filters on `user IN`, the shape the index can serve", async () => {
    // Deliberately NOT the single-user `USER_WHERE`. Measured on the pinned
    // engine, `(user IN $uids OR user IN $recs)` plans as a full `TableScan`,
    // so carrying the record-link half across would cost the index outright.
    const { r, calls } = repo([ok([])]);
    await r.listForUsers(["bob"]);
    expect(calls[0]?.sql).toContain("user IN $uids");
    expect(calls[0]?.sql).not.toContain("type::record('user'");
  });

  it("never puts more than 32 ids in one statement", async () => {
    // The number is not cosmetic. Measured on surrealdb/surrealdb:v3.1.3, a
    // list of 32 plans as `UnionIndexScan` and 33 flips the statement to a full
    // `TableScan` — on the LIST LENGTH, regardless of table size. One long `IN`
    // would therefore lose the index at exactly the audiences that need it.
    const audience = Array.from({ length: 70 }, (_, i) => `u${i}`);
    const { r, calls } = repo([ok([])], [ok([])], [ok([])]);
    await r.listForUsers(audience);
    expect(calls).toHaveLength(3);
    for (const c of calls) {
      expect((c.params.uids as string[]).length).toBeLessThanOrEqual(32);
    }
    // Every id asked about exactly once, and none invented.
    expect(calls.flatMap((c) => c.params.uids as string[])).toEqual(audience);
  });

  it("merges the chunks into one map", async () => {
    // The split is an implementation detail; the caller sees one answer.
    const audience = Array.from({ length: 40 }, (_, i) => `u${i}`);
    const { r } = repo([ok([row("u0")])], [ok([row("u33")])]);
    const out = await r.listForUsers(audience);
    expect(out.get("u0")).toHaveLength(1);
    expect(out.get("u33")).toHaveLength(1);
    expect(out.size).toBe(2);
  });

  it("deduplicates ACROSS chunk boundaries, not merely within one", async () => {
    // The comment's claim is that the dedupe happens BEFORE the split, and only
    // a repeat that would fall in a DIFFERENT chunk can tell that apart from a
    // dedupe applied inside the chunk map. Here `u0` is repeated at index 35:
    // split the raw list first and it lands in the second chunk too, so it is
    // asked twice, its links are appended twice, and one person is nudged
    // twice. A same-chunk repeat cannot fail that way and so cannot pin this.
    const audience = [
      ...Array.from({ length: 35 }, (_, i) => `u${i}`),
      "u0",
      ...Array.from({ length: 5 }, (_, i) => `u${35 + i}`),
    ];
    const { r, calls } = repo([ok([row("u0")])], [ok([])]);
    const out = await r.listForUsers(audience);
    const asked = calls.flatMap((c) => c.params.uids as string[]);
    expect(asked.filter((id) => id === "u0")).toEqual(["u0"]);
    // 41 entries in, 40 distinct people asked about.
    expect(asked).toHaveLength(40);
    expect(out.get("u0")).toHaveLength(1);
  });

  it("deduplicates before chunking, so nobody is nudged twice", async () => {
    // A repeated id landing in two chunks would be answered twice and appended
    // twice — and a duplicated link here is a duplicated DM, not a stray row.
    const { r, calls } = repo([ok([row("bob"), row("bob")])]);
    const out = await r.listForUsers(["bob", "bob", "bob"]);
    expect(calls[0]?.params.uids).toEqual(["bob"]);
    // The two rows in that single answer are two real links, not one counted
    // twice — the dedupe is on the REQUEST, and the response is trusted.
    expect(out.get("bob")).toHaveLength(2);
  });

  it("touches the database not at all for an empty audience", async () => {
    const { r, calls } = repo();
    expect((await r.listForUsers([])).size).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it("drops a row it cannot parse instead of failing the batch", async () => {
    // One malformed row must not cost every other person their nudge.
    const { r } = repo([ok([{ id: "junk", user: "bob" }, row("ann")])]);
    const out = await r.listForUsers(["bob", "ann"]);
    expect(out.has("bob")).toBe(false);
    expect(out.get("ann")).toHaveLength(1);
  });

  it("carries the link's captured timezone through", async () => {
    // The chat channel judges quiet hours against exactly this field, so a read
    // that dropped it would silently un-hold every 4am nudge.
    const { r } = repo([ok([row("bob", { timezone: "Europe/Berlin" })])]);
    expect((await r.listForUsers(["bob"])).get("bob")?.[0]?.timezone).toBe(
      "Europe/Berlin",
    );
  });
});
