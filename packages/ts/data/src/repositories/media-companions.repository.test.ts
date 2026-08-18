import { describe, expect, it } from "vitest";
import { TrackedMediaRepository } from "./media.repository";

/**
 * "Who else is watching this" — the one read in the playlist that reports other
 * people, and therefore the only one where a mistake is a privacy incident
 * rather than a bug.
 *
 * A playlist is private. The question is about other people's private data, so
 * the design answer was to make the gate structural rather than procedural:
 *
 *  - **The candidate set is an ARGUMENT**, so the method cannot answer without
 *    being handed an already-consented list. There is no page size, offset or
 *    title that walks it into strangers. (Contrast `usersTracking`, which asks
 *    the same question of the whole deployment and is safe only because its one
 *    caller notifies each returned user about their OWN row.)
 *  - **The symmetry is enforced HERE, not by the caller.** Both sides must have
 *    opted in per title, and that clause is the one the whole privacy model was
 *    invented around — so it is a query and a branch, not a comment asking a
 *    service to remember. A viewer who has not opened this title is told about
 *    nobody, however open their friends are.
 *
 * These are the tests for that gate. Every one of them is a case where the
 * method returning MORE would be the failure.
 */

interface Call {
  sql: string;
  params: Record<string, unknown>;
}

function repo(...results: unknown[][]) {
  const calls: Call[] = [];
  let i = 0;
  const db = {
    query: (sql: string, params: Record<string, unknown> = {}) => {
      calls.push({ sql, params });
      return Promise.resolve([results[i++] ?? []]);
    },
  };
  return {
    r: new TrackedMediaRepository({ getDb: () => db as never } as never),
    calls,
  };
}

/** Rows come back as `{ user }` — only the ids, never a shred of progress. */
const open = (...users: string[]) => users.map((user) => ({ user }));

describe("openCompanions — the symmetry clause", () => {
  it("answers with nobody when the VIEWER has not opened this title", async () => {
    // The friends are open; the viewer is not. Nobody learns what is on
    // somebody's playlist without being findable on it themselves, so the
    // honest answer is empty rather than a one-way window.
    const { r } = repo(open("f1", "f2"));
    expect(
      await r.openCompanions("anilist", "1", "viewer", ["f1", "f2"]),
    ).toEqual([]);
  });

  it("answers with the open friends once the viewer is open too", async () => {
    const { r } = repo(open("viewer", "f1", "f2"));
    const out = await r.openCompanions("anilist", "1", "viewer", ["f1", "f2"]);
    expect(out.sort()).toEqual(["f1", "f2"]);
  });

  it("returns only the friends who are themselves open", async () => {
    // f2 tracks the title but has not opened it, so it never comes back from
    // the predicate and must not appear.
    const { r } = repo(open("viewer", "f1"));
    expect(
      await r.openCompanions("anilist", "1", "viewer", ["f1", "f2"]),
    ).toEqual(["f1"]);
  });

  it("never reports the viewer to themselves", async () => {
    // A caller that leaves the viewer in its own friend list (or a friend list
    // built from a self-friendship row) must not produce "you are also
    // watching this".
    const { r } = repo(open("viewer", "f1"));
    const out = await r.openCompanions("anilist", "1", "viewer", [
      "viewer",
      "f1",
    ]);
    expect(out).toEqual(["f1"]);
  });

  it("costs one query, with the viewer riding in the same lookup", async () => {
    // The symmetry check is a set membership rather than a round trip, which is
    // the reason it could be moved out of a comment and into the code.
    const { r, calls } = repo(open("viewer", "f1"));
    await r.openCompanions("anilist", "1", "viewer", ["f1"]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.params.uids).toEqual(["viewer", "f1"]);
  });

  it("does not duplicate the viewer when they are already a candidate", async () => {
    const { r, calls } = repo(open("viewer", "f1"));
    await r.openCompanions("anilist", "1", "viewer", ["viewer", "f1"]);
    expect(calls[0]!.params.uids).toEqual(["viewer", "f1"]);
  });
});

describe("openCompanions — the candidate gate", () => {
  it("asks nothing at all for an empty candidate list", async () => {
    // No friends means no question. Emitting a query with an empty `IN` would
    // be a scan of the title across the deployment for an answer that is empty
    // by construction.
    const { r, calls } = repo();
    expect(await r.openCompanions("anilist", "1", "viewer", [])).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it("drops anybody the caller did not name, even if the row came back", async () => {
    // Defence in depth: the predicate is the gate, and re-reading it in TS
    // costs nothing next to the thing it protects. A stranger reaching this
    // array is the failure the whole method exists to prevent.
    const { r } = repo(open("viewer", "f1", "stranger"));
    expect(await r.openCompanions("anilist", "1", "viewer", ["f1"])).toEqual([
      "f1",
    ]);
  });

  it("skips a row whose user column is not a plain id string", async () => {
    // `track` is the single write choke and always writes a string; anything
    // else is a shape this method declines to guess at, exactly as
    // `usersTracking` does.
    const { r } = repo([{ user: "viewer" }, { user: { id: "f1" } }]);
    expect(await r.openCompanions("anilist", "1", "viewer", ["f1"])).toEqual(
      [],
    );
  });

  it("filters on the title AND the opt-in in the query itself", async () => {
    const { r, calls } = repo(open("viewer"));
    await r.openCompanions("anilist", "1", "viewer", ["f1"]);
    const sql = calls[0]!.sql.replace(/\s+/g, " ");
    expect(sql).toContain("user IN $uids");
    expect(sql).toContain("provider = $provider");
    expect(sql).toContain("externalId = $eid");
    expect(sql).toContain("openToCompany = true");
    // Only the ids leave the database. Nothing about where anybody has got to
    // is selected, so a discovery answer cannot leak a position even by
    // accident downstream.
    expect(sql).toContain("SELECT user FROM tracked_media");
    expect(sql).not.toContain("watchedEpisodes");
  });
});

describe("setOpenToCompany — the only door onto the switch", () => {
  it("scopes the write by user, so a foreign row id is a no-op", async () => {
    const { r, calls } = repo([]);
    await r.setOpenToCompany("u1", "m1", true);
    const sql = calls[0]!.sql.replace(/\s+/g, " ");
    expect(sql).toContain("UPDATE tracked_media MERGE { openToCompany: $v }");
    expect(sql).toContain("meta::id(id) = $tid");
    expect(sql).toContain("user = $uid");
    expect(calls[0]!.params).toMatchObject({ tid: "m1", uid: "u1", v: true });
  });

  it("stores false rather than unsetting it", async () => {
    // Absent and false mean the same thing to every reader, but MERGE cannot
    // remove a key — so an unset would need a second statement, and withdrawing
    // consent is the one operation that must never depend on one landing.
    const { r, calls } = repo([]);
    await r.setOpenToCompany("u1", "m1", false);
    expect(calls[0]!.params.v).toBe(false);
  });
});
