import { BaseRepository } from "../base.repository";

/** One hand-marked "I'm free here" window, keyed by the composite NATURAL id
 *  `[userId, date]` — one mark per user per day, so a re-drag is an idempotent
 *  UPSERT and cancelling is a point-delete. Purely manual by design: nothing
 *  derives these rows, nothing recomputes them (the availability graph's whole
 *  contract). Times are wall-clock "HH:MM" on the row's date. */
export type AvailabilityMarkRow = {
  user: string;
  date: string;
  start: string;
  end: string;
};

export class AvailabilityMarksRepository extends BaseRepository {
  protected tableName = "availability_mark";

  async upsert(
    userId: string,
    date: string,
    start: string,
    end: string,
  ): Promise<void> {
    await this.db.query(
      `UPSERT type::record('availability_mark', [$uid, $date])
         CONTENT { user: $uid, date: $date, start: $start, end: $end };`,
      { uid: userId, date, start, end },
    );
  }

  async remove(userId: string, date: string): Promise<void> {
    await this.db.query(
      `DELETE type::record('availability_mark', [$uid, $date]);`,
      { uid: userId, date },
    );
  }

  /** Every listed user's marks inside [from, to] (inclusive local dates) —
   *  one query for a whole graph view (me + friend, or a circle's members). */
  async listByUsers(
    userIds: string[],
    from: string,
    to: string,
  ): Promise<AvailabilityMarkRow[]> {
    if (!userIds.length) return [];
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT user, date, start, end FROM availability_mark
        WHERE user IN $uids AND date >= $from AND date <= $to;`,
      { uids: userIds, from, to },
    );
    return (rows ?? [])
      .filter(
        (r) =>
          typeof r.user === "string" &&
          typeof r.date === "string" &&
          typeof r.start === "string" &&
          typeof r.end === "string",
      )
      .map((r) => ({
        user: String(r.user),
        date: String(r.date),
        start: String(r.start),
        end: String(r.end),
      }));
  }

  async purgeForUser(userId: string): Promise<void> {
    await this.db.query(`DELETE availability_mark WHERE user = $uid;`, {
      uid: userId,
    });
  }
}
