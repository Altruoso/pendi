import { OnboardingProfile } from "@pendi/types";
import { BaseRepository } from "../base.repository";
import { AVATAR_BUCKET } from "../schema";
import { base64ToBytes, bytesToBase64 } from "../internal/base64";

/** Profiles are keyed by the user's id (`profile:⟨userId⟩` — one per account). */
export class ProfileRepository extends BaseRepository {
  protected tableName = "profile";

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

/**
 * An avatar is EITHER uploaded bytes (bucket/inline) OR a remote provider URL
 * (e.g. a Discord/Google CDN link synced from a linked OAuth account). The two
 * are mutually exclusive on the `avatar:⟨userId⟩` row.
 */
export type AvatarResult =
  | ({ kind: "bytes" } & AvatarData)
  | { kind: "url"; url: string };

/**
 * Avatars, dual-backend behind one API:
 *  - bucket mode (server, `handle.avatarsEnabled`): bytes in a SurrealDB file
 *    bucket, metadata in `avatar:⟨userId⟩` — unchanged from before.
 *  - inline mode (embedded/local): the base64 payload lives in a `data` field
 *    on the metadata row itself. Single-user volumes; perfectly fine.
 */
export class AvatarRepository extends BaseRepository {
  protected tableName = "avatar";

  get enabled(): boolean {
    return this.handle.avatarsEnabled === true;
  }

  async put(userId: string, bytes: Uint8Array, mime: string): Promise<void> {
    const b64 = bytesToBase64(bytes);
    if (this.enabled) {
      await this.db.query(
        `type::file($bucket, $key).put(encoding::base64::decode($b64));`,
        { bucket: AVATAR_BUCKET, key: userId, b64 },
      );
      await this.db.query(
        `UPSERT type::record('avatar', $uid) CONTENT $data;`,
        { uid: userId, data: { mime, updatedAt: new Date().toISOString() } },
      );
      return;
    }
    await this.db.query(`UPSERT type::record('avatar', $uid) CONTENT $data;`, {
      uid: userId,
      data: { mime, data: b64, updatedAt: new Date().toISOString() },
    });
  }

  /**
   * Point the avatar at a remote provider URL (synced from a linked OAuth
   * account), replacing any previously-uploaded bytes. `CONTENT` overwrites the
   * whole row, so the old `mime`/`data` are dropped; we also delete the bucket
   * object so no orphan bytes linger.
   */
  async putUrl(userId: string, url: string): Promise<void> {
    if (this.enabled) {
      try {
        await this.db.query(`type::file($bucket, $key).delete();`, {
          bucket: AVATAR_BUCKET,
          key: userId,
        });
      } catch {
        // No bucket object (e.g. inline-era or never-uploaded) — nothing to drop.
      }
    }
    await this.db.query(`UPSERT type::record('avatar', $uid) CONTENT $data;`, {
      uid: userId,
      data: { url, updatedAt: new Date().toISOString() },
    });
  }

  async get(userId: string): Promise<AvatarResult | null> {
    const [meta] = await this.db.query<
      [{ mime?: string; data?: string; url?: string }[]]
    >(`SELECT mime, data, url FROM type::record('avatar', $uid);`, {
      uid: userId,
    });
    const row = meta?.[0];
    if (!row) return null;
    // A synced provider URL takes precedence and needs no bytes.
    if (row.url) return { kind: "url", url: row.url };
    if (!row.mime) return null;
    // Inline rows win regardless of mode — robust across flag flips.
    if (row.data)
      return { kind: "bytes", bytes: base64ToBytes(row.data), mime: row.mime };
    if (!this.enabled) return null;
    const [b64] = await this.db.query<[(string | null)[]]>(
      `RETURN encoding::base64::encode(type::file($bucket, $key).get());`,
      { bucket: AVATAR_BUCKET, key: userId },
    );
    const encoded = Array.isArray(b64) ? b64[0] : (b64 as unknown as string);
    if (!encoded) return null;
    return { kind: "bytes", bytes: base64ToBytes(encoded), mime: row.mime };
  }

  async remove(userId: string): Promise<void> {
    if (this.enabled) {
      try {
        await this.db.query(`type::file($bucket, $key).delete();`, {
          bucket: AVATAR_BUCKET,
          key: userId,
        });
      } catch {
        // Bucket object may not exist (e.g. inline-era row); metadata still goes.
      }
    }
    await this.db.query(`DELETE type::record('avatar', $uid);`, {
      uid: userId,
    });
  }

  /** Which of these users have an avatar set — batches `hasAvatar` for circles.
   *  Counts both uploaded/synced avatars and an OAuth provider `user.image`. */
  async hasAvatarFor(userIds: string[]): Promise<Set<string>> {
    if (!userIds.length) return new Set();
    const [rows] = await this.db.query<
      [{ id?: unknown; mime?: unknown; url?: unknown }[]]
    >(
      `SELECT meta::id(id) AS id, mime, url FROM avatar WHERE meta::id(id) IN $ids;`,
      { ids: userIds },
    );
    const out = new Set<string>();
    for (const r of rows ?? []) {
      if (r?.id && (r.mime || r.url)) out.add(String(r.id));
    }
    // OAuth users may have only a provider picture on the Better Auth `user`
    // row — count that too so their photo shows in member/DM lists.
    const [users] = await this.db.query<[{ id?: unknown; image?: unknown }[]]>(
      `SELECT meta::id(id) AS id, image FROM user WHERE meta::id(id) IN $ids;`,
      { ids: userIds },
    );
    for (const r of users ?? []) {
      if (r?.id && typeof r.image === "string" && r.image.length > 0) {
        out.add(String(r.id));
      }
    }
    return out;
  }
}
