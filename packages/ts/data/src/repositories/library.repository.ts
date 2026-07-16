import { BaseRepository } from "../base.repository";

/**
 * A stored media-library entry: a custom emoji, sticker, or saved gif. `user` is
 * the owner (BaseRepository convention); `scope:"global"` items are instance-wide
 * and visible to everyone. An emoji and a sticker share this one shape — `kind`
 * is only the picker's default size hint. Uploaded emoji/sticker/gif carry an S3
 * `key` (`library/{user}/{id}.webp`, already transcoded); a `kind:"media"` item
 * keeps the original bytes at `library/{user}/media/{id}.{ext}` (not transcoded);
 * a saved Klipy gif carries the provider `url` (+ preview/mp4) instead. Pure DB
 * layer; the service owns S3,
 * presigning, and the admin check for `global` writes.
 */
export interface LibraryItemRow {
  id: string;
  user: string;
  scope: "user" | "global";
  kind: "emoji" | "sticker" | "gif" | "media" | "tree";
  /** Present for emoji/sticker; absent for gif/media/tree. Lowercased. */
  shortcode?: string;
  keywords: string[];
  source: "upload" | "klipy";
  /** Private S3 object key for `source:"upload"`. For `kind:"tree"` this is the
   *  baked-geometry blob; the PNG thumbnail key is `previewKey`. */
  key?: string;
  /** `kind:"tree"` only — the thumbnail object key (presigned at read). */
  previewKey?: string;
  /** `kind:"tree"` only — the FloraSynth recipe (re-bakeable, deterministic). */
  treeSpec?: Record<string, unknown>;
  /** `kind:"tree"` only — mutable per-tree state (growth + settings + daily tally),
   *  shared by every dashboard placement. Loose JSON; @pendi/widgets owns the shape. */
  state?: Record<string, unknown>;
  /** On-device only — base64 of the baked-geometry blob, stored inline (no S3).
   *  Served back as a `data:` url; the hosted path uses `key` + a presigned GET. */
  blobData?: string;
  /** On-device only — base64 of the PNG thumbnail, stored inline (no S3). */
  previewData?: string;
  /** CDN url for `source:"klipy"` (uploads mint a presigned GET at read time). */
  url?: string;
  previewUrl?: string;
  mp4Url?: string;
  blurPreview?: string;
  mimeType: string;
  width?: number;
  height?: number;
  size?: number;
  /** Clip length for `kind:"media"` videos. */
  durationMs?: number;
  sourceId?: string;
  createdAt: string;
}

export class LibraryRepository extends BaseRepository {
  protected tableName = "library_item";

  private toRow(row: unknown): LibraryItemRow | null {
    const p = this.plain(row);
    return p ? (p as unknown as LibraryItemRow) : null;
  }

  /** Create with an explicit id so the S3 key (`library/{user}/{id}.webp`) and
   *  the record stay in lockstep (mirrors StoryRepository.createDraft). */
  async createItem(
    id: string,
    row: Omit<LibraryItemRow, "id">,
  ): Promise<LibraryItemRow> {
    const [rows] = await this.db.query<[unknown[]]>(
      `CREATE type::record('library_item', $id) CONTENT $data RETURN *, meta::id(id) AS id;`,
      { id, data: row },
    );
    const created = this.toRow(rows?.[0]);
    if (!created) throw new Error("Failed to create library item");
    return created;
  }

  async byId(id: string): Promise<LibraryItemRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM type::record('library_item', $id);`,
      { id },
    );
    return this.toRow(rows?.[0]);
  }

  /** Everything the user may see: their own items + all `global` items. */
  async listForUser(userId: string): Promise<LibraryItemRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM library_item
         WHERE user = $uid OR scope = 'global'
         ORDER BY createdAt DESC;`,
      { uid: userId },
    );
    return (rows ?? []).flatMap((r) => {
      const row = this.toRow(r);
      return row ? [row] : [];
    });
  }

  /** Visible items of the given kinds (e.g. the emoji+sticker catalog, or gifs). */
  async listByKinds(
    userId: string,
    kinds: LibraryItemRow["kind"][],
  ): Promise<LibraryItemRow[]> {
    if (!kinds.length) return [];
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM library_item
         WHERE (user = $uid OR scope = 'global') AND kind IN $kinds
         ORDER BY createdAt DESC;`,
      { uid: userId, kinds },
    );
    return (rows ?? []).flatMap((r) => {
      const row = this.toRow(r);
      return row ? [row] : [];
    });
  }

  /** Resolve a single visible item by shortcode (uniqueness check / lookup). */
  async findByShortcode(
    userId: string,
    shortcode: string,
  ): Promise<LibraryItemRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM library_item
         WHERE (user = $uid OR scope = 'global') AND shortcode = $sc
         LIMIT 1;`,
      { uid: userId, sc: shortcode },
    );
    return this.toRow(rows?.[0]);
  }

  /** Merge a patch into a user's own item (e.g. a tree's `state` blob). The owner
   *  guard stops cross-user writes; MERGE only touches the keys `data` carries (a
   *  whole-object `state` replaces it). Returns the updated row, or null if it's not
   *  found / not theirs. Mirrors CycleLogRepository.upsert's MERGE form. */
  async patch(
    id: string,
    userId: string,
    data: Partial<Omit<LibraryItemRow, "id">>,
  ): Promise<LibraryItemRow | null> {
    await this.db.query(
      `UPDATE library_item MERGE $__data WHERE meta::id(id) = $tid AND user = $uid;`,
      { __data: data, tid: id, uid: userId },
    );
    return this.byId(id);
  }

  async removeById(id: string): Promise<void> {
    await this.db.query(`DELETE type::record('library_item', $id);`, { id });
  }

  /** All of a user's upload keys (account deletion / S3 cleanup). */
  async listUploadKeysForUser(userId: string): Promise<string[]> {
    const [rows] = await this.db.query<[{ key?: unknown }[]]>(
      `SELECT key FROM library_item WHERE user = $uid AND source = 'upload';`,
      { uid: userId },
    );
    const out: string[] = [];
    for (const r of rows ?? []) {
      if (typeof r?.key === "string") out.push(r.key);
    }
    return out;
  }

  /** Items the user ADDED within a UTC-ISO window — per-day tracker derivation
   *  ("uploads/day"), optionally filtered to one `kind`. */
  async createdBetween(
    userId: string,
    fromTs: string,
    toTs: string,
    kind?: string,
  ): Promise<Array<{ createdAt: string; kind: string }>> {
    const kindClause = kind ? "AND kind = $kind" : "";
    const [rows] = await this.db.query<
      [Array<{ createdAt?: string; kind?: string }>]
    >(
      `SELECT createdAt, kind FROM library_item
        WHERE user = $uid ${kindClause}
          AND createdAt >= $from AND createdAt <= $to;`,
      { uid: userId, kind, from: fromTs, to: toTs },
    );
    return (rows ?? [])
      .filter((r) => typeof r.createdAt === "string")
      .map((r) => ({
        createdAt: String(r.createdAt),
        kind: String(r.kind ?? ""),
      }));
  }
}
