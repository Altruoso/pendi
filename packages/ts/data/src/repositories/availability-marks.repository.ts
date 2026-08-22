import { isOrderedClockWindow, mergeClockWindows } from "@pendi/types";
import { BaseRepository } from "../base.repository";
import { MAX_IN_LIST, queryInChunks } from "../internal/query";

/** One hand-marked "I'm free here" window; a user may draw several on a date.
 *  Times are wall-clock "HH:MM" on that date.
 *
 *  Every write re-merges the date through `mergeClockWindows`, so a person's
 *  windows come back disjoint and non-touching — **what each write leaves
 *  behind, not a storage constraint**: nothing here is UNIQUE, and
 *  {@link AvailabilityMarksRepository.saveWindow} spells out the one
 *  interleaving that can be read mid-flight. Nothing derives or recomputes
 *  these rows. */
export type AvailabilityMarkRow = {
  /**
   * The window's OPAQUE handle. Two id shapes live in this table and both are
   * addressable: a legacy composite `[user, date]`, which `meta::id(id)` returns
   * as an ARRAY and which surfaces here joined with ":", and an ordinary record
   * id, which surfaces verbatim.
   *
   * **Only this file may look inside it** — `legacyRecordId` below is the one
   * place that does. To everyone else it identifies a window ONLY together with
   * its owner, and every write here is scoped by `user`, so holding somebody
   * else's token buys nothing.
   */
  id: string;
  user: string;
  date: string;
  start: string;
  end: string;
};

/** The `[user, date]` array record id a legacy row is addressed by, or null for
 *  an ordinary one.
 *
 *  Anchored on the CALLER's own user id rather than on "the text before the last
 *  colon": that makes the split exact even for a user id CONTAINING a colon, and
 *  makes another user's row unaddressable — a token whose prefix is not your id
 *  simply is not legacy. Random record ids are alphanumeric, so a new-style
 *  token cannot take this branch. */
function legacyRecordId(userId: string, id: string): [string, string] | null {
  const prefix = `${userId}:`;
  if (!id.startsWith(prefix)) return null;
  const date = id.slice(prefix.length);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? [userId, date] : null;
}

/** Address one window by its opaque token, whichever id shape it came from:
 *  `$<t>` is the token itself and `$<l>` the reconstructed `[user, date]` array,
 *  NULL — which equals nothing — when the token is not legacy. Always used
 *  alongside `user = $uid`. */
const idMatch = (t: string, l: string) =>
  `(meta::id(id) = $${t} OR meta::id(id) = $${l})`;

/** Every field a client needs, with the record id projected to its token. */
const FIELDS = `meta::id(id) AS id, user, date, start, end`;

/** Wrap a batch so it applies all-or-nothing. **SurrealDB commits each statement
 *  of an unwrapped multi-statement query SEPARATELY**, so a re-merge — always
 *  "delete the rows the merge replaced, create the ones it produced" — is
 *  interruptible between the two, leaving the user's day emptier than they left
 *  it and no record of what was there.
 *
 *  Atomicity, NOT isolation: the merge is computed in JS from a read in an
 *  earlier round trip, so two writers on one date are not serialized.
 *  {@link AvailabilityMarksRepository.saveWindow} says what that leaves
 *  possible. */
const atomically = (stmts: readonly string[]): string =>
  ["BEGIN TRANSACTION;", ...stmts, "COMMIT TRANSACTION;"].join("\n");

export class AvailabilityMarksRepository extends BaseRepository {
  protected tableName = "availability_mark";

  /** `meta::id(id)` gives a string for an ordinary record id and an ARRAY for
   *  the legacy composite one; both become the row's opaque token here. */
  private toRow(r: Record<string, unknown>): AvailabilityMarkRow | null {
    const id = Array.isArray(r.id)
      ? r.id.map(String).join(":")
      : typeof r.id === "string"
        ? r.id
        : null;
    if (
      id == null ||
      id === "" ||
      typeof r.user !== "string" ||
      typeof r.date !== "string" ||
      typeof r.start !== "string" ||
      typeof r.end !== "string"
    ) {
      return null;
    }
    return { id, user: r.user, date: r.date, start: r.start, end: r.end };
  }

  private rows(rows: Record<string, unknown>[] | undefined) {
    return (rows ?? [])
      .flatMap((r) => {
        const row = this.toRow(r);
        return row ? [row] : [];
      })
      .sort((a, b) =>
        a.date === b.date
          ? a.start < b.start
            ? -1
            : a.start > b.start
              ? 1
              : 0
          : a.date < b.date
            ? -1
            : 1,
      );
  }

  /**
   * Every listed user's marks inside [from, to], inclusive local dates.
   *
   * Chunked at {@link MAX_IN_LIST}: a circle has no membership cap, and one `IN`
   * list longer than that abandons the index and scans the table. Ordering comes
   * from `rows()` in TS, so splitting the read costs it nothing.
   */
  async listByUsers(
    userIds: string[],
    from: string,
    to: string,
  ): Promise<AvailabilityMarkRow[]> {
    const rows = await queryInChunks<Record<string, unknown>>(
      this.db,
      userIds,
      "uids",
      `SELECT ${FIELDS} FROM availability_mark
        WHERE user IN $uids AND date >= $from AND date <= $to;`,
      { from, to },
    );
    return this.rows(rows);
  }

  /** One user's windows on one date, ascending. */
  async listForUserDate(
    userId: string,
    date: string,
  ): Promise<AvailabilityMarkRow[]> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT ${FIELDS} FROM availability_mark
        WHERE user = $uid AND date = $date;`,
      { uid: userId, date },
    );
    return this.rows(rows);
  }

  /**
   * Draw one window, and leave the date canonical. `id` absent creates; `id`
   * present re-draws that one. Either way the date is re-merged, so overlapping
   * or touching windows collapse into one.
   *
   * **What that guarantees, exactly.** The write is all-or-nothing, and a single
   * writer can never persist two of a person's windows over the same minute. It
   * is NOT serialized: the read is its own round trip with no unique index and
   * no version check, so two tabs can both compute against the same pre-write
   * snapshot and both land, leaving an overlap neither could see. That state is
   * self-correcting — the next write on the date merges those rows like any
   * others — but a read in between can observe it, which is why the wire type
   * tells clients to render what they are given.
   *
   * **REJECTS a window covering nothing** (`end <= start`) loudly rather than
   * writing it or quietly doing nothing: `mergeClockWindows` drops such a
   * window, so with an `id` the merge comes out empty and a method called "save"
   * would DELETE the window the id names.
   *
   * An `id` naming a window on ANOTHER date MOVES it. An `id` naming no window
   * at all is a create — the id says which window is being edited, it is not a
   * lock, and a stale one from a second tab must not throw away the drag.
   *
   * Ids are stable where the window is: a row whose start/end survive the merge
   * keeps its id, so the graph's keyed bars stay put rather than being torn down
   * and rebuilt. Rows the merge changed are replaced, and get new ids.
   */
  async saveWindow(
    userId: string,
    input: { id?: string; date: string; start: string; end: string },
  ): Promise<AvailabilityMarkRow[]> {
    if (!isOrderedClockWindow(input)) {
      throw new Error(
        `availability window covers nothing: ${input.start}-${input.end}`,
      );
    }
    // ONE reading of the id for the whole method, so "is this an edit?" cannot
    // be answered differently per branch. An empty string is not an id, which
    // agrees with `SaveAvailabilityMarkRequest.id` being `.min(1)`.
    const id = input.id ? input.id : null;
    const day = await this.listForUserDate(userId, input.date);
    const others = id != null ? day.filter((r) => r.id !== id) : day;
    const merged = mergeClockWindows([
      ...others,
      { start: input.start, end: input.end },
    ]);

    const key = (w: { start: string; end: string }) => `${w.start}-${w.end}`;
    const wanted = new Set(merged.map(key));
    const kept = new Set<string>();
    const drop: string[] = [];
    for (const row of day) {
      const k = key(row);
      // `!kept.has(k)` keeps exactly one row per surviving window, so a table
      // that somehow holds duplicates converges instead of preserving them.
      if (wanted.has(k) && !kept.has(k)) kept.add(k);
      else drop.push(row.id);
    }
    const create = merged.filter((w) => !kept.has(key(w)));
    // The window being re-drawn is not on this date, so this is a cross-date
    // MOVE and the row it left behind has to go, or the user ends up with two.
    // A no-op when the id is simply stale and names nothing anywhere.
    const movedId = id != null && !day.some((r) => r.id === id) ? id : null;
    if (!drop.length && !create.length && movedId == null) return day;

    const stmts: string[] = [];
    const bind: Record<string, unknown> = { uid: userId, date: input.date };
    if (movedId != null) {
      stmts.push(
        `DELETE availability_mark WHERE user = $uid AND ${idMatch("mt", "ml")};`,
      );
      bind.mt = movedId;
      bind.ml = legacyRecordId(userId, movedId);
    }
    drop.forEach((rowId, i) => {
      stmts.push(
        `DELETE availability_mark
          WHERE user = $uid AND date = $date AND ${idMatch(`t${i}`, `l${i}`)};`,
      );
      bind[`t${i}`] = rowId;
      bind[`l${i}`] = legacyRecordId(userId, rowId);
    });
    create.forEach((w, i) => {
      stmts.push(`CREATE availability_mark CONTENT $c${i};`);
      bind[`c${i}`] = {
        user: userId,
        date: input.date,
        start: w.start,
        end: w.end,
      };
    });
    await this.db.query(atomically(stmts), bind);
    return this.listForUserDate(userId, input.date);
  }

  /** Remove ONE window by its opaque token, scoped by `user` as well as id so a
   *  token alone never deletes somebody else's. Idempotent: a token naming
   *  nothing of yours is a no-op, which is what a double-tap and a retry
   *  need. */
  async removeById(userId: string, id: string): Promise<void> {
    await this.db.query(
      `DELETE availability_mark
        WHERE user = $uid AND ${idMatch("t", "l")};`,
      { uid: userId, t: id, l: legacyRecordId(userId, id) },
    );
  }

  /** Clear the whole date — every window the user drew on it. Addressed by
   *  columns, not by record id, so it takes legacy composite rows and new ones
   *  alike. */
  async removeForDate(userId: string, date: string): Promise<void> {
    await this.db.query(
      `DELETE availability_mark WHERE user = $uid AND date = $date;`,
      { uid: userId, date },
    );
  }

  async purgeForUser(userId: string): Promise<void> {
    await this.db.query(`DELETE availability_mark WHERE user = $uid;`, {
      uid: userId,
    });
  }
}
