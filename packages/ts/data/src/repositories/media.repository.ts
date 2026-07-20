import { MediaRelease, TrackedMedia, localDayISO } from "@pendi/types";
import { RecordId } from "surrealdb";
import { BaseRepository } from "../base.repository";
import type { DbHandle } from "../db-handle";
import { ActivityCounterRepository } from "./activity-counter.repository";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;
const FIELDS = `meta::id(id) AS id, kind, provider, externalId, title, imageUrl, coverItemId, url, meta, watchedEpisodes, completedAt, addedAt`;

/** Media the user tracks for releases. Normal surreal record ids. */
export class TrackedMediaRepository extends BaseRepository {
  protected tableName = "tracked_media";

  private parse(rows: unknown[] | undefined): TrackedMedia[] {
    return (rows ?? [])
      .map((r) => TrackedMedia.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  async track(
    userId: string,
    item: Omit<
      TrackedMedia,
      "id" | "addedAt" | "watchedEpisodes" | "completedAt"
    >,
  ): Promise<TrackedMedia> {
    const [existing] = await this.db.query<[unknown[]]>(
      `SELECT ${FIELDS} FROM tracked_media
        WHERE ${USER_WHERE} AND provider = $provider AND externalId = $eid LIMIT 1;`,
      { uid: userId, provider: item.provider, eid: item.externalId },
    );
    const found = this.parse(existing)[0];
    if (found) {
      // A re-track can carry counts the first write lacked (a chat-tracked row
      // predating the meta round-trip, a provider that since learned more):
      // backfill the missing fields instead of silently discarding them. The
      // row's existing values always win — this only fills holes.
      const adds = Object.fromEntries(
        Object.entries(item.meta ?? {}).filter(
          ([k, v]) =>
            v != null &&
            (found.meta as Record<string, unknown> | undefined)?.[k] == null,
        ),
      );
      if (!Object.keys(adds).length) return found;
      const meta = { ...found.meta, ...adds } as TrackedMedia["meta"];
      await this.setMeta(userId, found.id, meta).catch(() => undefined);
      return { ...found, meta };
    }
    // The one write choke for every path that tracks media (manual form, chat
    // tool, picker-tile commit, client lookup): art and provider links persist
    // https-only, so a javascript:/data: URI can never reach an href sink.
    const httpsOnly = (u?: string) =>
      u?.startsWith("https://") ? u : undefined;
    const created = await this.create({
      ...item,
      imageUrl: httpsOnly(item.imageUrl),
      url: httpsOnly(item.url),
      user: userId,
      watchedEpisodes: [],
      addedAt: new Date().toISOString(),
    });
    const parsed = TrackedMedia.safeParse(created);
    if (parsed.success) return parsed.data;
    throw new Error("Failed to track media");
  }

  /** Patch watch progress; null completedAt clears it. Returns the fresh row. */
  async updateProgress(
    userId: string,
    id: string,
    patch: { watchedEpisodes?: number[]; completedAt?: string | null },
    opts?: { captureDay?: string },
  ): Promise<TrackedMedia | null> {
    // Ambient capture: marking episodes IS a tracker signal ("episodes watched/day").
    // Compute the delta vs the prior set and bump the shared per-day counter — the
    // one write point both the server controller and native local-media share, so
    // "episodes watched" is filled automatically with no opt-in.
    const tracksEpisodes = Array.isArray(patch.watchedEpisodes);
    let priorCount = 0;
    if (tracksEpisodes) {
      const [pr] = await this.db.query<[Array<{ watchedEpisodes?: number[] }>]>(
        `SELECT watchedEpisodes FROM tracked_media
          WHERE meta::id(id) = $tid AND ${USER_WHERE} LIMIT 1;`,
        { tid: id, uid: userId },
      );
      priorCount = Array.isArray(pr?.[0]?.watchedEpisodes)
        ? pr[0].watchedEpisodes.length
        : 0;
    }
    await this.db.query(
      `UPDATE tracked_media MERGE $patch
        WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId, patch },
    );
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT ${FIELDS} FROM tracked_media
        WHERE meta::id(id) = $tid AND ${USER_WHERE} LIMIT 1;`,
      { tid: id, uid: userId },
    );
    if (tracksEpisodes) {
      const delta = (patch.watchedEpisodes as number[]).length - priorCount;
      if (delta > 0) {
        // ONE shared capture write (add-only, clamped) — never a hand-rolled UPSERT,
        // so this door can't drift from the rhythm/mark doors. `captureDay` is the
        // client's LOCAL day; the fallback is defensive (both callers supply it).
        const day = opts?.captureDay ?? localDayISO();
        await new ActivityCounterRepository(this.handle).record(
          userId,
          "media",
          id,
          day,
          delta,
        );
      }
    }
    return this.parse(rows)[0] ?? null;
  }

  /** Merge refreshed provider metadata onto a tracked row (HLTB backfill
   *  for games tracked while the endpoint was broken, etc.). */
  async setMeta(
    userId: string,
    id: string,
    meta: TrackedMedia["meta"],
  ): Promise<void> {
    await this.db.query(
      `UPDATE tracked_media MERGE { meta: $meta }
        WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId, meta },
    );
  }

  /** Adopt provider art onto a row that has none (the cover heal + the manual
   *  "Fetch cover" door). Same https-only choke as `track` — a javascript:/
   *  data: URI can never reach a sink through here. */
  async setImage(userId: string, id: string, imageUrl: string): Promise<void> {
    if (!imageUrl.startsWith("https://")) return;
    await this.db.query(
      `UPDATE tracked_media MERGE { imageUrl: $url }
        WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId, url: imageUrl },
    );
  }

  /** Link a row's custom cover to a library item the user owns (or clear the
   *  link — MERGE can't unset, so the clear is an explicit SET NONE). Only
   *  the LINK lives here; the library item is the user's asset and is never
   *  touched. Ownership/image checks belong to the caller. */
  async setCoverItemId(
    userId: string,
    id: string,
    itemId: string | null,
  ): Promise<void> {
    if (itemId == null) {
      await this.db.query(
        `UPDATE tracked_media SET coverItemId = NONE
          WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
        { tid: id, uid: userId },
      );
      return;
    }
    await this.db.query(
      `UPDATE tracked_media MERGE { coverItemId: $itemId }
        WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId, itemId },
    );
  }

  /** One row by id (owner-scoped). */
  async byId(userId: string, id: string): Promise<TrackedMedia | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT ${FIELDS} FROM tracked_media
        WHERE meta::id(id) = $tid AND ${USER_WHERE} LIMIT 1;`,
      { tid: id, uid: userId },
    );
    return this.parse(rows)[0] ?? null;
  }

  async untrack(userId: string, id: string): Promise<void> {
    await this.db.query(
      `DELETE tracked_media WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
  }

  async listByUser(userId: string): Promise<TrackedMedia[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT ${FIELDS} FROM tracked_media WHERE ${USER_WHERE};`,
      { uid: userId },
    );
    return this.parse(rows);
  }

  /** Every distinct tracked item across all users (release-sync work list). */
  async listAll(): Promise<TrackedMedia[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT ${FIELDS} FROM tracked_media;`,
    );
    const seen = new Map<string, TrackedMedia>();
    for (const t of this.parse(rows)) {
      seen.set(`${t.provider}:${t.externalId}`, t);
    }
    return [...seen.values()];
  }

  /**
   * Reverse lookup for the release-notification sweep: which users track each
   * of these titles, with just enough state to decide whether to tell them.
   * Batched — one query covers a whole sweep window.
   *
   * The WHERE matches the RAW columns (`provider IN … AND externalId IN …`) so
   * the `tracked_media_unique` index can serve it; an earlier
   * `string::concat(provider, ':', externalId) INSIDE $keys` was index-blind and
   * forced a full table scan. That predicate is a cross-product superset, so the
   * exact pairs are re-checked here. Completed rows are excluded in SQL to keep
   * the payload small.
   */
  async usersTracking(
    keys: Array<{ provider: string; externalId: string }>,
  ): Promise<Map<string, TrackerOfMedia[]>> {
    if (!keys.length) return new Map();
    const wanted = new Set(keys.map((k) => `${k.provider}:${k.externalId}`));
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT user, provider, externalId, watchedEpisodes, completedAt, addedAt
         FROM tracked_media
        WHERE provider IN $providers AND externalId IN $eids
          AND completedAt = NONE;`,
      {
        providers: [...new Set(keys.map((k) => k.provider))],
        eids: [...new Set(keys.map((k) => k.externalId))],
      },
    );
    const out = new Map<string, TrackerOfMedia[]>();
    for (const raw of rows ?? []) {
      const p = this.plain(raw);
      if (!p || typeof p.user !== "string") continue;
      const key = `${String(p.provider)}:${String(p.externalId)}`;
      if (!wanted.has(key)) continue; // cross-product leftover
      const entry: TrackerOfMedia = {
        userId: p.user,
        watchedEpisodes: Array.isArray(p.watchedEpisodes)
          ? p.watchedEpisodes.filter((n): n is number => typeof n === "number")
          : [],
        ...(typeof p.completedAt === "string"
          ? { completedAt: p.completedAt }
          : {}),
        ...(typeof p.addedAt === "string" ? { addedAt: p.addedAt } : {}),
      };
      const list = out.get(key);
      if (list) list.push(entry);
      else out.set(key, [entry]);
    }
    return out;
  }
}

/** One user's stake in a tracked title, as the release sweep needs it. */
export interface TrackerOfMedia {
  userId: string;
  watchedEpisodes: number[];
  completedAt?: string;
  /** When they started tracking — a release that aired BEFORE this is old news
   *  they opted into knowingly, never a notification. */
  addedAt?: string;
}

/** One queued "tell this user about this release" delivery. */
export interface ReleaseNoticeRow {
  id: string;
  user: string;
  provider: string;
  externalId: string;
  /** Stable per-release discriminator (`ep:5`, `s1e5`, `release`) — NOT the
   *  human label, which providers refine in place. */
  releaseKey: string;
  title: string;
  label: string;
  releaseAt: string;
  status: "pending" | "sent";
  createdAt: string;
  sentAt?: string;
}

export type ReleaseNoticeInput = Omit<
  ReleaseNoticeRow,
  "id" | "status" | "createdAt" | "sentAt"
>;

/**
 * The durable delivery queue for new-release notifications. This is the source
 * of truth for both "have we told this user" and "do we still owe them a
 * telling" — deliberately NOT the cache: CacheService returns null on any
 * Valkey error, silently drops failed writes, and degrades to a per-process Map
 * when VALKEY_URL is unset, so cache-held markers would mean duplicate pushes
 * on every replica and a full re-broadcast after any blip. Valkey stays the
 * cross-replica TICK LOCK only (the billing reminders pattern).
 *
 * Rows are enqueued when a release goes live and flipped to `sent` only after a
 * push is actually delivered, so a quiet-hours hold or a delivery failure can
 * never drop a release the way a discovery-window re-scan could.
 */
export class ReleaseNoticeRepository extends BaseRepository {
  protected tableName = "release_notice";

  private toRow(row: unknown): ReleaseNoticeRow | null {
    const p = this.plain(row);
    if (!p || typeof p.user !== "string") return null;
    return p as unknown as ReleaseNoticeRow;
  }

  /** Natural composite id: one notice per user per release, forever. */
  private ridFor(n: ReleaseNoticeInput): RecordId {
    return new RecordId(this.tableName, [
      n.user,
      n.provider,
      n.externalId,
      n.releaseKey,
    ]);
  }

  /**
   * Enqueue pending notices, skipping any that already exist in ANY status (an
   * existing `sent` row IS the durable dedupe; an existing `pending` row is
   * already owed). One read to find what's already there, then one INSERT for
   * the genuinely new — never a per-row round trip.
   */
  async enqueueMany(notices: ReleaseNoticeInput[]): Promise<void> {
    if (!notices.length) return;
    const byId = new Map(notices.map((n) => [String(this.ridFor(n)), n]));
    const rids = [...byId.keys()].map((k) => {
      const n = byId.get(k) as ReleaseNoticeInput;
      return this.ridFor(n);
    });
    const [existing] = await this.db.query<[Array<{ id: unknown }>]>(
      `SELECT id FROM release_notice WHERE id IN $rids;`,
      { rids },
    );
    for (const row of existing ?? []) byId.delete(String(row.id));
    if (!byId.size) return;
    const now = new Date().toISOString();
    const fresh = [...byId.entries()].map(([, n]) => ({
      id: this.ridFor(n),
      ...n,
      status: "pending" as const,
      createdAt: now,
    }));
    await this.db.query(`INSERT INTO release_notice $rows;`, { rows: fresh });
  }

  /** Everything still owed, oldest first (the delivery work-list). */
  async listPending(limit = 5000): Promise<ReleaseNoticeRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM release_notice
        WHERE status = 'pending' ORDER BY createdAt ASC LIMIT $lim;`,
      { lim: Math.max(1, Math.floor(limit)) },
    );
    return (rows ?? []).flatMap((r) => {
      const row = this.toRow(r);
      return row ? [row] : [];
    });
  }

  /** Flip a delivered batch to `sent` (only ever called after a real delivery). */
  async markSent(ids: string[], sentAt: string): Promise<void> {
    if (!ids.length) return;
    await this.db.query(
      `UPDATE release_notice SET status = 'sent', sentAt = $sentAt
        WHERE meta::id(id) IN $ids;`,
      { ids, sentAt },
    );
  }

  /** The user's most recent delivery instant — the durable daily cap input. */
  async lastSentAt(userId: string): Promise<string | null> {
    const [rows] = await this.db.query<[Array<{ sentAt?: string }>]>(
      `SELECT sentAt FROM release_notice
        WHERE user = $uid AND status = 'sent'
        ORDER BY sentAt DESC LIMIT 1;`,
      { uid: userId },
    );
    return rows?.[0]?.sentAt ?? null;
  }

  /**
   * Drop pending notices older than `days` (and long-settled sent ones). News
   * nobody could be told (push off, no device, category disabled) stops being
   * news; without this the queue would grow without bound.
   */
  async prune(days = 7, sentDays = 60): Promise<void> {
    const staleP = new Date(Date.now() - days * 86_400_000).toISOString();
    const staleS = new Date(Date.now() - sentDays * 86_400_000).toISOString();
    await this.db.query(
      `DELETE release_notice WHERE status = 'pending' AND createdAt < $staleP;
       DELETE release_notice WHERE status = 'sent' AND sentAt < $staleS;`,
      { staleP, staleS },
    );
  }
}

/** Upcoming releases; composite NATURAL id [provider, externalId, label]. */
export class MediaReleaseRepository extends BaseRepository {
  protected tableName = "media_release";
  constructor(
    handle: DbHandle,
    private readonly trackedMedia: TrackedMediaRepository,
  ) {
    super(handle);
  }

  /** Releases in [from, to] for media THIS user tracks. */
  async forUser(
    userId: string,
    from: string,
    to: string,
  ): Promise<MediaRelease[]> {
    const tracked = await this.trackedMedia.listByUser(userId);
    if (!tracked.length) return [];
    const mine = new Set(tracked.map((t) => `${t.provider}:${t.externalId}`));
    return (await this.inRange(from, to)).filter((r) =>
      mine.has(`${r.provider}:${r.externalId}`),
    );
  }

  async upsertMany(releases: MediaRelease[]): Promise<void> {
    for (const r of releases) {
      await this.db.query(
        `UPSERT type::record('media_release', [$provider, $eid, $label]) CONTENT $data;`,
        { provider: r.provider, eid: r.externalId, label: r.label, data: r },
      );
    }
  }

  async inRange(from: string, to: string): Promise<MediaRelease[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT provider, externalId, kind, title, label, releaseAt, url, imageUrl
         FROM media_release WHERE releaseAt >= $from AND releaseAt <= $to;`,
      {
        // Bare dates span the whole (UTC) day; full ISO instants pass through
        // so clients can window from THEIR local midnight.
        from: from.includes("T") ? from : `${from}T00:00:00Z`,
        to: to.includes("T") ? to : `${to}T23:59:59Z`,
      },
    );
    return (rows ?? [])
      .map((r) => MediaRelease.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []))
      .sort((a, b) => a.releaseAt.localeCompare(b.releaseAt));
  }
}
