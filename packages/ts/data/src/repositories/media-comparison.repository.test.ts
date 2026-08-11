import { describe, expect, it } from "vitest";
import {
  MediaComparisonMemberRepository,
  MediaComparisonRepository,
} from "./media-comparison.repository";

/**
 * The two tables behind watching a title together, pinned at the SQL they emit.
 *
 * A repository layer this thin has no behaviour of its own to test — which is
 * exactly why the things that DO go wrong here are silent. Four of them, and
 * all four are invisible to `tsc`:
 *
 *  - **A member SELECT that forgets a column.** Every read lists its columns
 *    explicitly, so a column added to the row type and not to all four lists is
 *    dropped on every read. For `kind` that turns every watcher back into a
 *    participant, with nothing to show for it.
 *  - **A write that splits what must be one statement.** Binding IS the upgrade
 *    from watcher to participant; if `media` and `kind` land in separate
 *    statements there is a window where somebody has a copy bound and is still
 *    contributing nothing, and a failure between the two makes it permanent.
 *  - **A read that forgets to scope by user.** `listByMedia` runs on somebody
 *    else's write path, so an unscoped predicate turns one person's progress
 *    into another person's.
 *  - **An accept that touches `kind`.** A watcher accepting must not be able to
 *    rewrite what they were invited AS, and a participant reaching the watcher
 *    door must not be silently downgraded.
 *
 * The fakes answer in the shape the SDK really answers in for these calls:
 * `db.query()` resolves to one entry per statement, and every read here
 * destructures `[rows]`.
 */

interface Call {
  sql: string;
  params: Record<string, unknown>;
}

function fake(...results: unknown[][]) {
  const calls: Call[] = [];
  let i = 0;
  const db = {
    query: (sql: string, params: Record<string, unknown> = {}) => {
      calls.push({ sql, params });
      return Promise.resolve([results[i++] ?? []]);
    },
  };
  return { handle: { getDb: () => db as never } as never, calls };
}

function comparisons(...results: unknown[][]) {
  const { handle, calls } = fake(...results);
  return { r: new MediaComparisonRepository(handle), calls };
}

function members(...results: unknown[][]) {
  const { handle, calls } = fake(...results);
  return { r: new MediaComparisonMemberRepository(handle), calls };
}

/** Whitespace in these statements is cosmetic; the shape is not. */
const flat = (sql: string) => sql.replace(/\s+/g, " ").trim();

const MEMBER_COLUMNS = [
  "comparison",
  "user",
  "media",
  "status",
  "role",
  "kind",
  "joinedAt",
];

const memberRow = {
  comparison: "c1",
  user: "u1",
  media: "m1",
  status: "accepted",
  role: "owner",
  kind: "participant",
  joinedAt: "2026-08-01T00:00:00.000Z",
};

// ── The membership row: what every read must carry ───────────────────────────

describe("every member SELECT lists the same columns", () => {
  /**
   * The regression is a column added to `MediaComparisonMemberRow` and to three
   * of the four lists. Nothing fails; the fourth read just quietly answers with
   * a hole in it. Enumerating the reads here means adding a fifth one without
   * its columns fails too.
   */
  it("names all seven on each of the four reads", async () => {
    const { r, calls } = members(
      [memberRow],
      [memberRow],
      [memberRow],
      [memberRow],
    );
    await r.get("c1", "u1");
    await r.listByComparison("c1");
    await r.listByUser("u1");
    await r.listByMedia("u1", "m1");

    expect(calls).toHaveLength(4);
    for (const { sql } of calls) {
      for (const column of MEMBER_COLUMNS) {
        expect(flat(sql), `${column} missing from: ${flat(sql)}`).toContain(
          column,
        );
      }
      // A `SELECT *` would satisfy the loop above while abandoning the
      // convention the loop exists to protect.
      expect(flat(sql)).not.toContain("SELECT *");
    }
  });

  it("addresses one member by the composite natural id", async () => {
    // Joining twice is then unrepresentable: the second write lands on the same
    // record rather than adding a row a read would have to choose between.
    const { r, calls } = members([memberRow]);
    await r.get("c1", "u1");
    expect(flat(calls[0]!.sql)).toContain(
      "type::record('media_comparison_member', [$cid, $uid])",
    );
    expect(calls[0]!.params).toEqual({ cid: "c1", uid: "u1" });
  });
});

describe("listByMedia — the read on somebody else's write path", () => {
  it("scopes by user as well as media", async () => {
    // A tracked_media id already belongs to exactly one account, so this looks
    // redundant — it is not. A membership row that somehow named a media row
    // its user does not own would otherwise turn one person's marked episode
    // into another person's progress.
    const { r, calls } = members([memberRow]);
    await r.listByMedia("u1", "m1");
    expect(flat(calls[0]!.sql)).toContain("WHERE user = $uid AND media = $mid");
    expect(calls[0]!.params).toEqual({ mid: "m1", uid: "u1" });
  });

  it("reads in the same column order as the index it uses", async () => {
    /**
     * `media_comparison_member_user_media` is on (user, media), and this
     * predicate is written in that order to match it.
     *
     * **This is a READABILITY assertion, not a performance one, and the
     * distinction is the point.** Verified on the pinned 3.1.3: both predicate
     * orders normalise to the identical plan — the full two-column seek, no
     * filter — with literals and with bound params alike. The planner does not
     * read source order, and there is no prefix-seek-plus-filter alternative to
     * avoid.
     *
     * It is asserted anyway because a reader checking this query against the
     * index should not have to transpose it in their head, and because the
     * comment that used to sit here claimed the opposite and was believed.
     */
    const { r, calls } = members([memberRow]);
    await r.listByMedia("u1", "m1");
    const sql = flat(calls[0]!.sql);
    expect(sql.indexOf("user =")).toBeLessThan(sql.indexOf("media ="));
  });
});

// ── Writes that must not be split ────────────────────────────────────────────

describe("binding IS the upgrade, in one statement", () => {
  it("writes media and kind together", async () => {
    const { r, calls } = members([]);
    await r.bind("c1", "u1", "m1");
    expect(calls).toHaveLength(1);
    const sql = flat(calls[0]!.sql);
    expect(sql).toContain("media: $mid");
    expect(sql).toContain("kind: 'participant'");
    expect(calls[0]!.params).toEqual({ cid: "c1", uid: "u1", mid: "m1" });
  });

  it("offers no inverse — there is no unbind to call", () => {
    // A participant does not quietly stop showing their progress while carrying
    // on reading everybody else's; the exit for somebody who is done is to
    // leave. `kind` only ever moves watcher → participant.
    const names = Object.getOwnPropertyNames(
      MediaComparisonMemberRepository.prototype,
    );
    expect(names).not.toContain("unbind");
    expect(names).toContain("remove");
  });
});

describe("accepting", () => {
  it("accepts and binds in ONE statement, kind included", async () => {
    // Not sugar over setStatus + bind: those can land apart, and the state
    // between them is a member who counts as accepted while showing no
    // progress — which a failure between the two calls would make permanent.
    const { r, calls } = members([]);
    await r.acceptWithMedia("c1", "u1", "m1", "2026-08-10T00:00:00.000Z");
    expect(calls).toHaveLength(1);
    const sql = flat(calls[0]!.sql);
    for (const fragment of [
      "media: $mid",
      "kind: 'participant'",
      "status: 'accepted'",
      "joinedAt: $at",
    ]) {
      expect(sql).toContain(fragment);
    }
  });

  it("leaves kind untouched when a watcher accepts", async () => {
    // What somebody was invited AS was settled when the invitation was written.
    // Leaving the column alone also means this door can never silently
    // downgrade a participant who reached it by mistake.
    const { r, calls } = members([]);
    await r.acceptWithoutMedia("c1", "u1", "2026-08-10T00:00:00.000Z");
    const sql = flat(calls[0]!.sql);
    expect(sql).toContain("status: 'accepted'");
    expect(sql).toContain("joinedAt: $at");
    // Matched as column ASSIGNMENTS, not as bare words: the table is called
    // `media_comparison_member`, so a substring check for "media" passes and
    // fails for reasons that have nothing to do with the row.
    expect(sql).not.toContain("kind:");
    expect(sql).not.toContain("media:");
  });

  it("re-stamps joinedAt on both accept doors", async () => {
    // A watcher's row ages from the moment they accepted like everybody else's:
    // member ordering and the stewardship heir both read it.
    const { r, calls } = members([], []);
    await r.acceptWithMedia("c1", "u1", "m1", "2026-08-10T00:00:00.000Z");
    await r.acceptWithoutMedia("c1", "u2", "2026-08-11T00:00:00.000Z");
    expect(calls[0]!.params.at).toBe("2026-08-10T00:00:00.000Z");
    expect(calls[1]!.params.at).toBe("2026-08-11T00:00:00.000Z");
  });
});

describe("leaving removes the row rather than parking it", () => {
  it("deletes the member record outright", async () => {
    // Declining, leaving and being removed are one act, because none of them
    // leaves anything worth keeping — the same call `friendship` makes.
    const { r, calls } = members([]);
    await r.remove("c1", "u1");
    expect(flat(calls[0]!.sql)).toBe(
      "DELETE type::record('media_comparison_member', [$cid, $uid]);",
    );
  });

  it("cascades every member when the comparison goes", async () => {
    const { r, calls } = members([]);
    await r.removeAllForComparison("c1");
    expect(flat(calls[0]!.sql)).toContain(
      "DELETE media_comparison_member WHERE comparison = $cid",
    );
  });
});

// ── The comparison row ───────────────────────────────────────────────────────

const comparisonRow = {
  id: "c1",
  owner: "u1",
  scope: "friend",
  mediaKind: "anime",
  provider: "anilist",
  externalId: "1",
  title: "Frieren",
  createdAt: "2026-08-01T00:00:00.000Z",
};

describe("listByTitle — the read with no tracker analogue", () => {
  it("binds BOTH halves of the identity", async () => {
    // Catalog ids collide freely between catalogs, so neither half identifies
    // anything alone and a query on one of them is a query on the wrong thing.
    const { r, calls } = comparisons([comparisonRow]);
    await r.listByTitle("anilist", "1");
    const sql = flat(calls[0]!.sql);
    expect(sql).toContain("provider = $provider");
    expect(sql).toContain("externalId = $eid");
    expect(calls[0]!.params).toEqual({ provider: "anilist", eid: "1" });
  });

  it("answers across the deployment — it is a dedupe read, not a permission check", async () => {
    // Stated as a test because the name invites the opposite reading. A caller
    // must intersect this with the viewer's own membership before showing
    // anything.
    const { r, calls } = comparisons([comparisonRow]);
    await r.listByTitle("anilist", "1");
    expect(flat(calls[0]!.sql)).not.toContain("user");
  });
});

describe("patch — the display, and only the display", () => {
  it("merges just the keys it is given", async () => {
    const { r, calls } = comparisons([], [comparisonRow]);
    await r.patch("c1", { title: "Frieren: Beyond Journey's End" });
    expect(flat(calls[0]!.sql)).toContain("UPDATE media_comparison MERGE");
    expect(calls[0]!.params.__data).toEqual({
      title: "Frieren: Beyond Journey's End",
    });
  });

  it("carries an explicit null through, which is how the shared art is dropped", async () => {
    // MERGE cannot remove a key, but it can store a null, and `plain()` strips
    // nulls on read — so a nulled field comes back absent.
    const { r, calls } = comparisons([], [comparisonRow]);
    await r.patch("c1", { imageUrl: null });
    expect(calls[0]!.params.__data).toEqual({ imageUrl: null });
  });

  it("re-reads the row so the caller gets the fresh one", async () => {
    const { r, calls } = comparisons([], [comparisonRow]);
    const out = await r.patch("c1", { title: "x" });
    expect(calls).toHaveLength(2);
    expect(flat(calls[1]!.sql)).toContain("SELECT *, meta::id(id) AS id");
    expect(out?.title).toBe("Frieren");
  });
});

describe("the audience cascade", () => {
  it("removes every comparison scoped to a deleted circle", async () => {
    // A circle-scoped comparison outlives its circle as a group nobody is in
    // any more. Named for the COLUMN, not the kind — `listByCircle` would be
    // the per-audience naming the scope enum exists to keep out of this layer.
    const { r, calls } = comparisons([]);
    await r.removeByAudienceId("circle1");
    expect(flat(calls[0]!.sql)).toBe(
      "DELETE media_comparison WHERE audienceId = $aid;",
    );
    expect(calls[0]!.params).toEqual({ aid: "circle1" });
  });
});

describe("ids cross the boundary as plain strings", () => {
  it("exposes meta::id(id) rather than a record link", async () => {
    // Matching circle_member.circle and every other join column in this
    // package, so the purge's predicates and the index definitions read the
    // same values the repositories write.
    const { r, calls } = comparisons([comparisonRow]);
    const out = await r.byId("c1");
    expect(flat(calls[0]!.sql)).toContain("meta::id(id) AS id");
    expect(out?.id).toBe("c1");
  });

  it("short-circuits an empty byIds rather than emitting an empty IN", async () => {
    const { r, calls } = comparisons([comparisonRow]);
    expect(await r.byIds([])).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});
