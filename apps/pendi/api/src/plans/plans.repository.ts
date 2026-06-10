import { Injectable } from '@nestjs/common';
import { ScheduleVersion, DayOverride } from '@pendi/types';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';

/** Matches rows whose `user` is a plain id string OR a legacy record link. */
const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

/** Append-only schedule versions (record id = the version's uuid). */
@Injectable()
export class ScheduleRepository extends BaseRepository {
  protected tableName = 'schedule';
  constructor(db: DbService) {
    super(db);
  }

  async listByUser(userId: string): Promise<ScheduleVersion[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT meta::id(id) AS id, priority, validFrom, validUntil, blocks, source, createdAt
         FROM schedule WHERE ${USER_WHERE}
         ORDER BY priority DESC, validFrom DESC, createdAt DESC;`,
      { uid: userId },
    );
    return (rows ?? [])
      .map((r) => ScheduleVersion.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  async append(userId: string, version: ScheduleVersion): Promise<void> {
    const { id, ...rest } = version;
    await this.db.query(`CREATE type::record('schedule', $sid) CONTENT $data;`, {
      sid: id,
      data: { ...rest, user: userId },
    });
  }

  async clearByUser(userId: string): Promise<void> {
    await this.db.query(`DELETE schedule WHERE ${USER_WHERE};`, {
      uid: userId,
    });
  }
}

/** Per-day overrides; composite NATURAL record id [user, date, uid] → upserts. */
@Injectable()
export class OverrideRepository extends BaseRepository {
  protected tableName = 'override';
  constructor(db: DbService) {
    super(db);
  }

  async upsert(userId: string, override: DayOverride): Promise<void> {
    await this.db.query(
      `UPSERT type::record('override', [$uid, $date, $blockUid]) CONTENT $data;`,
      {
        uid: userId,
        date: override.date,
        blockUid: override.uid,
        data: {
          date: override.date,
          uid: override.uid,
          op: override.op,
          patch: override.patch ?? null,
          source: override.source,
          createdAt: override.createdAt,
          user: userId,
        },
      },
    );
  }

  async remove(userId: string, date: string, uid: string): Promise<void> {
    await this.db.query(
      `DELETE type::record('override', [$uid, $date, $blockUid]);`,
      { uid: userId, date, blockUid: uid },
    );
  }

  async clearFrom(userId: string, fromDate: string): Promise<void> {
    await this.db.query(
      `DELETE override WHERE ${USER_WHERE} AND date >= $from;`,
      { uid: userId, from: fromDate },
    );
  }

  byDate(userId: string, date: string): Promise<DayOverride[]> {
    return this.read(
      `SELECT date, uid, op, patch, source, createdAt FROM override
         WHERE ${USER_WHERE} AND date = $date;`,
      { uid: userId, date },
    );
  }

  byRange(userId: string, from: string, to: string): Promise<DayOverride[]> {
    return this.read(
      `SELECT date, uid, op, patch, source, createdAt FROM override
         WHERE ${USER_WHERE} AND date >= $from AND date <= $to;`,
      { uid: userId, from, to },
    );
  }

  private async read(
    sql: string,
    vars: Record<string, unknown>,
  ): Promise<DayOverride[]> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(sql, vars);
    return (rows ?? [])
      .map((r) =>
        DayOverride.safeParse({
          ...this.plain(r),
          id: `${r.date as string}:${r.uid as string}`,
        }),
      )
      .flatMap((p) => (p.success ? [p.data] : []));
  }
}
