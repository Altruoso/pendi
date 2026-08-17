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
 * ## Why there are THREE exemption lists and not one
 *
 * There used to be one, `NOT_USER_OWNED`, and it silenced every guard at once.
 * It mixed unrelated excuses — "this table holds nothing belonging to a user"
 * and "this table holds user data but is purged by a bespoke predicate" — so a
 * table listed for the second reason was also excused from the first, and the
 * guard that asks "is this purged AT ALL" stopped applying to it. Deleting
 * `tracker_comparison_member` from {@link USER_PURGE_TABLES} together with its
 * delete statement left a table full of user data purged by nothing, and the
 * whole suite still passed.
 *
 * So each list below grants exactly ONE excuse, and each guard names the list
 * it consults:
 *
 *  - {@link NOT_USER_DATA} — no row belongs to one user. Excuses being purged.
 *  - {@link SURVIVES_DELETION} — rows DO name a user and must survive anyway.
 *    Excuses being purged, and forbids it.
 *  - {@link PURGED_WITHOUT_USER_PREDICATE} — user data, purged along an axis
 *    that is not a `user` column. Excuses only the SHAPE of the predicate, and
 *    still requires the delete to exist.
 *
 * The first two would collapse back into one list under any name broad enough
 * to hold both — "not purged" — and that name is what let `deleted_user` and
 * `billing_timeline` sit beside the shared catalogs with the instruction "if it
 * holds user data, put it in the purge" written above them. Nothing is excused
 * twice, and "the lists disagree" is itself a failure; see the consistency test.
 */

/**
 * Declared tables where NO ROW BELONGS TO ONE USER: shared catalogs,
 * deployment-wide configuration, and ledgers keyed by something other than a
 * person.
 *
 * The ONLY thing membership here excuses is being purged, and the excuse is
 * "there is nothing here of anybody's to purge". A table listed here must not
 * appear in {@link USER_PURGE_TABLES} — if it turns out to hold one user's
 * data, it belongs in the purge rather than on this list.
 *
 * That instruction is safe to apply literally ONLY because the tables it would
 * be catastrophic for are not here. A row that names a user and must survive
 * anyway goes on {@link SURVIVES_DELETION}, whose excuse is the opposite one.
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
  // by a user.
  "billing_event",
  // A pending link approval names a PLATFORM account and no Pendi user — none
  // exists until somebody approves it — so there is no `user` column to purge
  // by. The rows are single-use and swept by the start flow; see the comment
  // beside the integration statements in purge.ts.
  "integration_link_request",
]);

/**
 * Tables that DO name one user and must NOT be purged anyway.
 *
 * This is the inverse excuse to {@link NOT_USER_DATA}'s, and it is separate
 * precisely because the two must never be read as one. Every table here carries
 * a `user` column — `deleted_user` is UNIQUE on it, `billing_timeline` is
 * indexed on `user, at` — so "holds user data, therefore purge it" is exactly
 * the wrong conclusion to draw about them, and drawing it on `billing_timeline`
 * would destroy the durable record of what a person was charged and refunded:
 * the one deletion purge.ts's header forbids outright.
 *
 * Membership here excuses being purged AND requires not being purged, which the
 * consistency test enforces in both directions.
 */
const SURVIVES_DELETION = new Set([
  // Written BY deletion and outliving it: the tombstone is how surviving group
  // history renders a departed sender. Purging it would undo the purge's own
  // record that the account is gone.
  "deleted_user",
  // Money-safety (see the purge.ts header). The timeline is the durable record
  // of what was charged and refunded; the other two are what stop a deleted and
  // recreated account from drawing a second free trial.
  "trial_ledger",
  "billing_cancel_tombstone",
  "billing_timeline",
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
 * Note what is NOT here, and why the list is this short. Every JOIN table —
 * `circle_member`, `project_member`, `tracker_comparison_member`,
 * `media_comparison_member` — deletes the departing user's own rows through
 * `WHERE user = $uid OR <parent> IN (…)`. The parent branch is what takes the
 * rows of the groups they OWNED; the first branch is what takes their
 * membership in everybody else's, and that branch is a by-user purge. They are
 * held to the guard below like any other table. So are
 * `availability_window`, `availability_grant`, `message_reaction` and
 * `conversation_read`, which were once described as "handled by bespoke
 * statements" and never were.
 *
 * What remains here genuinely has no `user` column to purge by.
 */
const PURGED_WITHOUT_USER_PREDICATE = new Set([
  // Owned by `owner`; the rows hanging off them are collected through it.
  "circle",
  "invite",
  "hangout",
  // Two-sided rows: neither column is named `user`.
  "friendship",
  "meetup",
  "user_block",
  // Named by a role column rather than by `user`.
  "content_report",
  "story_view",
  // `sender`, and the circle threads reached through their owner.
  "message",
  // The comparison row itself carries `owner`, and is deleted through the id
  // list gathered while the owning circle still exists. Both MEMBER tables are
  // deliberately absent: those purge by `user`.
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
  // Anchored at the front and terminated by a WHITESPACE boundary, not a
  // substring match: `DELETE story_view …` contains "story", so `includes`
  // would still pass after `DELETE story` was removed. The boundary is `\s`
  // rather than a literal space so that a statement wrapping between its table
  // name and its WHERE still matches — the same formatting independence
  // {@link purgesByUser} needs, and for the same reason.
  const byPredicate = new RegExp(`^DELETE ${table}\\s`);
  return STATEMENTS.filter(
    (s) =>
      byPredicate.test(s) || s.startsWith(`DELETE type::record('${table}',`),
  );
}

/** The two spellings of "this row's own `user` column names the departing
 *  user" — the bare predicate, and `purge.ts`'s `USER_WHERE`, which also
 *  accepts a `user:⟨id⟩` record link. */
const BY_USER_DISJUNCTS = new Set([
  "user = $uid",
  "(user = $uid OR user = type::record('user', $uid))",
]);

/** A statement's WHERE clause, whitespace-normalised; `null` if it has none. */
function whereClause(statement: string): string | null {
  const m = /\sWHERE\s([\s\S]+);$/.exec(statement.trim());
  return m ? (m[1] as string).replace(/\s+/g, " ").trim() : null;
}

/**
 * Split a WHERE clause on its TOP-LEVEL `OR`s — the ones that widen what the
 * statement deletes — leaving any `OR` nested inside parentheses alone.
 *
 * Depth matters in both directions. `USER_WHERE` is itself parenthesised, so it
 * survives as ONE disjunct rather than being torn in half; and a subquery's own
 * `WHERE … OR …` is at depth ≥ 1, so it never contributes a disjunct of the
 * outer statement.
 */
function topLevelDisjuncts(where: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < where.length; i++) {
    const c = where[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (
      depth === 0 &&
      where.startsWith("OR ", i) &&
      where[i - 1] === " "
    ) {
      out.push(where.slice(start, i));
      start = i + 3;
    }
  }
  out.push(where.slice(start));
  return out.map((d) => d.trim());
}

/**
 * Whether `table` is purged by the departing user's OWN column, rather than
 * only through some parent row that may already be gone.
 *
 * Two forms count. A top-level disjunct that IS the by-user predicate, and —
 * for the tables keyed on the user id itself — `type::record('<t>', $uid)`,
 * where the record id IS the user id and the delete is as direct as a predicate
 * can be.
 *
 * **Read as disjuncts, and matched WHOLE.** Both halves of that are load-bearing
 * and each was a real hole in an earlier revision of this file, which asked only
 * whether the statement text contained `user = $uid` and lacked `SELECT VALUE`:
 *
 *  - **A by-user branch beside a parent-row branch still purges by user.**
 *    `project_member` and `circle_member` both read
 *    `WHERE user = $uid OR <parent> IN (SELECT VALUE …)`; the substring veto saw
 *    the subquery and rejected them, so they were parked on
 *    {@link PURGED_WITHOUT_USER_PREDICATE} and excused from the very property
 *    this file generalises. Deleting the `user = $uid OR` from either one — which
 *    strands every membership row of somebody who joined another person's
 *    project or circle — left the suite green.
 *  - **A narrowing `AND` is not a by-user purge.** `WHERE user = $uid AND
 *    archived = true` contains the substring and deletes a fraction of the rows.
 *    A conjunct defeats "deletion independent of any parent" exactly as
 *    completely as a subquery does, so a disjunct has to match whole rather than
 *    merely contain.
 *
 * Matching disjuncts rather than grepping also removes a formatting dependency:
 * whether a parent-row branch spells its subquery inline or through a hoisted
 * `LET` changes the statement text and changes nothing about what it deletes,
 * and it no longer changes this answer either.
 */
function purgesByUser(table: string): boolean {
  return deletesFor(table).some((s) => {
    if (s.startsWith(`DELETE type::record('${table}', $uid)`)) return true;
    const where = whereClause(s);
    return (
      where != null &&
      topLevelDisjuncts(where).some((d) => BY_USER_DISJUNCTS.has(d))
    );
  });
}

describe("user purge — completeness", () => {
  const tables = declaredTables();

  it("reads the schema back (guards the extraction itself)", () => {
    expect(tables.length).toBeGreaterThan(50);
    expect(tables).toContain("profile");
  });

  it("covers every user-owned table the schema declares", () => {
    const missing = tables.filter(
      (t) =>
        !USER_PURGE_TABLES.has(t) &&
        !NOT_USER_DATA.has(t) &&
        !SURVIVES_DELETION.has(t),
    );
    expect(
      missing,
      `these tables are declared but neither purged nor exempted: ${missing.join(", ")}`,
    ).toEqual([]);
  });

  it("has a delete statement for every table it claims to purge", () => {
    const withoutStatement = [...USER_PURGE_TABLES].filter(
      (t) => !deletesFor(t).length,
    );
    expect(withoutStatement).toEqual([]);
  });

  /**
   * The guard that makes the three exemption lists mean what they say.
   *
   * Without it the lists drift into granting each other's excuse, which is
   * exactly how the single `NOT_USER_OWNED` set hid an unpurged table: a name
   * in the wrong list is a silent exemption from a guard nobody meant to waive.
   */
  it("keeps the exemptions from excusing each other", () => {
    // No table may hold two excuses at once — each list answers a different
    // question, and a table that appears twice has had one of them assumed.
    const lists: Array<[string, ReadonlySet<string>]> = [
      ["NOT_USER_DATA", NOT_USER_DATA],
      ["SURVIVES_DELETION", SURVIVES_DELETION],
      ["PURGED_WITHOUT_USER_PREDICATE", PURGED_WITHOUT_USER_PREDICATE],
    ];
    for (const [aName, a] of lists) {
      for (const [bName, b] of lists) {
        if (aName >= bName) continue;
        const both = [...a].filter((t) => b.has(t));
        expect(
          both,
          `in both ${aName} and ${bName}: ${both.join(", ")}`,
        ).toEqual([]);
      }
    }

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
    const ghosts = [
      ...NOT_USER_DATA,
      ...SURVIVES_DELETION,
      ...PURGED_WITHOUT_USER_PREDICATE,
    ].filter((t) => !declared.has(t));
    expect(
      ghosts,
      `exempted but no longer declared in the schema: ${ghosts.join(", ")}`,
    ).toEqual([]);
  });

  /**
   * Every table that must outlive the account, not only the money ones.
   *
   * `deleted_user` had no backstop while it sat among the tables claiming to
   * hold no user data: it names exactly one person (UNIQUE on `user`), and the
   * neighbouring instruction "if it holds user data, put it in the purge" would
   * have deleted the purge's own record that the account is gone.
   */
  it("never purges the tables that must survive deletion", () => {
    for (const t of SURVIVES_DELETION) {
      expect(USER_PURGE_TABLES.has(t), `${t} is listed as purged`).toBe(false);
      expect(deletesFor(t), `${t} has a delete statement`).toEqual([]);
    }
    // Named explicitly as well, so the money-safety three cannot leave the set
    // above without this line being deleted on purpose.
    for (const t of [
      "trial_ledger",
      "billing_cancel_tombstone",
      "billing_timeline",
    ]) {
      expect(SURVIVES_DELETION.has(t), t).toBe(true);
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
