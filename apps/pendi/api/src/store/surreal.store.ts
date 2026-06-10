import { Logger } from '@nestjs/common';
import { RecordId, type Surreal } from 'surrealdb';
import { OnboardingProfile, ScheduleVersion, DayOverride } from '@pendi/types';
import type { AvatarData, Store } from './store.interface';
import { connectSurreal, type SurrealConnectConfig } from './surreal-connect';

export type SurrealConfig = SurrealConnectConfig;

/** Object-storage bucket for profile avatars (file backend; see docker-compose). */
const AVATAR_BUCKET = 'avatars';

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
  private readonly logger = new Logger(SurrealStore.name);
  /** True once the avatar bucket is defined (needs the server's `files` feature). */
  avatarsEnabled = false;

  constructor(private readonly cfg: SurrealConfig) {}

  async init(): Promise<void> {
    this.db = await connectSurreal(this.cfg);
    await this.db.query(`
      DEFINE TABLE IF NOT EXISTS profile SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS schedule SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS override SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS avatar SCHEMALESS;
      DEFINE INDEX IF NOT EXISTS schedule_user ON schedule FIELDS user;
      DEFINE INDEX IF NOT EXISTS override_user_date ON override FIELDS user, date;
    `);
    // Avatar object storage is optional: it needs SurrealDB started with
    // `--allow-experimental files` and SURREAL_BUCKET_FOLDER_ALLOWLIST. Guard it
    // so a server without those flags doesn't take the whole API down.
    try {
      await this.db.query(
        `DEFINE BUCKET IF NOT EXISTS ${AVATAR_BUCKET} BACKEND "file:/data/buckets/avatars";`,
      );
      this.avatarsEnabled = true;
    } catch (err) {
      this.logger.warn(
        `Avatar bucket unavailable (${(err as Error).message}). ` +
          `Start SurrealDB with "--allow-experimental files" and ` +
          `SURREAL_BUCKET_FOLDER_ALLOWLIST=/data/buckets to enable profile avatars.`,
      );
    }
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

  async clearSchedules(userId: string): Promise<void> {
    await this.db.query(
      `DELETE schedule WHERE user = type::record('user', $uid);`,
      { uid: userId },
    );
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

  async clearOverridesFrom(userId: string, fromDate: string): Promise<void> {
    await this.db.query(
      `DELETE override WHERE user = type::record('user', $uid) AND date >= $from;`,
      { uid: userId, from: fromDate },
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

  async putAvatar(
    userId: string,
    bytes: Uint8Array,
    mime: string,
  ): Promise<void> {
    if (!this.avatarsEnabled) throw new Error('Avatar storage not available');
    const b64 = Buffer.from(bytes).toString('base64');
    // Bytes travel as base64 and are decoded to SurrealDB `bytes` server-side, so
    // we never depend on SDK binary-binding quirks. One file per user (key = uid).
    await this.db.query(
      `type::file($bucket, $key).put(encoding::base64::decode($b64));`,
      { bucket: AVATAR_BUCKET, key: userId, b64 },
    );
    await this.db.query(`UPSERT type::record('avatar', $uid) CONTENT $data;`, {
      uid: userId,
      data: { mime, updatedAt: new Date().toISOString() },
    });
  }

  async getAvatar(userId: string): Promise<AvatarData | null> {
    if (!this.avatarsEnabled) return null;
    const [meta] = await this.db.query<[{ mime?: string }[]]>(
      `SELECT mime FROM type::record('avatar', $uid);`,
      { uid: userId },
    );
    const mime = meta?.[0]?.mime;
    if (!mime) return null;
    const [b64] = await this.db.query<[(string | null)[]]>(
      `RETURN encoding::base64::encode(type::file($bucket, $key).get());`,
      { bucket: AVATAR_BUCKET, key: userId },
    );
    const encoded = Array.isArray(b64) ? b64[0] : (b64 as unknown as string);
    if (!encoded) return null;
    return { bytes: new Uint8Array(Buffer.from(encoded, 'base64')), mime };
  }

  async deleteAvatar(userId: string): Promise<void> {
    if (!this.avatarsEnabled) return;
    await this.db.query(`type::file($bucket, $key).delete();`, {
      bucket: AVATAR_BUCKET,
      key: userId,
    });
    await this.db.query(`DELETE type::record('avatar', $uid);`, {
      uid: userId,
    });
  }

  async deleteAllUserData(userId: string): Promise<void> {
    await this.deleteAvatar(userId);
    await this.db.query(
      `DELETE type::record('profile', $uid);
       DELETE schedule WHERE user = type::record('user', $uid);
       DELETE override WHERE user = type::record('user', $uid);`,
      { uid: userId },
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
