import { JournalEntry } from "@pendi/types";
import { BaseRepository } from "../base.repository";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

/**
 * Per-user, per-day journal entries — one row per user+date. The same shape on
 * the server and the embedded wasm engine (on-device parity), keyed by date so a
 * save is a merge-upsert. Content is the editor's Markdown; embedded media ride
 * as durable `library:<id>` refs resolved at render.
 */
export class JournalRepository extends BaseRepository {
  protected tableName = "journal";

  /** Merge-upsert the entry for one date (full content replace + preview). */
  async upsertFor(userId: string, input: JournalEntry): Promise<JournalEntry> {
    const { date, ...patch } = input;
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM journal
        WHERE date = $date AND ${USER_WHERE} LIMIT 1;`,
      { date, uid: userId },
    );
    const existing = this.plain(rows?.[0]) as { id?: string } | undefined;
    if (existing?.id) {
      await this.db.query(
        `UPDATE journal MERGE $__data WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
        { __data: patch, tid: existing.id, uid: userId },
      );
      return JournalEntry.parse({ ...existing, ...patch, date });
    }
    const created = await this.create({ ...input, user: userId });
    return JournalEntry.parse(created);
  }

  /** The entry for one date, or null when the user never wrote that day. */
  async getForDate(userId: string, date: string): Promise<JournalEntry | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM journal
        WHERE date = $date AND ${USER_WHERE} LIMIT 1;`,
      { date, uid: userId },
    );
    const p = this.plain(rows?.[0]);
    if (!p) return null;
    const parsed = JournalEntry.safeParse(p);
    return parsed.success ? parsed.data : null;
  }

  /** All entries in [from, to] (inclusive ISO dates). */
  async byRange(
    userId: string,
    from: string,
    to: string,
  ): Promise<JournalEntry[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM journal
        WHERE date >= $from AND date <= $to AND ${USER_WHERE};`,
      { from, to, uid: userId },
    );
    return (rows ?? [])
      .map((r) => JournalEntry.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  /** Drop the entry for one date. */
  async deleteForDate(userId: string, date: string): Promise<void> {
    await this.db.query(
      `DELETE journal WHERE date = $date AND ${USER_WHERE};`,
      { date, uid: userId },
    );
  }
}
