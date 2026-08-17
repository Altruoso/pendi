import { MediaRelease, TrackedMedia, localDayISO } from "@pendi/types";
import { RecordId } from "surrealdb";
import { BaseRepository } from "../base.repository";
import type { DbHandle } from "../db-handle";
import { MAX_IN_LIST, queryInChunks } from "../internal/query";
import { ActivityCounterRepository } from "./activity-counter.repository";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;
const FIELDS = `meta::id(id) AS id, kind, provider, externalId, title, imageUrl, coverItemId, url, meta, watchedEpisodes, completedAt, addedAt, openToCompany`;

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

  /**
   * Turn "friends may find me on this title" on or off for one of the user's
   * own rows — the single write behind `TrackedMedia.openToCompany`, and the
   * only thing that makes any part of a private playlist visible to anybody.
   *
   * Scoped by user in the predicate like every other write here, so a row id
   * belonging to somebody else is a no-op rather than a cross-account grant.
   *
   * `false` is STORED rather than unset, and that is deliberate even though
   * absent and `false` mean the same thing to every reader: MERGE cannot remove
   * a key, so an unset would have to be a `SET NONE`, and withdrawing consent is
   * the one operation here that must never depend on a second statement landing.
   */
  async setOpenToCompany(
    userId: string,
    id: string,
    value: boolean,
  ): Promise<void> {
    await this.db.query(
      `UPDATE tracked_media MERGE { openToCompany: $v }
        WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId, v: value },
    );
  }

  /**
   * Which of these CANDIDATES track a title and are open to company on it — the
   * read behind "who else is watching this".
   *
   * **The consent gate is the signature.** It cannot answer without being handed
   * a candidate set, so there is no page size, offset or title that walks it into
   * strangers: the caller passes the viewer's ACCEPTED friends minus anyone on
   * either side of a block, and the widest possible answer is a subset of people
   * the viewer already knows. Contrast {@link usersTracking}, which asks the same
   * question of the whole deployment and must never reach a person.
   *
   * **The SYMMETRY is enforced here too, not left to the caller.** The viewer is
   * put into the same `IN` list as the candidates, and if their OWN row for this
   * title does not come back `openToCompany = true` the answer is empty — nobody
   * learns what is on somebody's playlist without being findable on it
   * themselves. It costs no extra query, and it is the clause the whole privacy
   * model was invented around, so it does not belong in a comment asking someone
   * else to remember it. That the viewer's own row is a `tracked_media` row in
   * the very table this method already reads is what makes it enforceable at
   * all.
   *
   * ONE clause is genuinely the caller's and cannot be checked from here: that
   * `candidateUserIds` really are the viewer's accepted, unblocked friends. This
   * method cannot see a friendship or a block. `MediaCompanionsResponse` in
   * `@pendi/types` states all four clauses together.
   *
   * On the plan: the id list drives the read rather than a scan of every row
   * that ever named this title — the planner answers `user IN $uids` as a UNION
   * of per-candidate `tracked_media_user` seeks (verified on the pinned 3.1.3;
   * `tracked_media_unique` is not what serves it, despite leading with the same
   * column). That union is what a list longer than {@link MAX_IN_LIST} loses,
   * and the candidate set here is the viewer's whole friends list, so the read
   * goes out in chunks of that size. `user` is matched as a plain id STRING
   * because that is the only form the single write choke (`track`) produces —
   * the same assumption `usersTracking` makes when it skips anything else.
   */
  async openCompanions(
    provider: string,
    externalId: string,
    viewerUserId: string,
    candidateUserIds: string[],
  ): Promise<string[]> {
    if (!candidateUserIds.length) return [];
    // The viewer rides along in the same lookup, so the symmetry check costs a
    // set membership rather than a round trip. They are excluded from the
    // ANSWER below regardless of how they got into the candidate list.
    const uids = [viewerUserId, ...candidateUserIds];
    const rows = await queryInChunks<{ user?: unknown }>(
      this.db,
      uids,
      "uids",
      `SELECT user FROM tracked_media
        WHERE user IN $uids AND provider = $provider AND externalId = $eid
          AND openToCompany = true;`,
      { provider, eid: externalId },
    );
    const open = new Set<string>();
    for (const row of rows) {
      if (typeof row.user === "string") open.add(row.user);
    }
    // Fail CLOSED, and before anything is reported: a viewer who has not opened
    // this title (or does not track it at all) is told about nobody.
    if (!open.has(viewerUserId)) return [];
    const allowed = new Set(candidateUserIds);
    allowed.delete(viewerUserId);
    const out = new Set<string>();
    for (const row of rows) {
      // Re-check membership in TS as well: the predicate is the gate, and a
      // second reading of it costs nothing next to the thing it protects.
      if (typeof row.user === "string" && allowed.has(row.user)) {
        out.add(row.user);
      }
    }
    return [...out];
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
   * **CONSENT-FREE, and it must stay that way and stay out of anything a person
   * reads.** It answers across the WHOLE deployment with no friendship, block or
   * opt-in filter anywhere, because its one caller notifies each returned user
   * about their OWN row — nobody ever learns who else came back. Backing a "who
   * else is watching this" surface with it would hand a stranger the reverse
   * index of every private playlist. That question has its own read with the
   * gate built into its signature: {@link openCompanions}.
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

/**
 * One queued "tell this user about this release" delivery.
 *
 * NOTE there is deliberately no `id` field. This table is the first to use a
 * COMPOSITE (array) record id, and the house `meta::id(id) AS id` idiom does not
 * round-trip one: SurrealDB returns the id as an ARRAY, `BaseRepository.plain`
 * joins it into `"u1:anilist:1:ep:5"`, and feeding that string back into
 * `WHERE meta::id(id) IN $ids` matches nothing — silently, so a write appears to
 * succeed while updating zero rows. (The join is also lossy: `releaseKey` itself
 * contains a colon, so the string cannot even be parsed back apart.) Every query
 * here therefore addresses rows by a RECONSTRUCTED {@link RecordId} built from
 * the four identity columns, which round-trips exactly.
 */
export interface ReleaseNoticeRow {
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
  /** Failed/undeliverable attempts so far — drives the backoff that keeps
   *  permanently-stuck rows from squatting at the head of the work-list. */
  attempts?: number;
  /** Not eligible for delivery before this instant (backoff parking). */
  nextAttemptAt?: string;
}

/** The four columns that ARE the record id. */
export type ReleaseNoticeKey = Pick<
  ReleaseNoticeRow,
  "user" | "provider" | "externalId" | "releaseKey"
>;

export type ReleaseNoticeInput = Omit<
  ReleaseNoticeRow,
  "status" | "createdAt" | "sentAt" | "attempts" | "nextAttemptAt"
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

  /** The identity columns, always selected explicitly — never `meta::id(id)`,
   *  which cannot round-trip a composite id (see {@link ReleaseNoticeRow}). */
  private static readonly FIELDS =
    "user, provider, externalId, releaseKey, title, label, releaseAt, status, createdAt, sentAt, attempts, nextAttemptAt";

  private toRow(row: unknown): ReleaseNoticeRow | null {
    const p = this.plain(row);
    if (!p || typeof p.user !== "string") return null;
    return p as unknown as ReleaseNoticeRow;
  }

  /** Natural composite id: one notice per user per release, forever. Rebuilt
   *  from the identity columns wherever a row must be addressed. */
  private ridFor(n: ReleaseNoticeKey): RecordId {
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
   * the genuinely new.
   *
   * The read is only an optimisation, never the safety net: two replicas can
   * race between the SELECT and the INSERT (and the Valkey tick lock degrades to
   * per-process when VALKEY_URL is unset). A batch INSERT that hits one
   * duplicate aborts the WHOLE statement, losing the genuinely-new rows beside
   * it, so a failed batch retries row by row and swallows only duplicates.
   */
  async enqueueMany(notices: ReleaseNoticeInput[]): Promise<void> {
    if (!notices.length) return;
    const byId = new Map<string, ReleaseNoticeInput>();
    for (const n of notices) byId.set(String(this.ridFor(n)), n);
    const rids = [...byId.values()].map((n) => this.ridFor(n));
    const [existing] = await this.db.query<[Array<{ id: unknown }>]>(
      `SELECT id FROM release_notice WHERE id IN $rids;`,
      { rids },
    );
    for (const row of existing ?? []) byId.delete(String(row.id));
    if (!byId.size) return;
    const now = new Date().toISOString();
    const fresh = [...byId.values()].map((n) => ({
      id: this.ridFor(n),
      ...n,
      status: "pending" as const,
      createdAt: now,
      attempts: 0,
    }));
    try {
      await this.db.query(`INSERT INTO release_notice $rows;`, { rows: fresh });
    } catch {
      for (const row of fresh) {
        try {
          await this.db.query(`INSERT INTO release_notice $row;`, { row });
        } catch {
          /* already there — that's the whole point of the guard */
        }
      }
    }
  }

  /**
   * Everything owed AND currently eligible, oldest first. Rows parked by
   * {@link deferMany} are excluded until their backoff expires, so a user who
   * can never be reached (no device, zone still unknown) cannot squat at the
   * head of the ordering and starve everyone behind them.
   */
  async listPending(
    limit = 5000,
    now = new Date(),
  ): Promise<ReleaseNoticeRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT ${ReleaseNoticeRepository.FIELDS} FROM release_notice
        WHERE status = 'pending'
          AND (nextAttemptAt = NONE OR nextAttemptAt <= $now)
        ORDER BY createdAt ASC LIMIT $lim;`,
      { lim: Math.max(1, Math.floor(limit)), now: now.toISOString() },
    );
    return (rows ?? []).flatMap((r) => {
      const row = this.toRow(r);
      return row ? [row] : [];
    });
  }

  /**
   * Flip a delivered batch to `sent` (only ever called after a real delivery).
   * Addresses rows by reconstructed RecordId: the earlier
   * `WHERE meta::id(id) IN $ids` form matched ZERO rows against a composite id,
   * so nothing ever left `pending` and the same roll-up re-sent every sweep.
   */
  async markSent(keys: ReleaseNoticeKey[], sentAt: string): Promise<void> {
    if (!keys.length) return;
    await this.db.query(
      `UPDATE $rids SET status = 'sent', sentAt = $sentAt, nextAttemptAt = NONE;`,
      { rids: keys.map((k) => this.ridFor(k)), sentAt },
    );
  }

  /** Park rows that could not be delivered this sweep, so they stop crowding
   *  the head of the work-list. Same RecordId addressing as {@link markSent}. */
  async deferMany(
    keys: ReleaseNoticeKey[],
    nextAttemptAt: string,
    bumpAttempts: boolean,
  ): Promise<void> {
    if (!keys.length) return;
    const set = bumpAttempts
      ? "attempts = (attempts ?? 0) + 1, nextAttemptAt = $next"
      : "nextAttemptAt = $next";
    await this.db.query(`UPDATE $rids SET ${set};`, {
      rids: keys.map((k) => this.ridFor(k)),
      next: nextAttemptAt,
    });
  }

  /** Drop rows we should never have owed (the user opted out after enqueue). */
  async deleteMany(keys: ReleaseNoticeKey[]): Promise<void> {
    if (!keys.length) return;
    await this.db.query(`DELETE $rids;`, {
      rids: keys.map((k) => this.ridFor(k)),
    });
  }

  /**
   * Most recent delivery instant per user (batched) — the cap's input.
   *
   * **Deliberately NOT chunked at `MAX_IN_LIST`**, and for the same reason
   * `StoryRepository.listActiveByAuthors` is not: verified on the pinned 3.1.3,
   * this statement is served by `release_notice_status`, seeking on the literal
   * `status = 'sent'`, and `user IN $ids` is only a filter on top. So the id
   * list never drove the plan and cannot fall off the 32-id cliff, while
   * splitting it would repeat that one seek per chunk. Measured against 40 000
   * notices over 3000 users, a batch of 80 took 102 ms as one statement and
   * 232 ms as three chunks; at 160, 223 ms against 530 ms.
   */
  async lastSentAtForUsers(userIds: string[]): Promise<Map<string, string>> {
    if (!userIds.length) return new Map();
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT user, sentAt FROM release_notice
        WHERE user IN $ids AND status = 'sent'
        ORDER BY sentAt ASC;`,
      { ids: userIds },
    );
    // Ascending, so the newest per user lands last and wins.
    const out = new Map<string, string>();
    for (const raw of rows ?? []) {
      const p = this.plain(raw);
      if (!p || typeof p.user !== "string" || typeof p.sentAt !== "string") {
        continue;
      }
      out.set(p.user, p.sentAt);
    }
    return out;
  }

  /**
   * Drop pending notices older than `days` (and long-settled sent ones). News
   * nobody could be told (push off, no device, category disabled) stops being
   * news; without this the queue would grow without bound.
   */
  async prune(days = 7, sentDays = 60): Promise<number> {
    const staleP = new Date(Date.now() - days * 86_400_000).toISOString();
    const staleS = new Date(Date.now() - sentDays * 86_400_000).toISOString();
    // RETURN BEFORE so the caller can SEE undeliverable news being thrown away
    // (a user stuck without a resolvable timezone loses their releases here, and
    // that must not happen silently).
    const [dropped] = await this.db.query<[unknown[]]>(
      `DELETE release_notice WHERE status = 'pending' AND createdAt < $staleP RETURN BEFORE;
       DELETE release_notice WHERE status = 'sent' AND sentAt < $staleS;`,
      { staleP, staleS },
    );
    return (dropped ?? []).length;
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
