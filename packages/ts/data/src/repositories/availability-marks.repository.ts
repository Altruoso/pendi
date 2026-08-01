import { isOrderedClockWindow, mergeClockWindows } from "@pendi/types";
import { BaseRepository } from "../base.repository";

/** One hand-marked "I'm free here" window. A user may draw SEVERAL on a date;
 *  every write re-merges the date through `mergeClockWindows` before it is
 *  persisted, so a person's windows on a date come back disjoint and
 *  non-touching. That is what each write leaves behind, not a storage
 *  constraint — nothing here is UNIQUE, and `saveWindow` spells out the one
 *  interleaving that can be read mid-flight. Purely manual by design: nothing
 *  derives these rows, nothing recomputes them (the availability graph's whole
 *  contract). Times are wall-clock "HH:MM" on the row's date. */
export type AvailabilityMarkRow = {
  /**
   * The window's OPAQUE handle, as handed to clients. Two shapes live in this
   * table and both are addressable:
   *
   *  - rows written before multi-window support carry the composite record id
   *    `[user, date]`; `meta::id(id)` returns that as an ARRAY, which surfaces
   *    here joined with ":" — `"<user>:<date>"` — the same convention
   *    `BaseRepository.plain` already uses for composite ids;
   *  - rows written since carry an ordinary random record id and surface as
   *    that id verbatim.
   *
   * Only this file may look inside it (`legacyRecordId` below is the one place
   * that does, and only to reconstruct the array id a legacy row is addressed
   * by). To everyone else it is an opaque string that identifies a window ONLY
   * together with its owner — every write here is scoped by `user` as well, so
   * holding someone else's token buys nothing.
   */
  id: string;
  user: string;
  date: string;
  start: string;
  end: string;
};

/** The `[user, date]` array record id a legacy row is addressed by, or null
 *  when this token is not one — i.e. when it is an ordinary record id.
 *
 *  A legacy token is exactly the owner's user id, a colon, and the row's date,
 *  because that is what `meta::id(id)` returns for a `[user, date]` record id
 *  once joined. Anchoring on the CALLER's own user id (not on "the text before
 *  the last colon") makes the split exact even for a user id containing a
 *  colon, and makes it impossible to address another user's row: a token whose
 *  prefix isn't your id simply isn't legacy, and the `user = $uid` clause on
 *  every statement catches it anyway. Random record ids are alphanumeric, so a
 *  new-style token cannot take this branch. */
function legacyRecordId(userId: string, id: string): [string, string] | null {
  const prefix = `${userId}:`;
  if (!id.startsWith(prefix)) return null;
  const date = id.slice(prefix.length);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? [userId, date] : null;
}

/** Address one window by its opaque token, whichever id shape it came from.
 *  `$<t>` binds the token itself (matches an ordinary record id) and `$<l>`
 *  binds the reconstructed `[user, date]` array (matches a legacy one, and is
 *  NULL — which equals nothing — when the token isn't legacy). Always used
 *  alongside `user = $uid`. */
const idMatch = (t: string, l: string) =>
  `(meta::id(id) = $${t} OR meta::id(id) = $${l})`;

/** Every field a client needs, with the record id projected to its token. */
const FIELDS = `meta::id(id) AS id, user, date, start, end`;

/** Wrap a batch so it applies all-or-nothing. SurrealDB commits each statement
 *  of an unwrapped multi-statement query SEPARATELY, so a re-merge — which is
 *  always "delete the rows the merge replaced, create the ones it produced" —
 *  would otherwise be interruptible exactly between the two, leaving the user's
 *  day emptier than they left it and no record of what was there. The same
 *  idiom guards the other delete-then-insert writes in this package
 *  (`CalendarRepository.replaceForSource`, `BillingRepository`'s alias fold).
 *
 *  It buys atomicity, not isolation: the merge is computed in JS from a read
 *  that happened in an earlier round trip, so this does not serialize two
 *  writers on one date. `saveWindow` says what that leaves possible. */
const atomically = (stmts: readonly string[]): string =>
  ["BEGIN TRANSACTION;", ...stmts, "COMMIT TRANSACTION;"].join("\n");

export class AvailabilityMarksRepository extends BaseRepository {
  protected tableName = "availability_mark";

  /** `meta::id(id)` gives a string for an ordinary record id and an array for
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

  /** Every listed user's marks inside [from, to] (inclusive local dates) —
   *  one query for a whole graph view (me + friend, or a circle's members).
   *  Served by `availability_mark_user_date`. */
  async listByUsers(
    userIds: string[],
    from: string,
    to: string,
  ): Promise<AvailabilityMarkRow[]> {
    if (!userIds.length) return [];
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT ${FIELDS} FROM availability_mark
        WHERE user IN $uids AND date >= $from AND date <= $to;`,
      { uids: userIds, from, to },
    );
    return this.rows(rows);
  }

  /** One user's windows on one date, ascending — the read half of every write
   *  below, and what the API hands back after a save. */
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
   * Draw one window, and leave the date canonical.
   *
   * `id` absent creates a window; `id` present re-draws that one (a move or a
   * resize). Either way the date's windows are re-merged, so overlapping or
   * touching windows collapse into one.
   *
   * WHAT THAT GUARANTEES, EXACTLY — the honest version, because a comment that
   * promises more than the code does is worse than none. Each write re-merges
   * the whole date from what it just read and applies the result in ONE
   * transaction, so (a) the write is all-or-nothing: a connection that dies
   * mid-batch cannot leave the day with the old window deleted and the merged
   * one never created, and (b) a single writer can never persist two of a
   * person's windows over the same minute. It is NOT serialized. The read is
   * its own round trip and there is no unique index and no version check, so
   * two writes to one date from two tabs can both compute against the same
   * pre-write snapshot and both land, leaving an overlap neither could see.
   * That state is self-correcting rather than sticky — the next write on the
   * date reads those rows and merges them like any others — but a read
   * in between can observe it, which is why the wire type tells clients to
   * render what they are given.
   *
   * REJECTS a window covering nothing (`end <= start`), loudly, rather than
   * writing it or quietly doing nothing: `mergeClockWindows` drops such a
   * window, so with an `id` the merge would come out empty and a method called
   * "save" would DELETE the window the id names. A caller that clamps a drag to
   * zero width has a bug, and it should hear about it. The HTTP path never
   * reaches this — `SaveAvailabilityMarkRequest` refuses it first.
   *
   * An `id` naming a window on ANOTHER date moves it: the window leaves its old
   * date and is merged into this one. An `id` naming no window at all is a
   * create — the id says which window is being edited, it is not a lock, and a
   * stale one (a second tab, a live update mid-drag) must not throw away the
   * user's drag.
   *
   * Ids are stable where the window is: a row whose start/end survive the merge
   * keeps its id, so adding a window elsewhere in the day doesn't renumber the
   * rest — the graph's keyed bars stay put instead of being torn down and
   * rebuilt. Rows the merge changed are replaced, and get new ids.
   *
   * Returns the date's windows after the write — the canonical answer, read
   * back from storage rather than predicted.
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
    // ONE reading of the id for the whole method. An empty string is not an id
    // — `SaveAvailabilityMarkRequest.id` is `.min(1)` and this agrees with it —
    // and collapsing it here means "is this an edit?" has a single answer
    // instead of one per branch, so a later edit to one branch cannot silently
    // disagree with another about the same value.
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
    // The window being re-drawn isn't on this date: it came from another one,
    // so this is a move and the row it left behind has to go. Without this a
    // cross-date drag would leave the original sitting where it was and the
    // user would end up with two. Harmlessly a no-op when the id is simply
    // stale and names nothing anywhere.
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

  /** Remove ONE window by its opaque token. Scoped by `user` as well as id, so
   *  a token alone never deletes someone else's window. Idempotent: a token
   *  naming nothing of yours is a no-op — the caller wants it gone and it is
   *  (which is also what a double-tap and a retry need). */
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

  /** @deprecated Same operation under its old name. Kept only so the API keeps
   *  compiling while the availability service moves over; call
   *  `removeForDate`. */
  async remove(userId: string, date: string): Promise<void> {
    return this.removeForDate(userId, date);
  }

  /** @deprecated The one-window-per-day write: replaces the date's windows with
   *  this single one. It exists to keep the API compiling and the app behaving
   *  for exactly as long as it takes the service to move onto `saveWindow`, and
   *  it is deleted with its last call site. Call `saveWindow`, which adds a
   *  window instead of replacing the day.
   *
   *  Clear and re-draw in ONE transaction, deliberately: a deprecated shim is
   *  the last place that should open a window in which the user has no mark at
   *  all, and every live save still comes through here.
   *
   *  One guarantee IS weaker than the statement it replaced, and it is worth
   *  naming rather than papering over. The old write was
   *  `UPSERT type::record('availability_mark', [$uid, $date])`: both writers
   *  addressed the same key, so the table could not physically hold two rows for
   *  a day however the requests interleaved. This addresses no shared key — on a
   *  date with no row yet, two concurrent saves each delete nothing and each
   *  CREATE a distinct id, and the date ends up with two rows. Transient (the
   *  next save on that date collapses it) and self-correcting, and the surface
   *  it can flicker through is `markFor()`'s `.find()` showing whichever row
   *  sorts first. The fix is not to harden this method — it is to delete it,
   *  which is what the multi-window service does, and after which two rows on a
   *  date is the intended state rather than a race. */
  async upsert(
    userId: string,
    date: string,
    start: string,
    end: string,
  ): Promise<void> {
    if (!isOrderedClockWindow({ start, end })) {
      throw new Error(`availability window covers nothing: ${start}-${end}`);
    }
    await this.db.query(
      atomically([
        `DELETE availability_mark WHERE user = $uid AND date = $date;`,
        `CREATE availability_mark CONTENT $c0;`,
      ]),
      { uid: userId, date, c0: { user: userId, date, start, end } },
    );
  }

  async purgeForUser(userId: string): Promise<void> {
    await this.db.query(`DELETE availability_mark WHERE user = $uid;`, {
      uid: userId,
    });
  }
}
