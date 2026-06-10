import { Injectable } from '@nestjs/common';
import { OnboardingProfile } from '@pendi/types';
import { BaseRepository } from '../db/base.repository';
import { AVATAR_BUCKET, DbService } from '../db/db.service';

/** Profiles are keyed by the user's id (`profile:⟨userId⟩` — one per account). */
@Injectable()
export class ProfileRepository extends BaseRepository {
  protected tableName = 'profile';
  constructor(db: DbService) {
    super(db);
  }

  async get(userId: string): Promise<OnboardingProfile | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT * FROM type::record('profile', $uid);`,
      { uid: userId },
    );
    if (!rows?.[0]) return null;
    const parsed = OnboardingProfile.safeParse(rows[0]);
    return parsed.success ? parsed.data : null;
  }

  async save(
    userId: string,
    profile: OnboardingProfile,
  ): Promise<OnboardingProfile> {
    await this.db.query(`UPSERT type::record('profile', $uid) CONTENT $data;`, {
      uid: userId,
      data: profile,
    });
    return profile;
  }

  async remove(userId: string): Promise<void> {
    await this.db.query(`DELETE type::record('profile', $uid);`, {
      uid: userId,
    });
  }
}

export interface AvatarData {
  bytes: Uint8Array;
  mime: string;
}

/** Avatar bytes live in a SurrealDB file bucket; metadata in `avatar:⟨userId⟩`. */
@Injectable()
export class AvatarRepository extends BaseRepository {
  protected tableName = 'avatar';
  constructor(db: DbService) {
    super(db);
  }

  get enabled(): boolean {
    return this.dbService.avatarsEnabled;
  }

  async put(userId: string, bytes: Uint8Array, mime: string): Promise<void> {
    if (!this.enabled) throw new Error('Avatar storage not available');
    const b64 = Buffer.from(bytes).toString('base64');
    await this.db.query(
      `type::file($bucket, $key).put(encoding::base64::decode($b64));`,
      { bucket: AVATAR_BUCKET, key: userId, b64 },
    );
    await this.db.query(`UPSERT type::record('avatar', $uid) CONTENT $data;`, {
      uid: userId,
      data: { mime, updatedAt: new Date().toISOString() },
    });
  }

  async get(userId: string): Promise<AvatarData | null> {
    if (!this.enabled) return null;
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

  async remove(userId: string): Promise<void> {
    if (!this.enabled) return;
    await this.db.query(`type::file($bucket, $key).delete();`, {
      bucket: AVATAR_BUCKET,
      key: userId,
    });
    await this.db.query(`DELETE type::record('avatar', $uid);`, {
      uid: userId,
    });
  }
}
