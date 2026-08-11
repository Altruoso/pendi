import { describe, expect, it } from "vitest";
import { STATEMENTS, USER_PURGE_TABLES } from "./purge.js";
import { defineCoreSchema } from "./schema.js";

/**
 * Account deletion is a privacy-policy commitment, not a nice-to-have, and it
 * has no natural test surface — the statement list is prose until something
 * reads it. These are the structural checks that catch the failure mode this
 * list is actually prone to: a table declared in the schema, listed as
 * user-owned, and then purged by a predicate that cannot reach every row.
 */

/** Tables the schema declares that are NOT user-scoped app data. */
const NOT_USER_OWNED = new Set([
  // Shared catalogs and infrastructure.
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
  "deleted_user",
  // Money-safety: these deliberately SURVIVE deletion (see purge.ts header).
  "trial_ledger",
  "billing_cancel_tombstone",
  "billing_timeline",
  // Joined/owned through another user's row, handled by bespoke statements.
  "circle",
  "circle_member",
  "invite",
  "hangout",
  "message",
  "conversation_read",
  "message_reaction",
  "friendship",
  "meetup",
  "availability_window",
  "availability_grant",
  "project_member",
  // A comparison is owned by one person and joined by others, so it goes the
  // way `circle`/`circle_member` do: bespoke statements that take the rows the
  // departing user owns plus their own membership everywhere else, rather than
  // one predicate on a `user` column.
  "tracker_comparison",
  "tracker_comparison_member",
  // Watching a title together — the same ownership shape as the tracker
  // comparison above, and purged by the same three bespoke statements.
  "media_comparison",
  "media_comparison_member",
  // A pending link approval names a PLATFORM account and no Pendi user — none
  // exists until somebody approves it — so there is no `user` column to purge
  // by. The rows are single-use and swept by the start flow; see the comment
  // beside the integration statements in purge.ts.
  "integration_link_request",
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

describe("user purge — completeness", () => {
  const tables = declaredTables();

  it("reads the schema back (guards the extraction itself)", () => {
    expect(tables.length).toBeGreaterThan(50);
    expect(tables).toContain("profile");
  });

  it("covers every user-owned table the schema declares", () => {
    const missing = tables.filter(
      (t) => !USER_PURGE_TABLES.has(t) && !NOT_USER_OWNED.has(t),
    );
    expect(
      missing,
      `these tables are declared but neither purged nor explicitly exempted: ${missing.join(", ")}`,
    ).toEqual([]);
  });

  it("has a delete statement for every table it claims to purge", () => {
    const withoutStatement = [...USER_PURGE_TABLES].filter(
      // Anchored, not a substring match: `DELETE story_view …` contains
      // "story", so `includes` would still pass after `DELETE story` was
      // removed. Two legal forms — by predicate, and by record id for the
      // tables keyed on the user id itself.
      (t) =>
        !STATEMENTS.some(
          (s) =>
            s.startsWith(`DELETE ${t} `) ||
            s.startsWith(`DELETE type::record('${t}',`),
        ),
    );
    expect(withoutStatement).toEqual([]);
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
   * The regression this file exists for. A cadence reachable only through its
   * parent project survives account deletion once that project is gone — it
   * carries user-authored text and is then unreachable by every repair path.
   * Purging by `user` is what makes a row's deletion independent of its
   * parent's lifetime.
   */
  it("purges cohesion tables by user, never through a parent row", () => {
    for (const t of ["time_slice", "project_cadence", "progress_event"]) {
      const stmt = STATEMENTS.find((s) => s.startsWith(`DELETE ${t} `));
      expect(stmt, `${t} has no delete statement`).toBeDefined();
      expect(stmt, `${t} must purge by user, not via a subquery`).toContain(
        "user = $uid",
      );
      expect(stmt, `${t} still purges through a parent row`).not.toContain(
        "SELECT VALUE",
      );
    }
  });
});
