import { describe, expect, it } from "vitest";
import { STATEMENTS, USER_PURGE_TABLES } from "./purge.js";
import { defineCoreSchema } from "./schema.js";

/**
 * Account deletion is a privacy-policy commitment, not a nice-to-have, and it
 * has no natural test surface — the statement list is prose until something
 * reads it. These are the structural checks that catch the failure mode this
 * list is actually prone to: a table declared in the schema, listed as
 * user-owned, and then purged by a predicate that cannot reach every row.
 *
 * ## Why there are TWO exemption lists and not one
 *
 * There used to be one, `NOT_USER_OWNED`, and it silenced every guard at once.
 * It mixed two unrelated excuses — "this table holds nothing belonging to a
 * user" and "this table holds user data but is purged by a bespoke predicate" —
 * so a table listed for the second reason was also excused from the first, and
 * the guard that asks "is this purged AT ALL" stopped applying to it. Deleting
 * `tracker_comparison_member` from {@link USER_PURGE_TABLES} together with its
 * delete statement left a table full of user data purged by nothing, and the
 * whole suite still passed.
 *
 * So each list below grants exactly one excuse, and each guard names the list
 * it consults. {@link NOT_USER_DATA} excuses a table from being purged;
 * {@link PURGED_WITHOUT_USER_PREDICATE} excuses only the SHAPE of the predicate
 * and still requires the delete to exist. Nothing is excused from both, and
 * "the two lists disagree" is itself a failure — see the consistency test.
 */

/**
 * Declared tables that hold nothing scoped to a single user: shared catalogs,
 * infrastructure, and the records that outlive the account on purpose.
 *
 * The ONLY thing membership here excuses is being purged. A table listed here
 * must not appear in {@link USER_PURGE_TABLES} at all — if it turns out to hold
 * user data, it belongs in the purge rather than on this list.
 */
const NOT_USER_DATA = new Set([
  // Shared catalogs and infrastructure — one row set for the deployment, not
  // one per person.
  "feed",
  "feed_item",
  "media_release",
  "config",
  "access_code",
  "llm_config",
  "llm_metric",
  "billing_webhook_health",
  "billing_alert",
  // Webhook idempotency ledger, keyed by the provider's event id rather than
  // by a user; retained for money-safety like the other billing tables.
  "billing_event",
  // Written BY deletion and outliving it: the tombstone is how surviving group
  // history renders a departed sender. Purging it would undo the purge's own
  // record that the account is gone.
  "deleted_user",
  // Money-safety: these deliberately SURVIVE deletion (see purge.ts header).
  "trial_ledger",
  "billing_cancel_tombstone",
  "billing_timeline",
  // A pending link approval names a PLATFORM account and no Pendi user — none
  // exists until somebody approves it — so there is no `user` column to purge
  // by. The rows are single-use and swept by the start flow; see the comment
  // beside the integration statements in purge.ts.
  "integration_link_request",
]);

/**
 * Tables that DO hold user data and MUST be purged, but whose delete cannot be
 * a plain `user = $uid` because the row is owned along a different axis — a
 * circle's owner, a friendship's two sides, a story's author, a composite id.
 *
 * The ONLY thing membership here excuses is the SHAPE of the predicate. A table
 * listed here is still required to be in {@link USER_PURGE_TABLES} and still
 * required to have a delete statement, so it can never quietly stop being
 * purged the way `tracker_comparison_member` could under the old single list.
 *
 * Note what is NOT here: `tracker_comparison_member`, `media_comparison_member`,
 * `availability_window`, `availability_grant`, `message_reaction` and
 * `conversation_read` were all once described as "handled by bespoke
 * statements", and none of them are — every one purges by its own `user`
 * column. They are held to the by-user guard below like any other table.
 */
const PURGED_WITHOUT_USER_PREDICATE = new Set([
  // Owned by `owner`, with their members/threads collected through it.
  "circle",
  "circle_member",
  "invite",
  "hangout",
  "message",
  // Two-sided rows: neither column is named `user`.
  "friendship",
  "meetup",
  "user_block",
  // Named by a role column rather than by `user`.
  "content_report",
  "story_view",
  "project_member",
  // The comparison row itself carries `owner`, and is deleted through the id
  // list gathered while the owning circle still exists. Its MEMBER table is
  // deliberately absent from this list: that one does purge by `user`.
  "tracker_comparison",
  "media_comparison",
  // Keyed by a composite record id that begins with the user id.
  "day_copy",
]);

function declaredTables(): string[] {
  // defineCoreSchema is one template literal; read the table names back out of
  // it rather than maintaining a second list that can drift from the first.
  const captured: string[] = [];
  const fakeDb = {
    query: (sql: string) => {
      for (const m of sql.matchAll(
        /DEFINE TABLE IF NOT EXISTS (\w+) SCHEMALESS/g,
      )) {
        captured.push(m[1] as string);
      }
      return Promise.resolve([]);
    },
  };
  // biome-ignore lint/suspicious/noExplicitAny: structural stub, not a Surreal.
  void defineCoreSchema(fakeDb as any);
  return captured;
}

/** Every delete statement aimed at `table`, in both legal forms. */
function deletesFor(table: string): string[] {
  // Anchored, not a substring match: `DELETE story_view …` contains "story",
  // so `includes` would still pass after `DELETE story` was removed.
  return STATEMENTS.filter(
    (s) =>
      s.startsWith(`DELETE ${table} `) ||
      s.startsWith(`DELETE type::record('${table}',`),
  );
}

/**
 * Whether `table` is purged by the departing user's OWN column, rather than
 * through some parent row that may already be gone.
 *
 * Two forms count. A predicate naming `user = $uid` directly, and — for the
 * tables keyed on the user id itself — `type::record('<t>', $uid)`, where the
 * record id IS the user id and the delete is therefore as direct as a predicate
 * can be. A statement that reaches rows through a `SELECT VALUE` subquery does
 * not count: that is the parent-row route this whole file exists to forbid.
 */
function purgesByUser(table: string): boolean {
  return deletesFor(table).some(
    (s) =>
      s.startsWith(`DELETE type::record('${table}', $uid)`) ||
      (s.includes("user = $uid") && !s.includes("SELECT VALUE")),
  );
}

describe("user purge — completeness", () => {
  const tables = declaredTables();

  it("reads the schema back (guards the extraction itself)", () => {
    expect(tables.length).toBeGreaterThan(50);
    expect(tables).toContain("profile");
  });

  it("covers every user-owned table the schema declares", () => {
    const missing = tables.filter(
      (t) => !USER_PURGE_TABLES.has(t) && !NOT_USER_DATA.has(t),
    );
    expect(
      missing,
      `these tables are declared but neither purged nor exempted as non-user data: ${missing.join(", ")}`,
    ).toEqual([]);
  });

  it("has a delete statement for every table it claims to purge", () => {
    const withoutStatement = [...USER_PURGE_TABLES].filter(
      (t) => !deletesFor(t).length,
    );
    expect(withoutStatement).toEqual([]);
  });

  /**
   * The guard that makes the two exemption lists mean what they say.
   *
   * Without it the lists can drift into granting each other's excuse, which is
   * exactly how the single `NOT_USER_OWNED` set hid an unpurged table: a name
   * in the wrong list is a silent exemption from a guard nobody meant to waive.
   */
  it("keeps the two exemptions from excusing each other", () => {
    const bothLists = [...PURGED_WITHOUT_USER_PREDICATE].filter((t) =>
      NOT_USER_DATA.has(t),
    );
    expect(
      bothLists,
      `a table cannot be both non-user data and user data purged bespokely: ${bothLists.join(", ")}`,
    ).toEqual([]);

    // Holding user data means being purged. This is the clause that would have
    // caught dropping a table from USER_PURGE_TABLES and its statement together.
    const notPurged = [...PURGED_WITHOUT_USER_PREDICATE].filter(
      (t) => !USER_PURGE_TABLES.has(t),
    );
    expect(
      notPurged,
      `exempted from the by-user predicate but purged by nothing: ${notPurged.join(", ")}`,
    ).toEqual([]);

    // Holding NO user data means not being purged.
    const purgedAnyway = [...NOT_USER_DATA].filter((t) =>
      USER_PURGE_TABLES.has(t),
    );
    expect(
      purgedAnyway,
      `claimed to hold no user data yet purged: ${purgedAnyway.join(", ")}`,
    ).toEqual([]);

    // A stale exemption is how an excuse outlives its reason.
    const declared = new Set(tables);
    const ghosts = [...NOT_USER_DATA, ...PURGED_WITHOUT_USER_PREDICATE].filter(
      (t) => !declared.has(t),
    );
    expect(
      ghosts,
      `exempted but no longer declared in the schema: ${ghosts.join(", ")}`,
    ).toEqual([]);
  });

  it("never purges the tables that must survive for money-safety", () => {
    for (const t of [
      "trial_ledger",
      "billing_cancel_tombstone",
      "billing_timeline",
    ]) {
      expect(USER_PURGE_TABLES.has(t), t).toBe(false);
      expect(
        STATEMENTS.some((s) => s.startsWith(`DELETE ${t} `)),
        t,
      ).toBe(false);
    }
  });

  /**
   * The regression this file exists for, as a property over every purged table
   * rather than a spot-check of the three that first broke.
   *
   * A cadence reachable only through its parent project survives account
   * deletion once that project is gone — it carries user-authored text and is
   * then unreachable by every repair path. Purging by `user` is what makes a
   * row's deletion independent of its parent's lifetime, so any table that can
   * purge that way must, and any table that genuinely cannot has to say so by
   * name in {@link PURGED_WITHOUT_USER_PREDICATE}.
   */
  it("purges user-owned tables by user, never through a parent row", () => {
    const throughParent = [...USER_PURGE_TABLES]
      .filter((t) => !PURGED_WITHOUT_USER_PREDICATE.has(t))
      .filter((t) => !purgesByUser(t));
    expect(
      throughParent,
      `these purge through a parent row instead of by user: ${throughParent.join(", ")}`,
    ).toEqual([]);

    // The three that first broke, named so the regression keeps its own record.
    for (const t of ["time_slice", "project_cadence", "progress_event"]) {
      expect(USER_PURGE_TABLES.has(t), `${t} is not purged at all`).toBe(true);
      expect(PURGED_WITHOUT_USER_PREDICATE.has(t), t).toBe(false);
      expect(purgesByUser(t), `${t} no longer purges by user`).toBe(true);
    }
  });
});
