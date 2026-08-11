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
 * **The SurrealQL was verified against the pinned engine
 * (surrealdb/surrealdb:v3.1.3), not just asserted here.** Confirmed on a real
 * database: `DELETE … RETURN BEFORE` returns the row to the first caller and
 * nothing to the second; the delete-then-create pair satisfies the UNIQUE
 * identity index inside one transaction and reports the displaced owner; and a
 * transaction's results arrive one per statement with BEGIN answering first,
 * which is the offset the index arithmetic uses.
 */

interface Call {
  sql: string;
  params: Record<string, unknown>;
}

function repo(script: unknown[]) {
  const calls: Call[] = [];
  let i = 0;
  const db = {
    query: async (sql: string, params: Record<string, unknown> = {}) => {
      calls.push({ sql, params });
      const next = script[i++];
      if (next instanceof Error) throw next;
      return next ?? [[]];
    },
  };
  return {
    r: new IntegrationLinkRepository({ getDb: () => db as never } as never),
    calls,
  };
}

/** The engine's transaction answer: one result per statement, BEGIN first. */
const tx = (...perStatement: unknown[]) => [null, ...perStatement, null];

describe("IntegrationLinkRepository.consumeRequest — single use", () => {
  it("reads and burns the code in one statement", async () => {
    const { r, calls } = repo([
      [
        [
          {
            codeHash: "h1",
            platform: "discord",
            platformUserId: "99",
            expiresAt: "2026-08-11T09:10:00.000Z",
            createdAt: "2026-08-11T09:00:00.000Z",
          },
        ],
      ],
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
    const { r, calls } = repo([[[]]]);
    await r.consumeRequest("h1");
    expect(calls[0]?.sql).not.toContain("expiresAt");
  });

  it("answers null for a code nobody issued", async () => {
    const { r } = repo([[[]]]);
    expect(await r.consumeRequest("nope")).toBeNull();
  });
});

describe("IntegrationLinkRepository.createRequest — bounded by design", () => {
  it("sweeps what has expired in the same write that adds one", async () => {
    // Opportunistic rather than a cron: these rows are single-use and ten
    // minutes old at most, so the one write that creates them can also be the
    // thing that keeps the table bounded.
    const { r, calls } = repo([tx([], [])]);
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
    const { r, calls } = repo([tx([], [])]);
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
    const { r, calls } = repo([tx(displaced, created)]);
    await r.upsertLink("bob", { platform: "discord", platformUserId: "99" });
    const sql = calls[0]?.sql ?? "";
    expect(calls).toHaveLength(1);
    expect(sql.startsWith("BEGIN TRANSACTION;")).toBe(true);
    // Interrupted between the two, the platform account would be linked to
    // NOBODY — and no later write repairs that, because the link it would have
    // replaced is already gone.
    expect(sql).toContain("DELETE integration_link WHERE platform =");
    expect(sql).toContain("CREATE type::record('integration_link', $lid)");
  });

  it("reports the account that just lost the link", async () => {
    const { r, calls } = repo([tx(displaced, created)]);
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
    const { r } = repo([
      tx(
        [{ id: "l1", user: "bob", platform: "discord", platformUserId: "99" }],
        created,
      ),
    ]);
    const out = await r.upsertLink("bob", {
      platform: "discord",
      platformUserId: "99",
    });
    expect(out.displacedUserId).toBeUndefined();
  });

  it("carries the approval's timezone onto the link", async () => {
    const { r, calls } = repo([tx([], created)]);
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
    const { r, calls } = repo([tx([], created)]);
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
      [
        [
          {
            id: "l2",
            user: "bob",
            platform: "discord",
            platformUserId: "99",
            createdAt: "2026-08-11T09:00:00.000Z",
          },
        ],
      ],
    ]);
    const out = await r.findByIdentity("discord", "99");
    expect(out?.user).toBe("bob");
    expect(calls[0]?.sql).toContain(
      "platform = $platform AND platformUserId =",
    );
  });

  it("scopes a disconnect to its owner, so an id alone reaches nothing", async () => {
    const { r, calls } = repo([[[]]]);
    await r.deleteById("bob", "l2");
    expect(calls[0]?.sql).toContain("user = $uid");
    expect(calls[0]?.params.uid).toBe("bob");
  });

  it("stamps a use without re-asserting the owner", async () => {
    // The caller has just resolved this link BY identity and is about to act as
    // its owner; a `user` clause here would only restate the row it was handed.
    const { r, calls } = repo([[[]]]);
    await r.touchLastUsed("l2");
    expect(calls[0]?.sql).toContain("lastUsedAt = $now");
    expect(calls[0]?.params.lid).toBe("l2");
  });
});
