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
 * App-domain persistence on SurrealDB v3 (SDK 2.x): profiles + plan history.
 * Profiles are keyed by the user's record id (`profile:⟨userId⟩`, a point
 * lookup); history rows carry a `user` **record link** to the Better Auth user
 * record (`user:⟨id⟩`), indexed by `(user, date)`. Accounts/sessions are owned
 * by Better Auth (its own tables in the same database).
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
      DEFINE INDEX IF NOT EXISTS history_user_date ON history FIELDS user, date;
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
    if (entries.length === 0) return;
    // `user` is a record link to the Better Auth user record (`user:⟨id⟩`), not a
    // bare string — indexed and joinable. Insert the batch in one query.
    await this.db.query(
      `FOR $e IN $entries {
         CREATE history CONTENT {
           user: type::record('user', $uid),
           date: $e.date,
           interest: $e.interest,
           activityType: $e.activityType,
         };
       };`,
      {
        uid: userId,
        entries: entries.map((e) => ({
          date: e.date,
          interest: e.interest ?? null,
          activityType: e.activityType ?? null,
        })),
      },
    );
  }

  async getHistory(userId: string): Promise<PlanHistoryEntry[]> {
    const [rows] = await this.db.query<[HistoryRow[]]>(
      `SELECT date, interest, activityType FROM history
         WHERE user = type::record('user', $uid) ORDER BY date DESC LIMIT 90;`,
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
