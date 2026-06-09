import type { Surreal } from 'surrealdb';
import { OnboardingProfile, type PlanHistoryEntry } from '@pendi/types';
import type { Store } from './store.interface';
import { connectSurreal, type SurrealConnectConfig } from './surreal-connect';

export type SurrealConfig = SurrealConnectConfig;

interface HistoryRow {
  date: string;
  interest?: string | null;
  activityType?: string | null;
}

/**
 * App-domain persistence on SurrealDB v3 (SDK 2.x): profiles + plan history,
 * keyed by the Better Auth user id. Accounts/sessions are owned by Better Auth
 * (its own tables in the same database). Records use `type::record()` (v3).
 */
export class SurrealStore implements Store {
  readonly kind = 'surrealdb';
  private db!: Surreal;

  constructor(private readonly cfg: SurrealConfig) {}

  async init(): Promise<void> {
    this.db = await connectSurreal(this.cfg);
    await this.db.query(`
      DEFINE TABLE IF NOT EXISTS profile SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS history SCHEMALESS;
    `);
  }

  async close(): Promise<void> {
    await this.db?.close();
  }

  async getProfile(userId: string): Promise<OnboardingProfile | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT * FROM type::record('profile', $uid);`,
      { uid: userId },
    );
    if (!rows?.[0]) return null;
    const parsed = OnboardingProfile.safeParse(rows[0]);
    return parsed.success ? parsed.data : null;
  }

  async saveProfile(
    userId: string,
    profile: OnboardingProfile,
  ): Promise<OnboardingProfile> {
    await this.db.query(`UPSERT type::record('profile', $uid) CONTENT $data;`, {
      uid: userId,
      data: profile,
    });
    return profile;
  }

  async addHistory(userId: string, entries: PlanHistoryEntry[]): Promise<void> {
    for (const e of entries) {
      await this.db.query(`CREATE history CONTENT $data;`, {
        data: {
          userId,
          date: e.date,
          interest: e.interest ?? null,
          activityType: e.activityType ?? null,
        },
      });
    }
  }

  async getHistory(userId: string): Promise<PlanHistoryEntry[]> {
    const [rows] = await this.db.query<[HistoryRow[]]>(
      `SELECT date, interest, activityType FROM history
         WHERE userId = $uid ORDER BY date DESC LIMIT 90;`,
      { uid: userId },
    );
    return (rows ?? []).map((r) => ({
      date: r.date,
      interest: r.interest ?? undefined,
      activityType:
        (r.activityType as PlanHistoryEntry['activityType']) ?? undefined,
    }));
  }
}
