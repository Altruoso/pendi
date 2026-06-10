import { RecordId, type Surreal } from 'surrealdb';
import { OnboardingProfile, ScheduleVersion, DayOverride } from '@pendi/types';
import type { Store } from './store.interface';
import { connectSurreal, type SurrealConnectConfig } from './surreal-connect';

export type SurrealConfig = SurrealConnectConfig;

/**
 * App-domain persistence on SurrealDB v3 (SDK 2.x). Profiles are keyed by the
 * user's record id (`profile:⟨userId⟩`). Schedule versions live in `schedule`
 * (record id = the version id; `user` record link, indexed); per-day overrides
 * live in `override` with the composite record id `override:[user, date, uid]`
 * (so re-saving an override upserts in place). Accounts/sessions are Better Auth's.
 */
export class SurrealStore implements Store {
  readonly kind = 'surrealdb';
  private db!: Surreal;

  constructor(private readonly cfg: SurrealConfig) {}

  async init(): Promise<void> {
    this.db = await connectSurreal(this.cfg);
    await this.db.query(`
      DEFINE TABLE IF NOT EXISTS profile SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS schedule SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS override SCHEMALESS;
      DEFINE INDEX IF NOT EXISTS schedule_user ON schedule FIELDS user;
      DEFINE INDEX IF NOT EXISTS override_user_date ON override FIELDS user, date;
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

  async appendSchedule(
    userId: string,
    version: ScheduleVersion,
  ): Promise<void> {
    const { id, ...rest } = version;
    await this.db.query(
      `CREATE type::record('schedule', $sid) CONTENT $data;`,
      {
        sid: id,
        data: { ...rest, user: new RecordId('user', userId) },
      },
    );
  }

  async getSchedules(userId: string): Promise<ScheduleVersion[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT meta::id(id) AS id, priority, validFrom, validUntil, blocks, source, createdAt
         FROM schedule WHERE user = type::record('user', $uid)
         ORDER BY priority DESC, validFrom DESC;`,
      { uid: userId },
    );
    return (rows ?? [])
      .map((r) => ScheduleVersion.safeParse(r))
      .filter((p) => p.success)
      .map((p) => p.data);
  }

  async saveOverride(userId: string, override: DayOverride): Promise<void> {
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
          user: new RecordId('user', userId),
        },
      },
    );
  }

  async deleteOverride(
    userId: string,
    date: string,
    uid: string,
  ): Promise<void> {
    await this.db.query(
      `DELETE type::record('override', [$uid, $date, $blockUid]);`,
      { uid: userId, date, blockUid: uid },
    );
  }

  async getOverrides(userId: string, date: string): Promise<DayOverride[]> {
    return this.readOverrides(
      `SELECT date, uid, op, patch, source, createdAt FROM override
         WHERE user = type::record('user', $uid) AND date = $date;`,
      { uid: userId, date },
    );
  }

  async getOverridesRange(
    userId: string,
    from: string,
    to: string,
  ): Promise<DayOverride[]> {
    return this.readOverrides(
      `SELECT date, uid, op, patch, source, createdAt FROM override
         WHERE user = type::record('user', $uid) AND date >= $from AND date <= $to;`,
      { uid: userId, from, to },
    );
  }

  private async readOverrides(
    sql: string,
    vars: Record<string, unknown>,
  ): Promise<DayOverride[]> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(sql, vars);
    return (rows ?? [])
      .map((r) =>
        DayOverride.safeParse({
          ...r,
          patch: r.patch ?? undefined, // SurrealDB stores absent patch as null
          id: `${r.date as string}:${r.uid as string}`,
        }),
      )
      .filter((p) => p.success)
      .map((p) => p.data);
  }
}
