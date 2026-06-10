import type { Surreal } from 'surrealdb';
import { OnboardingProfile } from '@pendi/types';
import type { Store, StoredDay } from './store.interface';
import { connectSurreal, type SurrealConnectConfig } from './surreal-connect';

export type SurrealConfig = SurrealConnectConfig;

interface DayRow {
  date: string;
  ics: string;
}

/**
 * App-domain persistence on SurrealDB v3 (SDK 2.x): profiles + day plans (stored
 * as ICS, one document per day). Profiles are keyed by the user's record id
 * (`profile:⟨userId⟩`, a point lookup); a day's record id is the composite
 * `day:[userId, date]` (so regenerating a day upserts in place — no row-per-
 * activity bloat) and carries a `user` **record link** indexed by `(user, date)`.
 * Accounts/sessions are owned by Better Auth (its own tables in the same database).
 */
export class SurrealStore implements Store {
  readonly kind = 'surrealdb';
  private db!: Surreal;

  constructor(private readonly cfg: SurrealConfig) {}

  async init(): Promise<void> {
    this.db = await connectSurreal(this.cfg);
    await this.db.query(`
      DEFINE TABLE IF NOT EXISTS profile SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS day SCHEMALESS;
      DEFINE INDEX IF NOT EXISTS day_user_date ON day FIELDS user, date;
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

  async saveDay(userId: string, date: string, ics: string): Promise<void> {
    // Composite record id `day:[user, date]` → one row per user+day; UPSERT
    // overwrites when the day is regenerated. `user` is a joinable record link.
    await this.db.query(
      `UPSERT type::record('day', [$uid, $date]) CONTENT {
         user: type::record('user', $uid),
         date: $date,
         ics: $ics,
       };`,
      { uid: userId, date, ics },
    );
  }

  async getDay(userId: string, date: string): Promise<string | null> {
    const [rows] = await this.db.query<[{ ics: string }[]]>(
      `SELECT ics FROM type::record('day', [$uid, $date]);`,
      { uid: userId, date },
    );
    return rows?.[0]?.ics ?? null;
  }

  async getRecentDays(userId: string, limit = 90): Promise<StoredDay[]> {
    const [rows] = await this.db.query<[DayRow[]]>(
      `SELECT date, ics FROM day
         WHERE user = type::record('user', $uid)
         ORDER BY date DESC LIMIT ${Math.trunc(limit)};`,
      { uid: userId },
    );
    return (rows ?? []).map((r) => ({ date: r.date, ics: r.ics }));
  }
}
