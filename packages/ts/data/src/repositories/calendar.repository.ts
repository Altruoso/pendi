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
 * Mint a feed secret: 32 CSPRNG bytes, base64url. Used for BOTH subscription
 * tokens and the public feed's uid salt — same strength requirement, same
 * generator, so there is one implementation to audit rather than two.
 *
 * Uses Web Crypto (`crypto.getRandomValues`), NOT `node:crypto` — @pendi/data is
 * deliberately isomorphic (schema.ts: "runs on both the server and the embedded
 * wasm engine"), and it imports no node builtins anywhere, so a `node:crypto`
 * import would break the on-device/native bundle. Web Crypto is global on Node
 * ≥18 and in every webview we ship.
 *
 * Stored PLAINTEXT, matching the `invite.token` precedent (schema.ts
 * `invite_token`). The trade-off is deliberate: the Settings surface must be
 * able to re-display the full subscription URL on every visit so the user can
 * copy it into another calendar app, which a one-way hash makes impossible. The
 * capability it grants is low-sensitivity and read-only (the user's own plan as
 * ICS — no mutation, no account access), and ROTATION IS THE REVOCATION
 * MECHANISM: regenerating the token instantly invalidates every subscriber.
 */
function mintSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  // base64url: URL-safe alphabet, no padding (the token rides in a path/query).
  return bytesToBase64(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/**
 * The per-user outbound feed token (`calendar_feed:⟨userId⟩` — one row per
 * account, keyed by the user's id like `profile`). Read by an UNGUARDED route
 * (an external calendar client can't send a bearer token), so the token IS the
 * authentication — see {@link byToken}.
 */
export class CalendarFeedRepository extends BaseRepository {
  protected tableName = "calendar_feed";

  /**
   * The user's feed row, minting one on first read (idempotent).
   *
   * `SET` with `??` guards, never `CONTENT`: CONTENT REPLACES the record, so the
   * moment this row carries anything besides the private token — a public token,
   * its salt, the revision — a concurrent getOrCreate would silently wipe it.
   * The guards make every field set-once, which is what "mint on first read"
   * actually means.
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
   *  unguarded feed route. Returns null for an unknown/rotated-away token. */
  async byToken(token: string): Promise<string | null> {
    return (await this.resolvePrivate(token))?.userId ?? null;
  }

  /**
   * Everything the unguarded PRIVATE route needs, in ONE read: who owns the
   * token, and what revision their calendar is at. The revision rides along on
   * the lookup the route already performs, so conditional GETs and cross-replica
   * cache checks cost no extra round trip.
   *
   * Returns null for an unknown or rotated-away token — the caller answers 404,
   * never 401 and never a distinguishable "that existed once".
   */
  async resolvePrivate(token: string): Promise<FeedResolution | null> {
    // An empty token must never reach the query. SurrealDB compares an absent
    // COLUMN equal to a NONE bind, so `WHERE token = $tok` with nothing bound
    // matches the first row that happens to lack the column and hands back a
    // stranger's calendar. Cheap gate, catastrophic without it.
    if (!token) return null;
    const [rows] = await this.db.query<[FeedRow[]]>(
      // `$token` is a SurrealDB-protected variable (session auth), so the bind
      // param is `$tok` while the COLUMN keeps its name — same workaround as
      // notifications.repository.ts. Binding `$token` fails the whole query
      // with a ValidationError, which 500s every feed fetch.
      `SELECT meta::id(id) AS id, revision, revisedAt, rotatedAt, createdAt
         FROM calendar_feed WHERE token = $tok LIMIT 1;`,
      { tok: token },
    );
    return resolutionOf(rows?.[0]);
  }

  /**
   * The same, for the PUBLIC busy feed, plus the salt its opaque uids need.
   *
   * Filters a DIFFERENT COLUMN with exact equality, which is what makes the two
   * token namespaces non-interchangeable: a private token can never appear in
   * `publicToken`, so it cannot resolve here, and vice versa. A user who has not
   * switched the public feed on has no `publicToken` at all, so "off" and "never
   * existed" are the same 404.
   */
  async resolvePublic(token: string): Promise<PublicFeedResolution | null> {
    // See resolvePrivate: an absent column equals a NONE bind, and here EVERY
    // opted-out user's row lacks `publicToken` — so an empty token would resolve
    // one of them and publish the availability of someone who never opted in.
    // The `!= NONE` is belt to this braces.
    if (!token) return null;
    const [rows] = await this.db.query<[FeedRow[]]>(
      `SELECT meta::id(id) AS id, revision, revisedAt, rotatedAt, createdAt, publicSalt
         FROM calendar_feed WHERE publicToken != NONE AND publicToken = $tok LIMIT 1;`,
      { tok: token },
    );
    const row = rows?.[0];
    const base = resolutionOf(row);
    if (!base) return null;
    // A row with a publicToken always has a salt: `enablePublic` mints them in
    // one statement and `disablePublic` UNSETs them in one statement, and
    // mintSecret() cannot return "". So this is unreachable through any code
    // path — it is the last line of defence for a hand-edited row, and it fails
    // CLOSED, because the alternative is publishing `goal-<their-label>` uids in
    // a world-readable document. Note `??` would not heal an empty-string salt
    // (it guards NONE, not ""), which is the other reason to refuse rather than
    // try to repair here.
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
   * Switch the public busy feed ON. Idempotent: an existing token and salt are
   * kept, so calling it twice does not hand the user a new url.
   *
   * The salt is minted alongside and survives token rotation — the url may
   * change without every event in every subscriber's calendar changing identity.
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
   * and answers 404 by construction — and so turning it back on later mints a
   * genuinely new url instead of resurrecting one the user retired.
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
   * Fresh public token, same feed and same salt (so subscribers get a new url
   * without every event changing identity).
   *
   * A NO-OP when the public feed is off. Presence of `publicToken` is the
   * on-switch, so an unconditional `SET publicToken = $tok` here would make the
   * REVOKE button an enable button: a stale settings screen, a double-tap, or a
   * retried request would publish the availability of somebody who had
   * deliberately turned it off, with nothing on screen saying so. Rotating
   * something that is off has no meaning; switching it on is a separate,
   * explicit act.
   */
  async rotatePublic(userId: string): Promise<CalendarFeed> {
    // The guard is IN the statement, not a read before it. A read-then-write
    // leaves a window where a `disablePublic` landing in between is undone by
    // the write that follows — re-publishing a feed the user just switched off,
    // which is the bug this method already shipped once in a wider form. A
    // record-targeted UPDATE accepts a WHERE, so guard and write are one
    // operation.
    //
    // Fails CLOSED on the shapes `resolvePublic` also refuses. `!= NONE` alone
    // is true for NULL and for "", so a hand-edited row in either state would be
    // handed a live token here while `resolvePublic` still 404s it — settings
    // would read "on" over a dead url. Neither state is reachable through any
    // code path (disable UNSETs, and mintSecret cannot return ""); the two
    // methods simply have to agree about that.
    await this.db.query(
      `UPDATE type::record('calendar_feed', $uid)
         SET publicToken = $tok, publicRotatedAt = $now
         WHERE publicToken != NONE AND publicToken != NULL AND publicToken != '';`,
      { uid: userId, tok: mintSecret(), now: new Date().toISOString() },
    );
    // Re-read through getOrCreate, which is also what mints the PRIVATE feed row
    // for a user who has never had one — so a rotate on a rowless user creates
    // their private feed while correctly leaving the public one off.
    return this.getOrCreate(userId);
  }

  async remove(userId: string): Promise<void> {
    await this.db.query(`DELETE type::record('calendar_feed', $uid);`, {
      uid: userId,
    });
  }
}

/** The columns {@link CalendarFeedRepository.resolvePrivate} selects. */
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
 * Deliberately NOT "everything needed to answer a conditional GET". These two
 * fields only advance on a WRITE, and a published calendar also changes on a
 * date boundary with no write — a ranged schedule version reaching its
 * `validFrom`, or the override window sliding. Deriving DTSTAMP / LAST-MODIFIED
 * / SEQUENCE from these values alone publishes a changed document that claims it
 * did not change. Fold the render day in with `icsRevisionFor` (plans/ics.ts).
 */
export interface FeedResolution {
  userId: string;
  /** `revision ?? 0` — rows minted before the field existed start at zero. */
  revision: number;
  /** `revisedAt ?? rotatedAt ?? createdAt`. NEVER `now`: a moving stamp makes
   *  every rendered document differ, so no ETag would ever match and no client
   *  would ever get a 304 — silently, which is the whole trap. */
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
      // A row with none of the three predates every timestamp we write. Epoch is
      // stable and in the past, which is all a conditional GET needs; `now`
      // would be neither.
      new Date(0).toISOString(),
  };
}

/**
 * Advance a user's calendar revision — the single mechanism that busts the
 * outbound feed cache (across replicas, not just the one that took the write)
 * and moves DTSTAMP / LAST-MODIFIED / SEQUENCE forward.
 *
 * A free function, not a method, so `plans.repository.ts` can call it without
 * either repository importing the other's class — one direction, no Nest wiring,
 * and `PlansService` never learns the calendar feed exists.
 *
 * `UPDATE`, deliberately NOT `UPSERT`: SurrealDB 2.0+ made UPDATE non-creating,
 * so a user who has never opened the feed settings gets a cheap no-op instead of
 * a half-built, token-less `calendar_feed` row that `CalendarFeed.parse` would
 * then reject on every read. No feed row means no subscribers means nothing to
 * invalidate.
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

/** A user's connected external calendars — one row per source, vendor-neutral
 *  (the `kind` discriminant carries which backend it is). */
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

  /** Every enabled source across all users — the poller's work list. Callers
   *  filter to pollable kinds with `isPollableCalendarSource`. */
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

  /** Patch flat, user-editable meta (name / url / enabled). Every field here is
   *  scalar, so MERGE is safe (it cannot remove a nested key — see
   *  tracker.repository.ts — but nothing on this row is nested). */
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

  /** Record the outcome of a refresh attempt. */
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
 * Imported calendar occurrences. Recurrence is PRE-EXPANDED by the parser (see
 * the `ExternalEvent` doc comment — the engine's `occursOn` mis-expands anything
 * beyond DAILY/WEEKLY), so every row is one concrete occurrence and a per-day
 * read is a single indexed lookup on `(user, date)`.
 */
export class ExternalEventRepository extends BaseRepository {
  protected tableName = "external_event";

  /**
   * Idempotently write a batch of occurrences, keyed by the natural key
   * `external_event:[sourceId, uid]` — the repo's proven upsert idiom (see
   * `feed_item` in feeds.repository.ts), which makes a re-sync update in place
   * with no read-modify-write race. `(sourceId, uid)` also carries a UNIQUE
   * index as belt-and-braces.
   *
   * CONTENT (not MERGE) so a field the calendar dropped — a removed
   * location/description — really disappears instead of lingering from the
   * previous sync (SurrealDB MERGE recurses and cannot remove a key).
   *
   * NOTE: the composite id means `ExternalEvent.id` reads back as
   * `"⟨sourceId⟩:⟨uid⟩"` (BaseRepository.plain joins array ids), exactly like
   * `feed_item`.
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
   * The obvious spelling — `deleteBySource` then `upsertMany` — is two round
   * trips with a hole between them: a crash or DB error after the delete
   * leaves the calendar empty or half-written. For a polled `ics_url` the next
   * round heals it, but an `ics_file` upload has no next round, so the user's
   * imported events would be silently gone until they re-uploaded. Folding
   * both into one transaction means a reader either sees the entire previous
   * set or the entire new one, never neither.
   *
   * The DELETE runs first *inside* the transaction, so a plain INSERT cannot
   * collide on the composite id and no ON DUPLICATE clause is needed. Sending
   * the rows as a single array param also collapses what `upsertMany` did in
   * N round trips into one statement — at the 5k-per-source cap that is the
   * difference between a long chatty write and a single one.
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
