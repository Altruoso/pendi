import { CycleActuals } from "@pendi/types";
import { BaseRepository } from "../base.repository";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

/**
 * User-logged cycle actuals (docs/GOALS.md) — the social / you-time hours
 * that really happened, one row per user+date. Reality over allotment: where
 * one of these exists, the balance views speak from it instead of the plan.
 */
export class CycleLogRepository extends BaseRepository {
  protected tableName = "cycle_log";

  /** Merge-upsert the actuals for one date (only provided fields change). */
  async upsertFor(userId: string, input: CycleActuals): Promise<CycleActuals> {
    const { date, ...patch } = input;
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM cycle_log
        WHERE date = $date AND ${USER_WHERE} LIMIT 1;`,
      { date, uid: userId },
    );
    const existing = this.plain(rows?.[0]) as { id?: string } | undefined;
    if (existing?.id) {
      await this.db.query(
        `UPDATE cycle_log MERGE $__data WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
        { __data: patch, tid: existing.id, uid: userId },
      );
      return CycleActuals.parse({ ...existing, ...patch, date });
    }
    const created = await this.create({ ...input, user: userId });
    return CycleActuals.parse(created);
  }

  /** All logged actuals in [from, to] (inclusive ISO dates). */
  async byRange(
    userId: string,
    from: string,
    to: string,
  ): Promise<CycleActuals[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM cycle_log
        WHERE date >= $from AND date <= $to AND ${USER_WHERE};`,
      { from, to, uid: userId },
    );
    return (rows ?? [])
      .map((r) => CycleActuals.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }
}
