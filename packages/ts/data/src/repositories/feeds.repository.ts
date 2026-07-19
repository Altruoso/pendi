import {
  Feed,
  FeedItem,
  ReaderFolder,
  type FeedSubscription,
} from "@pendi/types";
import { BaseRepository } from "../base.repository";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

/** Global feeds, deduped by URL. Items ingest against these. */
export class FeedRepository extends BaseRepository {
  protected tableName = "feed";

  private parse(rows: unknown[] | undefined): Feed[] {
    return (rows ?? [])
      .map((r) => Feed.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  async upsertByUrl(feed: Omit<Feed, "id">): Promise<Feed> {
    const [existing] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM feed WHERE url = $url LIMIT 1;`,
      { url: feed.url },
    );
    const found = this.parse(existing)[0];
    if (found) return found;
    const id = crypto.randomUUID();
    await this.db.query(`CREATE type::record('feed', $fid) CONTENT $data;`, {
      fid: id,
      data: feed,
    });
    return { ...feed, id };
  }

  async patch(feedId: string, data: Partial<Omit<Feed, "id">>): Promise<void> {
    await this.db.query(`UPDATE type::record('feed', $fid) MERGE $data;`, {
      fid: feedId,
      data,
    });
  }

  async byIds(ids: string[]): Promise<Feed[]> {
    if (!ids.length) return [];
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM feed WHERE meta::id(id) INSIDE $ids;`,
      { ids },
    );
    return this.parse(rows);
  }

  /** Every feed at least one user subscribes to (the poller's work list). */
  async listSubscribed(): Promise<Feed[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM feed
        WHERE meta::id(id) INSIDE (SELECT VALUE feedId FROM feed_sub);`,
    );
    return this.parse(rows);
  }
}

/** Ingested reader items — global per feed, composite id [feedId, guid]. */
export class FeedItemRepository extends BaseRepository {
  protected tableName = "feed_item";

  /** Insert only the items we haven't seen; returns how many were new. */
  async insertMany(
    feedId: string,
    items: Omit<FeedItem, "feedId" | "feedTitle" | "read">[],
  ): Promise<number> {
    if (!items.length) return 0;
    const [existing] = await this.db.query<[{ guid: string }[]]>(
      `SELECT guid FROM feed_item WHERE feedId = $fid AND guid INSIDE $guids;`,
      { fid: feedId, guids: items.map((i) => i.guid) },
    );
    const have = new Set((existing ?? []).map((r) => r.guid));
    const fresh = items.filter((i) => !have.has(i.guid));
    for (const item of fresh) {
      await this.db.query(
        `UPSERT type::record('feed_item', [$fid, $guid]) CONTENT $data;`,
        { fid: feedId, guid: item.guid, data: { ...item, feedId } },
      );
    }
    return fresh.length;
  }

  /**
   * Newest items across feeds (raw rows; the service adds feedTitle/read).
   * `before` is a keyset cursor on (publishedAt, guid) — pass the oldest item
   * already seen to fetch the next page. `guid` breaks ties so feeds with many
   * items sharing one timestamp still page strictly forward (no repeats, no
   * skips, no stall on dense equal-timestamp feeds). The order is total and
   * matches ORDER BY, so the comparison is exclusive (`<`).
   */
  async latestFor(
    feedIds: string[],
    limit: number,
    before?: { publishedAt: string; guid: string },
  ): Promise<Record<string, unknown>[]> {
    if (!feedIds.length) return [];
    const cursor = before
      ? " AND (publishedAt < $beforeAt OR (publishedAt = $beforeAt AND guid < $beforeId))"
      : "";
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT feedId, guid, title, link, summary, content, imageUrl, videoUrl,
              videoType, publishedAt
         FROM feed_item WHERE feedId INSIDE $ids${cursor}
         ORDER BY publishedAt DESC, guid DESC LIMIT $limit;`,
      {
        ids: feedIds,
        limit,
        beforeAt: before?.publishedAt,
        beforeId: before?.guid,
      },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p] : [];
    });
  }
}

/** Per-user feed subscriptions — composite id [user, feedId]; carries the
 *  reader organization (folder + order within its group). */
export class FeedSubscriptionRepository extends BaseRepository {
  protected tableName = "feed_sub";

  async upsert(
    userId: string,
    feedId: string,
    extra: { folderId?: string; order?: number } = {},
  ): Promise<void> {
    await this.db.query(
      `UPSERT type::record('feed_sub', [$uid, $fid]) CONTENT {
         user: $uid, feedId: $fid, addedAt: $at,
         folderId: $folderId, order: $order };`,
      {
        uid: userId,
        fid: feedId,
        at: new Date().toISOString(),
        folderId: extra.folderId ?? null,
        order: extra.order ?? null,
      },
    );
  }

  async patch(
    userId: string,
    feedId: string,
    data: { folderId?: string | null; order?: number },
  ): Promise<void> {
    await this.db.query(
      `UPDATE type::record('feed_sub', [$uid, $fid]) MERGE $data;`,
      {
        uid: userId,
        fid: feedId,
        data,
      },
    );
  }

  async remove(userId: string, feedId: string): Promise<void> {
    await this.db.query(`DELETE type::record('feed_sub', [$uid, $fid]);`, {
      uid: userId,
      fid: feedId,
    });
  }

  async listFor(
    userId: string,
  ): Promise<
    { feedId: string; addedAt: string; folderId?: string; order?: number }[]
  > {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT feedId, addedAt, folderId, order FROM feed_sub WHERE ${USER_WHERE};`,
      { uid: userId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p
        ? [
            p as {
              feedId: string;
              addedAt: string;
              folderId?: string;
              order?: number;
            },
          ]
        : [];
    });
  }

  /** Feeds whose folder was deleted drop back to the top level. */
  async clearFolder(userId: string, folderId: string): Promise<void> {
    await this.db.query(
      `UPDATE feed_sub MERGE { folderId: null } WHERE ${USER_WHERE} AND folderId = $folderId;`,
      { uid: userId, folderId },
    );
  }

  async purgeFor(userId: string): Promise<void> {
    await this.db.query(`DELETE feed_sub WHERE ${USER_WHERE};`, {
      uid: userId,
    });
  }
}

/** Reader folders — composite id [user, folderId]. */
export class ReaderFolderRepository extends BaseRepository {
  protected tableName = "reader_folder";

  async upsert(userId: string, folder: ReaderFolder): Promise<void> {
    await this.db.query(
      `UPSERT type::record('reader_folder', [$uid, $folderId]) CONTENT {
         user: $uid, name: $name, order: $order };`,
      {
        uid: userId,
        folderId: folder.id,
        name: folder.name,
        order: folder.order,
      },
    );
  }

  async patch(
    userId: string,
    folderId: string,
    data: { name?: string; order?: number },
  ): Promise<void> {
    await this.db.query(
      `UPDATE type::record('reader_folder', [$uid, $folderId]) MERGE $data;`,
      { uid: userId, folderId, data },
    );
  }

  async remove(userId: string, folderId: string): Promise<void> {
    await this.db.query(
      `DELETE type::record('reader_folder', [$uid, $folderId]);`,
      {
        uid: userId,
        folderId,
      },
    );
  }

  async listFor(userId: string): Promise<ReaderFolder[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT meta::id(id) AS id, name, order FROM reader_folder
        WHERE ${USER_WHERE} ORDER BY order ASC;`,
      { uid: userId },
    );
    return (rows ?? [])
      .map((r) => {
        const p = this.plain(r);
        if (!p) return null;
        // Composite ids surface as "user:folderId" — keep only the folder part.
        const raw = String(p.id ?? "");
        const id = raw.includes(":") ? raw.slice(raw.indexOf(":") + 1) : raw;
        return ReaderFolder.safeParse({ ...p, id });
      })
      .flatMap((p) => (p && p.success ? [p.data] : []));
  }

  async purgeFor(userId: string): Promise<void> {
    await this.db.query(`DELETE reader_folder WHERE ${USER_WHERE};`, {
      uid: userId,
    });
  }
}

/** Per-user read marks — composite id [user, guid] (guids are unique enough
 *  per the ingest dedupe, and marks age out with the items themselves). */
export class ItemReadRepository extends BaseRepository {
  protected tableName = "item_read";

  async markMany(userId: string, guids: string[]): Promise<void> {
    const at = new Date().toISOString();
    for (const guid of guids) {
      await this.db.query(
        `UPSERT type::record('item_read', [$uid, $guid]) CONTENT {
           user: $uid, guid: $guid, readAt: $at };`,
        { uid: userId, guid, at },
      );
    }
  }

  async guidsFor(userId: string): Promise<Set<string>> {
    const [rows] = await this.db.query<[{ guid: string }[]]>(
      `SELECT guid FROM item_read WHERE ${USER_WHERE};`,
      { uid: userId },
    );
    return new Set((rows ?? []).map((r) => r.guid));
  }

  async purgeFor(userId: string): Promise<void> {
    await this.db.query(`DELETE item_read WHERE ${USER_WHERE};`, {
      uid: userId,
    });
  }

  /** Items the user MARKED READ within a UTC-ISO window — per-day tracker
   *  derivation ("articles read/day"). `readAt` is stamped at mark time. */
  async readBetween(
    userId: string,
    fromTs: string,
    toTs: string,
  ): Promise<Array<{ readAt: string }>> {
    const [rows] = await this.db.query<[Array<{ readAt?: string }>]>(
      `SELECT readAt FROM item_read
        WHERE ${USER_WHERE} AND readAt >= $from AND readAt <= $to;`,
      { uid: userId, from: fromTs, to: toTs },
    );
    return (rows ?? [])
      .filter((r) => typeof r.readAt === "string")
      .map((r) => ({ readAt: String(r.readAt) }));
  }
}

export type { FeedSubscription };
