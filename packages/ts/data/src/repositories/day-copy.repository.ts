import { BaseRepository } from '../base.repository';

/**
 * The day's generated copy (the warm intro + per-block recommendation text),
 * persisted per (user, date). The hash-keyed cache serves exact-input
 * repeats; THIS record makes the copy durable and cross-device: a plan
 * refined on the phone (with its health snapshot) shows the same words on
 * the web, and `refine: false` quiet refreshes re-apply them for free
 * instead of falling back to the deterministic copy.
 */
export interface DayCopy {
  intro: string;
  /** Block id → refined recommendation text. */
  recs: Record<string, string>;
  /** Whether device-health context flavored this copy. */
  healthAware: boolean;
  createdAt: string;
}

export class DayCopyRepository extends BaseRepository {
  protected tableName = 'day_copy';

  private id(userId: string, date: string): string {
    return `${userId}_${date}`;
  }

  async get(userId: string, date: string): Promise<DayCopy | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT * FROM type::record('day_copy', $id);`,
      { id: this.id(userId, date) },
    );
    const row = rows?.[0] as Partial<DayCopy> | undefined;
    if (!row || typeof row.intro !== 'string') return null;
    return {
      intro: row.intro,
      recs: (row.recs as Record<string, string>) ?? {},
      healthAware: row.healthAware === true,
      createdAt: typeof row.createdAt === 'string' ? row.createdAt : '',
    };
  }

  async save(userId: string, date: string, copy: DayCopy): Promise<void> {
    await this.db.query(
      `UPSERT type::record('day_copy', $id) CONTENT $data;`,
      { id: this.id(userId, date), data: copy },
    );
  }
}
