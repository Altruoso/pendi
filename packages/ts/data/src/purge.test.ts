import { describe, expect, it } from "vitest";
import { STATEMENTS, USER_PURGE_TABLES } from "./purge.js";
import { defineCoreSchema } from "./schema.js";

/**
 * Structural guards over the account-deletion statement list, which has no
 * natural test surface: a table declared in the schema, listed as user-owned,
 * and then purged by a predicate that cannot reach every row.
 *
 * **Three exemption lists, each granting exactly ONE excuse.** A single list
 * grants them all at once, so a table parked on it for one reason is silently
 * excused the others — including the guard that asks "is this purged AT ALL":
 *
 *  - {@link NOT_USER_DATA} — no row belongs to one user. Excuses being purged.
 *  - {@link SURVIVES_DELETION} — rows DO name a user and must survive anyway.
 *    Excuses being purged, and forbids it.
 *  - {@link PURGED_WITHOUT_USER_PREDICATE} — user data, purged along an axis
 *    that is not a `user` column. Excuses only the SHAPE of the predicate, and
 *    still requires the delete to exist.
 *
 * Nothing may be excused twice, and "the lists disagree" is itself a failure.
 */

/**
 * Declared tables where NO ROW BELONGS TO ONE USER: shared catalogs,
 * deployment-wide configuration, and ledgers keyed by something other than a
 * person. A table here must not appear in {@link USER_PURGE_TABLES} — but one
 * that names a user and must survive anyway belongs on
 * {@link SURVIVES_DELETION}, not here.
 */
const NOT_USER_DATA = new Set([
  // One row set for the deployment, not one per person.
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
  // by. Single-use, and swept by the start flow.
  "integration_link_request",
]);

/**
 * Tables that DO name one user and must NOT be purged anyway. Every one carries
 * a `user` column, so "holds user data, therefore purge it" is exactly the wrong
 * conclusion about them — drawn on `billing_timeline` it destroys the durable
 * record of what a person was charged and refunded.
 *
 * Membership excuses being purged AND requires not being purged.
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
 * Membership excuses the SHAPE of the predicate and nothing else: a table here
 * is still required to be in {@link USER_PURGE_TABLES} and still required to
 * have a delete statement.
 *
 * No JOIN table belongs here. `circle_member` and its siblings read
 * `WHERE user = $uid OR <parent> IN (…)` — the parent branch takes the rows of
 * the groups they OWNED, the first takes their membership in everybody else's,
 * and that first branch is a by-user purge.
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
  // Read the names back out of the schema's own template literal rather than
  // maintaining a second list that can drift from it.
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
  // Anchored and terminated by a boundary, never a substring match:
  // `DELETE story_view …` contains "story", so `includes` would still pass
  // after `DELETE story` was removed. The boundary is `\s` and not a literal
  // space, so a statement wrapping before its WHERE still matches.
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
 * statement deletes.
 *
 * Depth matters in both directions: `USER_WHERE` is itself parenthesised and
 * must survive as ONE disjunct rather than being torn in half, and a subquery's
 * own `WHERE … OR …` must never contribute a disjunct of the outer statement.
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
 * Whether `table` is purged by the departing user's OWN column, rather than only
 * through some parent row that may already be gone. Either a top-level disjunct
 * that IS the by-user predicate, or — for tables keyed on the user id itself —
 * `type::record('<t>', $uid)`.
 *
 * **Disjuncts, matched WHOLE**, and both halves carry weight. A by-user branch
 * beside a parent-row branch still purges by user (`WHERE user = $uid OR
 * <parent> IN (…)`, which is what every join table reads), so vetoing on the
 * presence of a subquery would reject them. And a narrowing `AND` is NOT a
 * by-user purge — `WHERE user = $uid AND archived = true` contains the predicate
 * and deletes a fraction of the rows — so a disjunct must match whole rather
 * than merely contain.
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

  it("keeps the exemptions from excusing each other", () => {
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

    const notPurged = [...PURGED_WITHOUT_USER_PREDICATE].filter(
      (t) => !USER_PURGE_TABLES.has(t),
    );
    expect(
      notPurged,
      `exempted from the by-user predicate but purged by nothing: ${notPurged.join(", ")}`,
    ).toEqual([]);

    const purgedAnyway = [...NOT_USER_DATA].filter((t) =>
      USER_PURGE_TABLES.has(t),
    );
    expect(
      purgedAnyway,
      `claimed to hold no user data yet purged: ${purgedAnyway.join(", ")}`,
    ).toEqual([]);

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

  it("never purges the tables that must survive deletion", () => {
    for (const t of SURVIVES_DELETION) {
      expect(USER_PURGE_TABLES.has(t), `${t} is listed as purged`).toBe(false);
      expect(deletesFor(t), `${t} has a delete statement`).toEqual([]);
    }
    // Named as well as looped, so the money-safety three cannot leave the set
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
   * A row purged only through its parent survives account deletion once that
   * parent is gone, carrying user-authored text nothing can now reach. Purging
   * by `user` is what makes a row's deletion independent of its parent's
   * lifetime, so any table that can purge that way must, and any table that
   * cannot has to say so by name in {@link PURGED_WITHOUT_USER_PREDICATE}.
   */
  it("purges user-owned tables by user, never through a parent row", () => {
    const throughParent = [...USER_PURGE_TABLES]
      .filter((t) => !PURGED_WITHOUT_USER_PREDICATE.has(t))
      .filter((t) => !purgesByUser(t));
    expect(
      throughParent,
      `these purge through a parent row instead of by user: ${throughParent.join(", ")}`,
    ).toEqual([]);

    // Named as well as looped, so these three cannot leave the property above
    // silently.
    for (const t of ["time_slice", "project_cadence", "progress_event"]) {
      expect(USER_PURGE_TABLES.has(t), `${t} is not purged at all`).toBe(true);
      expect(PURGED_WITHOUT_USER_PREDICATE.has(t), t).toBe(false);
      expect(purgesByUser(t), `${t} no longer purges by user`).toBe(true);
    }
  });
});
