import {
  CalendarFeed,
  CalendarSource,
  ExternalEvent,
  type CalendarSyncStatus,
} from "@pendi/types";
import { RecordId, type Surreal } from "surrealdb";
import { BaseRepository } from "../base.repository";
import { bytesToBase64 } from "../internal/base64";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

/**
 * Mint a feed secret: 32 CSPRNG bytes, base64url.
 *
 * Web Crypto, never `node:crypto`: `@pendi/data` is isomorphic and imports no
 * node builtins, so that import breaks the on-device bundle.
 *
 * Stored PLAINTEXT, like `invite.token`. Settings must be able to re-display
 * the whole subscription URL on every visit, which a hash makes impossible; the
 * capability granted is read-only, and ROTATION IS THE REVOCATION MECHANISM.
 */
function mintSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  // base64url — the token rides in a path/query.
  return bytesToBase64(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/**
 * The per-user outbound feed token, one row per account keyed by the user's id.
 * Read by an UNGUARDED route — an external calendar client cannot send a bearer
 * token, so the token IS the authentication.
 */
export class CalendarFeedRepository extends BaseRepository {
  protected tableName = "calendar_feed";

  /**
   * The user's feed row, minting one on first read.
   *
   * `SET` with `??` guards, never `CONTENT`: CONTENT REPLACES the record, so a
   * concurrent getOrCreate would silently wipe the public token, its salt and
   * the revision.
   */
  async getOrCreate(userId: string): Promise<CalendarFeed> {
    await this.db.query(
      `UPSERT type::record('calendar_feed', $uid) SET
         user = $uid,
         token = (token ?? $tok),
         createdAt = (createdAt ?? $now),
         revision = (revision ?? 0);`,
      { uid: userId, tok: mintSecret(), now: new Date().toISOString() },
    );
    const row = await this.get(userId);
    if (!row) throw new Error("calendar_feed row vanished after upsert");
    return row;
  }

  async get(userId: string): Promise<CalendarFeed | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT * FROM type::record('calendar_feed', $uid);`,
      { uid: userId },
    );
    const parsed = CalendarFeed.safeParse(this.plain(rows?.[0]));
    return parsed.success ? parsed.data : null;
  }

  /** Resolve a token to the owning user id — the whole auth check for the
   *  unguarded feed route. */
  async byToken(token: string): Promise<string | null> {
    return (await this.resolvePrivate(token))?.userId ?? null;
  }

  /**
   * Everything the unguarded PRIVATE route needs in ONE read: who owns the
   * token, and what revision their calendar is at.
   *
   * Null for an unknown or rotated-away token, and the caller answers 404 —
   * never 401, and never a distinguishable "that existed once".
   */
  async resolvePrivate(token: string): Promise<FeedResolution | null> {
    // SurrealDB compares an absent COLUMN equal to a NONE bind, so an empty
    // token would match the first row lacking one and hand back a stranger's
    // calendar.
    if (!token) return null;
    const [rows] = await this.db.query<[FeedRow[]]>(
      // `$token` is a SurrealDB-protected variable: binding it fails the whole
      // query with a ValidationError, so the param is `$tok` while the COLUMN
      // keeps its name.
      `SELECT meta::id(id) AS id, revision, revisedAt, rotatedAt, createdAt
         FROM calendar_feed WHERE token = $tok LIMIT 1;`,
      { tok: token },
    );
    return resolutionOf(rows?.[0]);
  }

  /**
   * The same, for the PUBLIC busy feed, plus the salt its opaque uids need.
   *
   * A different COLUMN, so the two token namespaces are non-interchangeable,
   * and a user who never switched the public feed on has no `publicToken` at
   * all — "off" and "never existed" are the same 404.
   */
  async resolvePublic(token: string): Promise<PublicFeedResolution | null> {
    // Same NONE-bind trap as resolvePrivate, and worse here: EVERY opted-out
    // row lacks `publicToken`, so an empty token would publish the availability
    // of somebody who never opted in. The `!= NONE` is belt to this braces.
    if (!token) return null;
    const [rows] = await this.db.query<[FeedRow[]]>(
      `SELECT meta::id(id) AS id, revision, revisedAt, rotatedAt, createdAt, publicSalt
         FROM calendar_feed WHERE publicToken != NONE AND publicToken = $tok LIMIT 1;`,
      { tok: token },
    );
    const row = rows?.[0];
    const base = resolutionOf(row);
    if (!base) return null;
    // Unreachable through any code path — enable mints both columns in one
    // statement and disable UNSETs both — so this is the last line of defence
    // for a hand-edited row, and it fails CLOSED: the alternative is publishing
    // `goal-<their-label>` uids in a world-readable document. A `??` would not
    // heal an empty-string salt anyway, since it guards NONE and not "".
    const salt = typeof row?.publicSalt === "string" ? row.publicSalt : "";
    if (!salt) return null;
    return { ...base, salt };
  }

  /** Revoke every existing subscriber by minting a fresh token. Leaves the
   *  PUBLIC feed untouched — the two are independently rotatable by design. */
  async rotate(userId: string): Promise<CalendarFeed> {
    await this.getOrCreate(userId);
    await this.db.query(
      `UPSERT type::record('calendar_feed', $uid) SET
         token = $tok,
         rotatedAt = $now;`,
      { uid: userId, tok: mintSecret(), now: new Date().toISOString() },
    );
    const row = await this.get(userId);
    if (!row) throw new Error("calendar_feed row vanished after rotate");
    return row;
  }

  /**
   * Switch the public busy feed ON. Idempotent — an existing token and salt are
   * kept, so calling it twice does not hand the user a new url.
   *
   * The salt survives token rotation, so the url may change without every event
   * in every subscriber's calendar changing identity.
   */
  async enablePublic(userId: string): Promise<CalendarFeed> {
    await this.getOrCreate(userId);
    await this.db.query(
      `UPSERT type::record('calendar_feed', $uid) SET
         publicToken = (publicToken ?? $tok),
         publicSalt = (publicSalt ?? $salt),
         publicCreatedAt = (publicCreatedAt ?? $now);`,
      {
        uid: userId,
        tok: mintSecret(),
        salt: mintSecret(),
        now: new Date().toISOString(),
      },
    );
    const row = await this.get(userId);
    if (!row) throw new Error("calendar_feed row vanished after enablePublic");
    return row;
  }

  /**
   * Switch it OFF. UNSET rather than a flag, so the route has nothing to resolve
   * and answers 404 by construction, and turning it back on mints a genuinely
   * new url instead of resurrecting one the user retired.
   */
  async disablePublic(userId: string): Promise<CalendarFeed> {
    await this.db.query(
      `UPDATE type::record('calendar_feed', $uid)
         UNSET publicToken, publicSalt, publicCreatedAt, publicRotatedAt;`,
      { uid: userId },
    );
    return this.getOrCreate(userId);
  }

  /**
   * Fresh public token, same feed and same salt.
   *
   * **A NO-OP when the public feed is off.** Presence of `publicToken` is the
   * on-switch, so an unconditional `SET` here would make the REVOKE button an
   * enable button, and a stale settings screen or a retried request would
   * publish the availability of somebody who had deliberately turned it off.
   */
  async rotatePublic(userId: string): Promise<CalendarFeed> {
    // The guard is IN the statement rather than a read before it: a
    // read-then-write leaves a window where a `disablePublic` landing between
    // the two is undone by the write, re-publishing a feed the user just
    // switched off.
    //
    // The three clauses fail CLOSED on the shapes `resolvePublic` also refuses.
    // `!= NONE` alone is true for NULL and for "", so a hand-edited row in
    // either state would be handed a live token here while `resolvePublic` still
    // 404s it — settings reading "on" over a dead url.
    await this.db.query(
      `UPDATE type::record('calendar_feed', $uid)
         SET publicToken = $tok, publicRotatedAt = $now
         WHERE publicToken != NONE AND publicToken != NULL AND publicToken != '';`,
      { uid: userId, tok: mintSecret(), now: new Date().toISOString() },
    );
    return this.getOrCreate(userId);
  }

  async remove(userId: string): Promise<void> {
    await this.db.query(`DELETE type::record('calendar_feed', $uid);`, {
      uid: userId,
    });
  }
}

/** The columns the two resolve reads select. */
interface FeedRow {
  id?: unknown;
  revision?: unknown;
  revisedAt?: unknown;
  rotatedAt?: unknown;
  createdAt?: unknown;
  publicSalt?: unknown;
}

/**
 * Who a feed token belongs to, and how far its STORED state has moved.
 *
 * **Not enough to answer a conditional GET on its own.** These two fields only
 * advance on a WRITE, and a published calendar also changes on a date boundary
 * with no write, so deriving DTSTAMP / LAST-MODIFIED / SEQUENCE from them alone
 * publishes a changed document that claims it did not change. Fold the render
 * day in with `icsRevisionFor` (plans/ics.ts).
 */
export interface FeedResolution {
  userId: string;
  /** `revision ?? 0` — rows minted before the field existed start at zero. */
  revision: number;
  /** `revisedAt ?? rotatedAt ?? createdAt`. NEVER `now`: a moving stamp makes
   *  every rendered document differ, so no ETag ever matches and no client ever
   *  gets a 304 — silently. */
  revisedAt: string;
}

export interface PublicFeedResolution extends FeedResolution {
  /** Salt for the busy feed's opaque uids. Guaranteed non-empty. */
  salt: string;
}

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v ? v : undefined;

function resolutionOf(row: FeedRow | undefined): FeedResolution | null {
  const id = row?.id;
  if (id == null) return null;
  return {
    userId: String(id),
    revision: typeof row?.revision === "number" ? row.revision : 0,
    revisedAt:
      str(row?.revisedAt) ??
      str(row?.rotatedAt) ??
      str(row?.createdAt) ??
      // Epoch is stable and in the past, which is all a conditional GET needs;
      // `now` would be neither.
      new Date(0).toISOString(),
  };
}

/**
 * Advance a user's calendar revision — the one mechanism that busts the outbound
 * feed cache across replicas and moves DTSTAMP / LAST-MODIFIED / SEQUENCE
 * forward. A free function so `plans.repository.ts` can call it without either
 * repository importing the other's class.
 *
 * `UPDATE`, deliberately NOT `UPSERT`: SurrealDB 2.0+ made UPDATE non-creating,
 * so a user who never opened the feed settings gets a no-op rather than a
 * token-less row `CalendarFeed.parse` would reject on every read.
 */
export async function bumpCalendarRevision(
  db: Surreal,
  userId: string,
): Promise<void> {
  await db.query(
    `UPDATE type::record('calendar_feed', $uid)
       SET revision = (revision ?? 0) + 1, revisedAt = $t;`,
    { uid: userId, t: new Date().toISOString() },
  );
}

/** Sync bookkeeping written after a refresh attempt. */
export interface CalendarSyncStamp {
  lastSyncedAt: string;
  lastSyncStatus: CalendarSyncStatus;
  lastSyncError?: string;
  eventCount?: number;
}

/** A user's connected external calendars, one row per source. */
export class CalendarSourceRepository extends BaseRepository {
  protected tableName = "calendar_source";

  async createFor(
    userId: string,
    source: Omit<CalendarSource, "id">,
  ): Promise<CalendarSource> {
    const created = await this.create({ ...source, user: userId });
    return CalendarSource.parse(created);
  }

  async listByUser(userId: string): Promise<CalendarSource[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM calendar_source WHERE ${USER_WHERE} ORDER BY createdAt ASC;`,
      { uid: userId },
    );
    return (rows ?? [])
      .map((r) => CalendarSource.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  async get(userId: string, id: string): Promise<CalendarSource | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM calendar_source WHERE meta::id(id) = $sid AND ${USER_WHERE} LIMIT 1;`,
      { sid: id, uid: userId },
    );
    const parsed = CalendarSource.safeParse(this.plain(rows?.[0]));
    return parsed.success ? parsed.data : null;
  }

  /** Every enabled source across all users. Callers filter to pollable kinds
   *  with `isPollableCalendarSource`; this returns the others too. */
  async listEnabled(): Promise<(CalendarSource & { user: string })[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM calendar_source WHERE enabled = true;`,
    );
    const out: (CalendarSource & { user: string })[] = [];
    for (const r of rows ?? []) {
      const p = this.plain(r);
      const parsed = CalendarSource.safeParse(p);
      const user = p?.user;
      if (parsed.success && typeof user === "string") {
        out.push({ ...parsed.data, user });
      }
    }
    return out;
  }

  /** Patch flat, user-editable meta. MERGE is safe only because every field on
   *  this row is scalar — it cannot remove a nested key. */
  async patch(
    userId: string,
    id: string,
    meta: Partial<Omit<CalendarSource, "id">>,
  ): Promise<CalendarSource | null> {
    await this.db.query(
      `UPDATE calendar_source MERGE $__data WHERE meta::id(id) = $sid AND ${USER_WHERE};`,
      { __data: meta, sid: id, uid: userId },
    );
    return this.get(userId, id);
  }

  async stampSync(
    userId: string,
    id: string,
    stamp: CalendarSyncStamp,
  ): Promise<CalendarSource | null> {
    return this.patch(userId, id, stamp);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.db.query(
      `DELETE calendar_source WHERE meta::id(id) = $sid AND ${USER_WHERE};`,
      { sid: id, uid: userId },
    );
  }
}

/**
 * Imported calendar occurrences. Recurrence is PRE-EXPANDED by the parser — the
 * engine's `occursOn` mis-expands anything beyond DAILY/WEEKLY — so every row
 * here is one concrete occurrence.
 */
export class ExternalEventRepository extends BaseRepository {
  protected tableName = "external_event";

  /**
   * Idempotently write a batch of occurrences, keyed on `[sourceId, uid]` so a
   * re-sync updates in place with no read-modify-write race.
   *
   * CONTENT and not MERGE, so a field the calendar dropped really disappears
   * instead of lingering from the previous sync: SurrealDB MERGE recurses and
   * cannot remove a key.
   *
   * NOTE: the composite id means `ExternalEvent.id` reads back as
   * `"⟨sourceId⟩:⟨uid⟩"`, exactly like `feed_item`.
   */
  async upsertMany(
    userId: string,
    events: Omit<ExternalEvent, "id">[],
  ): Promise<number> {
    for (const e of events) {
      await this.db.query(
        `UPSERT type::record('external_event', [$sid, $euid]) CONTENT $data;`,
        { sid: e.sourceId, euid: e.uid, data: { ...e, user: userId } },
      );
    }
    return events.length;
  }

  async byUserAndDate(userId: string, date: string): Promise<ExternalEvent[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM external_event
         WHERE ${USER_WHERE} AND date = $date ORDER BY start ASC;`,
      { uid: userId, date },
    );
    return (rows ?? [])
      .map((r) => ExternalEvent.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  /** Inclusive `from`..`to` (YYYY-MM-DD) — lexical compare is date-correct. */
  async byUserAndDateRange(
    userId: string,
    from: string,
    to: string,
  ): Promise<ExternalEvent[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM external_event
         WHERE ${USER_WHERE} AND date >= $from AND date <= $to
         ORDER BY date ASC, start ASC;`,
      { uid: userId, from, to },
    );
    return (rows ?? [])
      .map((r) => ExternalEvent.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  /**
   * ATOMIC re-sync: swap a source's whole occurrence set in one transaction.
   *
   * `deleteBySource` then `upsertMany` is two round trips with a hole between
   * them, and a crash in the hole leaves the calendar empty or half-written. A
   * polled `ics_url` heals on the next round; an `ics_file` upload has no next
   * round, so the user's imported events stay gone until they re-upload.
   *
   * The DELETE runs first INSIDE the transaction, so a plain INSERT cannot
   * collide on the composite id.
   */
  async replaceForSource(
    userId: string,
    sourceId: string,
    events: Omit<ExternalEvent, "id">[],
  ): Promise<number> {
    const rows = events.map((e) => ({
      ...e,
      user: userId,
      id: new RecordId("external_event", [e.sourceId, e.uid]),
    }));
    await this.db.query(
      `BEGIN TRANSACTION;
       DELETE external_event WHERE sourceId = $sid AND ${USER_WHERE};
       ${rows.length ? "INSERT INTO external_event $rows;" : ""}
       COMMIT TRANSACTION;`,
      { sid: sourceId, uid: userId, rows },
    );
    return events.length;
  }

  /** Drop every occurrence of one source — the re-sync reset and the
   *  source-deletion cascade. */
  async deleteBySource(userId: string, sourceId: string): Promise<void> {
    await this.db.query(
      `DELETE external_event WHERE sourceId = $sid AND ${USER_WHERE};`,
      { sid: sourceId, uid: userId },
    );
  }

  async countBySource(userId: string, sourceId: string): Promise<number> {
    const [rows] = await this.db.query<[{ n?: unknown }[]]>(
      `SELECT count() AS n FROM external_event
         WHERE sourceId = $sid AND ${USER_WHERE} GROUP ALL;`,
      { sid: sourceId, uid: userId },
    );
    const n = rows?.[0]?.n;
    return typeof n === "number" ? n : 0;
  }
}
