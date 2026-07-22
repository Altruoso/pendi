import {
  OnboardingProfile,
  essentialsToBreaks,
  profileAge,
} from "@pendi/types";
import { BaseRepository } from "../base.repository";
import type { DbHandle } from "../db-handle";
import { base64ToBytes, bytesToBase64 } from "../internal/base64";

/** `dob` is the source of truth for age; keep the stored/returned `age` a fresh
 *  mirror of it so every consumer (engine, guards, services) reads a current
 *  value without recomputing. Legacy profiles (no dob) keep their stored age. */
function withDerivedAge(p: OnboardingProfile): OnboardingProfile {
  return p.dob ? { ...p, age: profileAge(p) } : p;
}

/**
 * The day's breaks used to be three fixed meal fields. Rows written before
 * that changed still carry them, so they are folded into a break list at the
 * same boundary the age is derived at — one place, so no consumer has to know
 * two shapes, and none of them can disagree about what a stored profile means.
 * Lazy by design: the migrated shape is written back the next time anything
 * saves the profile, so no batch job and no downtime.
 */
function withBreaks(p: OnboardingProfile): OnboardingProfile {
  if (p.essentials?.breaks) return p;
  return {
    ...p,
    essentials: { ...p.essentials, breaks: essentialsToBreaks(p.essentials) },
  };
}

const normalize = (p: OnboardingProfile): OnboardingProfile =>
  withBreaks(withDerivedAge(p));

/** Profiles are keyed by the user's id (`profile:⟨userId⟩` — one per account). */
/**
 * The one thing that hangs off a COMMITMENT from outside the profile row: the
 * time slices carved out of it (issue #180). Declared as a narrow slice of
 * {@link TimeSliceRepository}, like `TodoLinkedReminders` — see
 * {@link ProfileRepository.save} for why the cascade lives this deep.
 */
export interface ProfileCommitmentDependents {
  removeSlicesByContainer(userId: string, containerId: string): Promise<void>;
}

export class ProfileRepository extends BaseRepository {
  protected tableName = "profile";

  constructor(
    handle: DbHandle,
    private readonly dependents?: ProfileCommitmentDependents,
  ) {
    super(handle);
  }

  async get(userId: string): Promise<OnboardingProfile | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT * FROM type::record('profile', $uid);`,
      { uid: userId },
    );
    if (!rows?.[0]) return null;
    const parsed = OnboardingProfile.safeParse(rows[0]);
    return parsed.success ? normalize(parsed.data) : null;
  }

  async save(
    userId: string,
    profile: OnboardingProfile,
  ): Promise<OnboardingProfile> {
    // Persist a fresh age so the stored row and the caller's return value (used
    // to build the base schedule) both reflect the current dob-derived age —
    // and the migrated break list, so a legacy row converts on its next write.
    const data = normalize(profile);
    // A commitment that just left the profile takes its time slices with it.
    //
    // This is deep in the repository ON PURPOSE, and it is the same argument
    // the todo/reminder lifecycle makes one file over: `save` is the ONE
    // crossing point every door shares. The hosted controller, the on-device
    // `saveProfile`, and the chat tool `remove_commitment` (which reaches
    // `ctx.profiles.save`, i.e. exactly this method, on both runtimes) all
    // arrive here. Enforced any higher and "drop my Tuesday class" in chat
    // strands slices whose container no longer exists — reachable by nothing
    // and cleared only by account deletion, which is the orphan class #180 set
    // out to kill.
    //
    // Read-before-write, so it costs one extra SELECT on a save. Worth it: the
    // profile is written on onboarding and on Life edits, not in a loop.
    const dropped = await this.droppedCommitmentIds(userId, data);
    await this.db.query(`UPSERT type::record('profile', $uid) CONTENT $data;`, {
      uid: userId,
      data,
    });
    for (const id of dropped) {
      // Best-effort: the profile write is authoritative and has landed, and
      // failing here would tell the caller their edit did not save.
      await this.dependents
        ?.removeSlicesByContainer(userId, id)
        .catch(() => undefined);
    }
    return data;
  }

  /** Commitment ids present before this save and absent after it. Empty (and
   *  free of the read) when nothing is wired to care. */
  private async droppedCommitmentIds(
    userId: string,
    next: OnboardingProfile,
  ): Promise<string[]> {
    if (!this.dependents) return [];
    const existing = await this.get(userId).catch(() => null);
    if (!existing) return [];
    const kept = new Set(next.commitments.map((c) => c.id));
    return existing.commitments.map((c) => c.id).filter((id) => !kept.has(id));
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

/** A staged-but-not-finalized upload found by the orphan sweep. */
export interface PendingAvatar {
  userId: string;
  key: string;
}

/**
 * What's stored for a user's avatar, in precedence order:
 *  - `s3`    → a private S3 object key (hosted mode). The API mints a presigned
 *              GET URL for it after an access check.
 *  - `bytes` → inline base64 (on-device / embedded mode — no S3 available).
 *  - `url`   → a provider CDN URL synced from a linked OAuth account.
 */
export type AvatarResult =
  | { kind: "s3"; key: string }
  | ({ kind: "bytes" } & AvatarData)
  | { kind: "url"; url: string };

/**
 * The `avatar:⟨userId⟩` row. A pure DB layer — it never talks to S3 itself.
 * The API stages/promotes object keys (the controller does the S3 presign/HEAD/
 * delete); the embedded engine stores inline base64. Mutually-exclusive fields:
 * `key` (S3), `data`+`mime` (inline), `url` (provider). `pendingKey`/`pendingAt`
 * hold an in-flight upload until finalize promotes it.
 */
export class AvatarRepository extends BaseRepository {
  protected tableName = "avatar";

  /** Stage a presigned upload's key without disturbing the live avatar. */
  async stagePending(userId: string, key: string): Promise<void> {
    await this.db.query(`UPSERT type::record('avatar', $uid) MERGE $data;`, {
      uid: userId,
      data: { pendingKey: key, pendingAt: new Date().toISOString() },
    });
  }

  /**
   * Promote a finalized upload to the live avatar (clearing any provider URL,
   * inline bytes and the pending markers). Returns the PREVIOUS S3 key, if any
   * and different, so the caller can delete the now-orphaned object.
   */
  async promote(userId: string, key: string): Promise<string | null> {
    const prev = await this.getKey(userId);
    await this.db.query(`UPSERT type::record('avatar', $uid) CONTENT $data;`, {
      uid: userId,
      data: { key, updatedAt: new Date().toISOString() },
    });
    return prev && prev !== key ? prev : null;
  }

  /** The live S3 key for this user's avatar, or null. */
  async getKey(userId: string): Promise<string | null> {
    const [rows] = await this.db.query<[{ key?: string }[]]>(
      `SELECT key FROM type::record('avatar', $uid);`,
      { uid: userId },
    );
    return rows?.[0]?.key ?? null;
  }

  /** Inline avatar bytes (on-device / embedded mode only). */
  async putInline(
    userId: string,
    bytes: Uint8Array,
    mime: string,
  ): Promise<void> {
    await this.db.query(`UPSERT type::record('avatar', $uid) CONTENT $data;`, {
      uid: userId,
      data: {
        mime,
        data: bytesToBase64(bytes),
        updatedAt: new Date().toISOString(),
      },
    });
  }

  /**
   * Point the avatar at a remote provider URL (synced from a linked OAuth
   * account), replacing any previously-uploaded image. Returns the previous S3
   * key (if any) for cleanup.
   */
  async putUrl(userId: string, url: string): Promise<string | null> {
    const prev = await this.getKey(userId);
    await this.db.query(`UPSERT type::record('avatar', $uid) CONTENT $data;`, {
      uid: userId,
      data: { url, updatedAt: new Date().toISOString() },
    });
    return prev;
  }

  async get(userId: string): Promise<AvatarResult | null> {
    const [meta] = await this.db.query<
      [{ key?: string; mime?: string; data?: string; url?: string }[]]
    >(`SELECT key, mime, data, url FROM type::record('avatar', $uid);`, {
      uid: userId,
    });
    const row = meta?.[0];
    if (!row) return null;
    // Inline bytes (on-device) win first — robust regardless of mode.
    if (row.data && row.mime)
      return { kind: "bytes", bytes: base64ToBytes(row.data), mime: row.mime };
    if (row.key) return { kind: "s3", key: row.key };
    if (row.url) return { kind: "url", url: row.url };
    return null;
  }

  /** Remove the avatar. Returns the previous S3 key (if any) for cleanup. */
  async remove(userId: string): Promise<string | null> {
    const prev = await this.getKey(userId);
    await this.db.query(`DELETE type::record('avatar', $uid);`, {
      uid: userId,
    });
    return prev;
  }

  /** Staged uploads never finalized (orphan sweep). */
  async pendingUploadsOlderThan(iso: string): Promise<PendingAvatar[]> {
    const [rows] = await this.db.query<
      [{ id?: unknown; pendingKey?: unknown }[]]
    >(
      `SELECT meta::id(id) AS id, pendingKey FROM avatar
         WHERE pendingKey != NONE AND pendingAt < $iso;`,
      { iso },
    );
    const out: PendingAvatar[] = [];
    for (const r of rows ?? []) {
      if (r?.id && typeof r.pendingKey === "string") {
        out.push({ userId: String(r.id), key: r.pendingKey });
      }
    }
    return out;
  }

  /** Clear the pending-upload markers (after sweeping its object). */
  async clearPending(userId: string): Promise<void> {
    await this.db.query(
      `UPDATE type::record('avatar', $uid) UNSET pendingKey, pendingAt;`,
      { uid: userId },
    );
  }

  /** Which of these users have an avatar set — batches `hasAvatar` for circles.
   *  Counts uploaded (S3/inline), synced (provider URL) and an OAuth `user.image`. */
  async hasAvatarFor(userIds: string[]): Promise<Set<string>> {
    if (!userIds.length) return new Set();
    const [rows] = await this.db.query<
      [{ id?: unknown; key?: unknown; data?: unknown; url?: unknown }[]]
    >(
      `SELECT meta::id(id) AS id, key, data, url FROM avatar WHERE meta::id(id) IN $ids;`,
      { ids: userIds },
    );
    const out = new Set<string>();
    for (const r of rows ?? []) {
      if (r?.id && (r.key || r.data || r.url)) out.add(String(r.id));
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
