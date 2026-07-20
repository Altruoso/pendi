import {
  CalendarFeed,
  CalendarSource,
  ExternalEvent,
  type CalendarSyncStatus,
} from "@pendi/types";
import { RecordId } from "surrealdb";
import { BaseRepository } from "../base.repository";
import { bytesToBase64 } from "../internal/base64";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

/**
 * Mint an outbound feed token: 32 CSPRNG bytes, base64url.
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
function mintFeedToken(): string {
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

  /** The user's feed row, minting one on first read (idempotent). */
  async getOrCreate(userId: string): Promise<CalendarFeed> {
    const existing = await this.get(userId);
    if (existing) return existing;
    const row: CalendarFeed = {
      token: mintFeedToken(),
      createdAt: new Date().toISOString(),
    };
    await this.db.query(
      `UPSERT type::record('calendar_feed', $uid) CONTENT $data;`,
      { uid: userId, data: { ...row, user: userId } },
    );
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
    const [rows] = await this.db.query<[{ id?: unknown }[]]>(
      // `$token` is a SurrealDB-protected variable (session auth), so the bind
      // param is `$tok` while the COLUMN keeps its name — same workaround as
      // notifications.repository.ts. Binding `$token` fails the whole query
      // with a ValidationError, which 500s every feed fetch.
      `SELECT meta::id(id) AS id FROM calendar_feed WHERE token = $tok LIMIT 1;`,
      { tok: token },
    );
    const id = rows?.[0]?.id;
    return id == null ? null : String(id);
  }

  /** Revoke every existing subscriber by minting a fresh token. */
  async rotate(userId: string): Promise<CalendarFeed> {
    const prev = await this.getOrCreate(userId);
    const row: CalendarFeed = {
      token: mintFeedToken(),
      createdAt: prev.createdAt,
      rotatedAt: new Date().toISOString(),
    };
    await this.db.query(
      `UPSERT type::record('calendar_feed', $uid) CONTENT $data;`,
      { uid: userId, data: { ...row, user: userId } },
    );
    return row;
  }

  async remove(userId: string): Promise<void> {
    await this.db.query(`DELETE type::record('calendar_feed', $uid);`, {
      uid: userId,
    });
  }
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
