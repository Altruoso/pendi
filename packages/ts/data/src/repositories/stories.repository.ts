import { BaseRepository } from "../base.repository";

/** The per-story audience ACL (stored verbatim; resolved at read time). */
export interface StoryAudienceRow {
  allFriends: boolean;
  circleIds: string[];
  userIds: string[];
}

/** A stored story row. `user` is the creator's id (BaseRepository convention). */
export interface StoryRow {
  id: string;
  user: string;
  /** Private S3 object key: `stories/{user}/{id}`. */
  mediaKey: string;
  mimeType: string;
  kind: "image" | "video";
  width?: number;
  height?: number;
  durationSeconds?: number;
  caption?: string;
  status: "pending" | "uploading" | "completed" | "failed";
  audience: StoryAudienceRow;
  createdAt: string;
  publishedAt?: string;
  expiresAt?: string;
}

/** What the expiry/orphan sweep needs to reclaim a story's media + view rows. */
export interface ReapedStory {
  id: string;
  mediaKey: string;
}

/**
 * Stories: 24h-ephemeral photo/video posts with a per-story audience ACL. The
 * row id is chosen by the caller so the S3 key (`stories/{user}/{id}`) and the
 * record stay in lockstep. Pure DB layer — the service owns audience resolution
 * and S3; this just persists and queries.
 */
export class StoryRepository extends BaseRepository {
  protected tableName = "story";

  private toRow(row: unknown): StoryRow | null {
    const p = this.plain(row);
    return p ? (p as unknown as StoryRow) : null;
  }

  /** Create a draft with an explicit id (matches the S3 key). */
  async createDraft(id: string, row: Omit<StoryRow, "id">): Promise<StoryRow> {
    const [rows] = await this.db.query<[unknown[]]>(
      `CREATE type::record('story', $id) CONTENT $data RETURN *, meta::id(id) AS id;`,
      { id, data: row },
    );
    const created = this.toRow(rows?.[0]);
    if (!created) throw new Error("Failed to create story draft");
    return created;
  }

  async byId(id: string): Promise<StoryRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM type::record('story', $id);`,
      { id },
    );
    return this.toRow(rows?.[0]);
  }

  /** Publish/patch a story (status, timing, dimensions, caption, audience). */
  async finalize(
    id: string,
    patch: Partial<StoryRow>,
  ): Promise<StoryRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `UPDATE type::record('story', $id) MERGE $patch RETURN *, meta::id(id) AS id;`,
      { id, patch },
    );
    return this.toRow(rows?.[0]);
  }

  /** The signed-in user's own active (completed, unexpired) stories. */
  async listMineActive(userId: string, nowIso: string): Promise<StoryRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM story
         WHERE user = $uid AND status = 'completed' AND expiresAt > $now
         ORDER BY publishedAt ASC;`,
      { uid: userId, now: nowIso },
    );
    return (rows ?? []).flatMap((r) => {
      const row = this.toRow(r);
      return row ? [row] : [];
    });
  }

  /** Active stories authored by any of `authorIds` (the feed candidate set). */
  async listActiveByAuthors(
    authorIds: string[],
    nowIso: string,
  ): Promise<StoryRow[]> {
    if (!authorIds.length) return [];
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM story
         WHERE user IN $authors AND status = 'completed' AND expiresAt > $now
         ORDER BY publishedAt ASC;`,
      { authors: authorIds, now: nowIso },
    );
    return (rows ?? []).flatMap((r) => {
      const row = this.toRow(r);
      return row ? [row] : [];
    });
  }

  /**
   * Delete expired stories (completed past their window) AND stale never-
   * finalized drafts (presigned but abandoned). Returns the deleted rows'
   * ids + media keys so the caller can reclaim S3 objects and view rows.
   */
  async reapExpired(
    nowIso: string,
    staleDraftCutoffIso: string,
  ): Promise<ReapedStory[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT meta::id(id) AS id, mediaKey FROM story
         WHERE (status = 'completed' AND expiresAt < $now)
            OR (status IN ['pending', 'uploading'] AND createdAt < $stale);`,
      { now: nowIso, stale: staleDraftCutoffIso },
    );
    const out: ReapedStory[] = [];
    for (const r of rows ?? []) {
      const p = this.plain(r);
      if (p && typeof p.id === "string" && typeof p.mediaKey === "string") {
        out.push({ id: p.id, mediaKey: p.mediaKey });
      }
    }
    if (out.length) {
      await this.db.query(
        `DELETE story
           WHERE (status = 'completed' AND expiresAt < $now)
              OR (status IN ['pending', 'uploading'] AND createdAt < $stale);`,
        { now: nowIso, stale: staleDraftCutoffIso },
      );
    }
    return out;
  }

  /** Guarded delete of the user's own story; returns the row (for cleanup). */
  async deleteOwn(userId: string, storyId: string): Promise<StoryRow | null> {
    const row = await this.byId(storyId);
    if (!row || row.user !== userId) return null;
    await this.db.query(`DELETE type::record('story', $id);`, { id: storyId });
    return row;
  }

  /** All of a user's stories + their media keys (account deletion). */
  async listKeysForUser(userId: string): Promise<ReapedStory[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT meta::id(id) AS id, mediaKey FROM story WHERE user = $uid;`,
      { uid: userId },
    );
    const out: ReapedStory[] = [];
    for (const r of rows ?? []) {
      const p = this.plain(r);
      if (p && typeof p.id === "string" && typeof p.mediaKey === "string") {
        out.push({ id: p.id, mediaKey: p.mediaKey });
      }
    }
    return out;
  }

  /** Stories the user PUBLISHED within a UTC-ISO window — per-day tracker
   *  derivation ("uploads/day"). `publishedAt` is set at finalize (status done). */
  async postedBetween(
    userId: string,
    fromTs: string,
    toTs: string,
  ): Promise<Array<{ publishedAt: string }>> {
    const [rows] = await this.db.query<[Array<{ publishedAt?: string }>]>(
      `SELECT publishedAt FROM story
        WHERE user = $uid AND status = 'completed'
          AND publishedAt >= $from AND publishedAt <= $to;`,
      { uid: userId, from: fromTs, to: toTs },
    );
    return (rows ?? [])
      .filter((r) => typeof r.publishedAt === "string")
      .map((r) => ({ publishedAt: String(r.publishedAt) }));
  }
}

/** A view receipt — composite NATURAL id `[storyId, viewerId]` (idempotent). */
export class StoryViewRepository extends BaseRepository {
  protected tableName = "story_view";

  async markSeen(
    storyId: string,
    viewerId: string,
    atIso: string,
  ): Promise<void> {
    await this.db.query(
      `UPSERT type::record('story_view', [$s, $v]) CONTENT $data;`,
      {
        s: storyId,
        v: viewerId,
        data: { story: storyId, viewer: viewerId, seenAt: atIso },
      },
    );
  }

  /** Which of `storyIds` the viewer has already seen. */
  async seenStoryIds(
    viewerId: string,
    storyIds: string[],
  ): Promise<Set<string>> {
    if (!storyIds.length) return new Set();
    const [rows] = await this.db.query<[{ story?: unknown }[]]>(
      `SELECT story FROM story_view WHERE viewer = $v AND story IN $ids;`,
      { v: viewerId, ids: storyIds },
    );
    const out = new Set<string>();
    for (const r of rows ?? []) {
      if (typeof r?.story === "string") out.add(r.story);
    }
    return out;
  }

  /** Distinct viewer counts per story (excludes nothing — owners never self-view). */
  async viewerCountByStory(storyIds: string[]): Promise<Map<string, number>> {
    if (!storyIds.length) return new Map();
    const [rows] = await this.db.query<[{ story?: unknown; c?: unknown }[]]>(
      `SELECT story, count() AS c FROM story_view WHERE story IN $ids GROUP BY story;`,
      { ids: storyIds },
    );
    const out = new Map<string, number>();
    for (const r of rows ?? []) {
      if (typeof r?.story === "string") out.set(r.story, Number(r.c) || 0);
    }
    return out;
  }

  async removeForStories(storyIds: string[]): Promise<void> {
    if (!storyIds.length) return;
    await this.db.query(`DELETE story_view WHERE story IN $ids;`, {
      ids: storyIds,
    });
  }

  async purgeForViewer(userId: string): Promise<void> {
    await this.db.query(`DELETE story_view WHERE viewer = $uid;`, {
      uid: userId,
    });
  }
}
