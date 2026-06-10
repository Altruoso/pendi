import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { RecordId, type Surreal } from 'surrealdb';
import {
  OnboardingProfile,
  ScheduleVersion,
  DayOverride,
  Feed,
  FeedItem,
  FeedSubscription,
  TrackedMedia,
  MediaRelease,
  Todo,
  Reminder,
  FocusSession,
  ExamPlan,
  ChatMessage,
} from '@pendi/types';
import type {
  AvatarData,
  FeedItemQuery,
  FriendshipRow,
  MeetupRow,
  PublicUserRow,
  Store,
} from './store.interface';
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
      DEFINE TABLE IF NOT EXISTS feed SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS subscription SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS feed_item SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS item_read SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS tracked_media SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS media_release SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS todo SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS reminder SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS focus_session SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS exam_plan SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS friendship SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS meetup SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS chat_message SCHEMALESS;
      DEFINE INDEX IF NOT EXISTS schedule_user ON schedule FIELDS user;
      DEFINE INDEX IF NOT EXISTS override_user_date ON override FIELDS user, date;
      DEFINE INDEX IF NOT EXISTS feed_url ON feed FIELDS url UNIQUE;
      DEFINE INDEX IF NOT EXISTS subscription_user ON subscription FIELDS user;
      DEFINE INDEX IF NOT EXISTS subscription_feed ON subscription FIELDS feedId;
      DEFINE INDEX IF NOT EXISTS feed_item_feed ON feed_item FIELDS feedId;
      DEFINE INDEX IF NOT EXISTS item_read_user ON item_read FIELDS user;
      DEFINE INDEX IF NOT EXISTS tracked_media_user ON tracked_media FIELDS user;
      DEFINE INDEX IF NOT EXISTS media_release_at ON media_release FIELDS releaseAt;
      DEFINE INDEX IF NOT EXISTS todo_user ON todo FIELDS user;
      DEFINE INDEX IF NOT EXISTS reminder_user ON reminder FIELDS user;
      DEFINE INDEX IF NOT EXISTS reminder_due ON reminder FIELDS status, dueAt;
      DEFINE INDEX IF NOT EXISTS focus_user ON focus_session FIELDS user;
      DEFINE INDEX IF NOT EXISTS exam_plan_user ON exam_plan FIELDS user;
      DEFINE INDEX IF NOT EXISTS friendship_requester ON friendship FIELDS requester;
      DEFINE INDEX IF NOT EXISTS friendship_addressee ON friendship FIELDS addressee;
      DEFINE INDEX IF NOT EXISTS meetup_proposer ON meetup FIELDS proposer;
      DEFINE INDEX IF NOT EXISTS meetup_invitee ON meetup FIELDS invitee;
      DEFINE INDEX IF NOT EXISTS chat_user ON chat_message FIELDS user;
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

  // ── Todos, reminders, focus, exam plans ────────────────────────────────
  // Pattern: composite record id [user, uuid]; the API-facing uuid lives in
  // the `tid` field and is selected back as `id`.

  private rowsOf<T>(
    rows: unknown[] | undefined,
    schema: { safeParse: (v: unknown) => { success: boolean; data?: T } },
  ): T[] {
    return (rows ?? [])
      .map((r) => schema.safeParse(this.stripNulls(r)))
      .flatMap((p) => (p.success && p.data ? [p.data] : []));
  }

  async createTodo(userId: string, todo: Omit<Todo, 'id'>): Promise<Todo> {
    const id = randomUUID();
    await this.db.query(
      `CREATE type::record('todo', [$uid, $tid]) CONTENT $data;`,
      {
        uid: userId,
        tid: id,
        data: { ...todo, tid: id, user: new RecordId('user', userId) },
      },
    );
    return { ...todo, id };
  }

  async updateTodo(
    userId: string,
    id: string,
    patch: Partial<Omit<Todo, 'id'>>,
  ): Promise<Todo | null> {
    await this.db.query(
      `UPDATE type::record('todo', [$uid, $tid]) MERGE $patch;`,
      { uid: userId, tid: id, patch },
    );
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT tid AS id, title, notes, deadline, remindAt, status, goalLabel,
              estimatedMin, createdAt, completedAt
         FROM type::record('todo', [$uid, $tid]);`,
      { uid: userId, tid: id },
    );
    return this.rowsOf(rows, Todo)[0] ?? null;
  }

  async deleteTodo(userId: string, id: string): Promise<void> {
    await this.db.query(`DELETE type::record('todo', [$uid, $tid]);`, {
      uid: userId,
      tid: id,
    });
  }

  async getTodos(userId: string): Promise<Todo[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT tid AS id, title, notes, deadline, remindAt, status, goalLabel,
              estimatedMin, createdAt, completedAt
         FROM todo WHERE user = type::record('user', $uid);`,
      { uid: userId },
    );
    return this.rowsOf(rows, Todo);
  }

  async createReminder(
    userId: string,
    reminder: Omit<Reminder, 'id'>,
  ): Promise<Reminder> {
    const id = randomUUID();
    await this.db.query(
      `CREATE type::record('reminder', [$uid, $tid]) CONTENT $data;`,
      {
        uid: userId,
        tid: id,
        data: { ...reminder, tid: id, user: new RecordId('user', userId) },
      },
    );
    return { ...reminder, id };
  }

  async getReminders(userId: string): Promise<Reminder[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT tid AS id, message, dueAt, email, status, entityRef, createdAt
         FROM reminder WHERE user = type::record('user', $uid)
         ORDER BY dueAt ASC;`,
      { uid: userId },
    );
    return this.rowsOf(rows, Reminder);
  }

  async getDueReminders(
    nowIso: string,
  ): Promise<{ userId: string; reminder: Reminder }[]> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT tid AS id, message, dueAt, email, status, entityRef, createdAt,
              meta::id(user) AS userId
         FROM reminder WHERE status = 'pending' AND dueAt <= $now LIMIT 200;`,
      { now: nowIso },
    );
    return (rows ?? []).flatMap((r) => {
      const userId = String(r.userId ?? '');
      const parsed = Reminder.safeParse(this.stripNulls({ ...r, userId: undefined }));
      return parsed.success && userId
        ? [{ userId, reminder: parsed.data }]
        : [];
    });
  }

  async updateReminderStatus(
    userId: string,
    id: string,
    status: Reminder['status'],
  ): Promise<void> {
    await this.db.query(
      `UPDATE type::record('reminder', [$uid, $tid]) MERGE { status: $status };`,
      { uid: userId, tid: id, status },
    );
  }

  async recordFocusSession(
    userId: string,
    session: Omit<FocusSession, 'id'>,
  ): Promise<FocusSession> {
    const id = randomUUID();
    await this.db.query(
      `CREATE type::record('focus_session', [$uid, $tid]) CONTENT $data;`,
      {
        uid: userId,
        tid: id,
        data: { ...session, tid: id, user: new RecordId('user', userId) },
      },
    );
    return { ...session, id };
  }

  async getFocusSessions(
    userId: string,
    date: string,
  ): Promise<FocusSession[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT tid AS id, startedAt, endedAt, workMin, breakMin,
              completedIntervals, todoId, blockUid
         FROM focus_session
         WHERE user = type::record('user', $uid)
           AND string::starts_with(startedAt, $date);`,
      { uid: userId, date },
    );
    return this.rowsOf(rows, FocusSession);
  }

  async saveExamPlan(userId: string, plan: ExamPlan): Promise<ExamPlan> {
    const { id, ...rest } = plan;
    await this.db.query(
      `UPSERT type::record('exam_plan', [$uid, $tid]) CONTENT $data;`,
      {
        uid: userId,
        tid: id,
        data: { ...rest, tid: id, user: new RecordId('user', userId) },
      },
    );
    return plan;
  }

  async getExamPlans(userId: string): Promise<ExamPlan[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT tid AS id, examId, label, status, slot, examDate, createdAt
         FROM exam_plan WHERE user = type::record('user', $uid);`,
      { uid: userId },
    );
    return this.rowsOf(rows, ExamPlan);
  }

  async getUserEmail(userId: string): Promise<string | null> {
    const [rows] = await this.db.query<[{ email?: string }[]]>(
      `SELECT email FROM type::record('user', $uid);`,
      { uid: userId },
    );
    return rows?.[0]?.email ?? null;
  }

  // ── Chat history ───────────────────────────────────────────────────────

  async appendChatMessage(
    userId: string,
    msg: Omit<ChatMessage, 'id'>,
  ): Promise<ChatMessage> {
    const id = randomUUID();
    await this.db.query(
      `CREATE type::record('chat_message', [$uid, $tid]) CONTENT $data;`,
      {
        uid: userId,
        tid: id,
        data: { ...msg, tid: id, user: new RecordId('user', userId) },
      },
    );
    return { ...msg, id };
  }

  async getChatHistory(userId: string, limit = 30): Promise<ChatMessage[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT tid AS id, role, text, tools, createdAt
         FROM chat_message WHERE user = type::record('user', $uid)
         ORDER BY createdAt DESC LIMIT $limit;`,
      { uid: userId, limit },
    );
    return this.rowsOf(rows, ChatMessage).reverse();
  }

  async clearChat(userId: string): Promise<void> {
    await this.db.query(
      `DELETE chat_message WHERE user = type::record('user', $uid);`,
      { uid: userId },
    );
  }

  // ── Social ─────────────────────────────────────────────────────────────

  async findUserByEmail(email: string): Promise<PublicUserRow | null> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT meta::id(id) AS id, name, email FROM user
        WHERE string::lowercase(email) = string::lowercase($email) LIMIT 1;`,
      { email },
    );
    const r = rows?.[0];
    return r
      ? {
          id: String(r.id),
          name: String(r.name ?? ''),
          email: String(r.email ?? ''),
        }
      : null;
  }

  async getUserPublic(userId: string): Promise<PublicUserRow | null> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT meta::id(id) AS id, name, email FROM type::record('user', $uid);`,
      { uid: userId },
    );
    const r = rows?.[0];
    return r
      ? {
          id: String(r.id),
          name: String(r.name ?? ''),
          email: String(r.email ?? ''),
        }
      : null;
  }

  private fpair(a: string, b: string): [string, string] {
    return [a, b].sort() as [string, string];
  }

  async getFriendship(a: string, b: string): Promise<FriendshipRow | null> {
    const [lo, hi] = this.fpair(a, b);
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT requester, addressee, status, shareByRequester, shareByAddressee, createdAt
         FROM type::record('friendship', [$lo, $hi]);`,
      { lo, hi },
    );
    const r = rows?.[0] as FriendshipRow | undefined;
    return r ?? null;
  }

  async saveFriendship(row: FriendshipRow): Promise<void> {
    const [lo, hi] = this.fpair(row.requester, row.addressee);
    await this.db.query(
      `UPSERT type::record('friendship', [$lo, $hi]) CONTENT $data;`,
      { lo, hi, data: row },
    );
  }

  async deleteFriendship(a: string, b: string): Promise<void> {
    const [lo, hi] = this.fpair(a, b);
    await this.db.query(`DELETE type::record('friendship', [$lo, $hi]);`, {
      lo,
      hi,
    });
  }

  async listFriendships(userId: string): Promise<FriendshipRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT requester, addressee, status, shareByRequester, shareByAddressee, createdAt
         FROM friendship WHERE requester = $uid OR addressee = $uid;`,
      { uid: userId },
    );
    return (rows ?? []) as FriendshipRow[];
  }

  async saveMeetup(row: MeetupRow): Promise<void> {
    const { id, ...rest } = row;
    await this.db.query(
      `UPSERT type::record('meetup', $mid) CONTENT $data;`,
      { mid: id, data: { ...rest, tid: id } },
    );
  }

  async getMeetup(id: string): Promise<MeetupRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT tid AS id, proposer, invitee, date, startLocal, durationMin, title, status, createdAt
         FROM type::record('meetup', $mid);`,
      { mid: id },
    );
    const r = rows?.[0] as MeetupRow | undefined;
    return r ?? null;
  }

  async listMeetups(userId: string): Promise<MeetupRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT tid AS id, proposer, invitee, date, startLocal, durationMin, title, status, createdAt
         FROM meetup WHERE proposer = $uid OR invitee = $uid
         ORDER BY createdAt DESC LIMIT 100;`,
      { uid: userId },
    );
    return (rows ?? []) as MeetupRow[];
  }

  async deleteAllUserData(userId: string): Promise<void> {
    await this.deleteAvatar(userId);
    await this.db.query(
      `DELETE type::record('profile', $uid);
       DELETE schedule WHERE user = type::record('user', $uid);
       DELETE override WHERE user = type::record('user', $uid);
       DELETE subscription WHERE user = type::record('user', $uid);
       DELETE item_read WHERE user = type::record('user', $uid);
       DELETE tracked_media WHERE user = type::record('user', $uid);
       DELETE todo WHERE user = type::record('user', $uid);
       DELETE reminder WHERE user = type::record('user', $uid);
       DELETE focus_session WHERE user = type::record('user', $uid);
       DELETE exam_plan WHERE user = type::record('user', $uid);
       DELETE chat_message WHERE user = type::record('user', $uid);
       DELETE friendship WHERE requester = $uid OR addressee = $uid;
       DELETE meetup WHERE proposer = $uid OR invitee = $uid;`,
      { uid: userId },
    );
  }

  // ── Feeds & reader ─────────────────────────────────────────────────────

  private parseFeeds(rows: unknown[] | undefined): Feed[] {
    return (rows ?? [])
      .map((r) => Feed.safeParse(this.stripNulls(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  /** SurrealDB stores absent optionals as NULL; zod optionals want undefined. */
  private stripNulls(row: unknown): unknown {
    if (row == null || typeof row !== 'object') return row;
    return Object.fromEntries(
      Object.entries(row as Record<string, unknown>).filter(
        ([, v]) => v !== null,
      ),
    );
  }

  async upsertFeed(feed: Omit<Feed, 'id'> & { id?: string }): Promise<Feed> {
    const [existing] = await this.db.query<[unknown[]]>(
      `SELECT meta::id(id) AS id, url, title, siteUrl, imageUrl, lastPolledAt, lastError
         FROM feed WHERE url = $url;`,
      { url: feed.url },
    );
    const found = this.parseFeeds(existing);
    if (found[0]) return found[0];
    const id = feed.id ?? randomUUID();
    const { id: _drop, ...data } = feed;
    await this.db.query(`CREATE type::record('feed', $fid) CONTENT $data;`, {
      fid: id,
      data,
    });
    return { ...feed, id };
  }

  async updateFeed(
    feedId: string,
    patch: Partial<Omit<Feed, 'id'>>,
  ): Promise<void> {
    await this.db.query(`UPDATE type::record('feed', $fid) MERGE $patch;`, {
      fid: feedId,
      patch,
    });
  }

  async listSubscribedFeeds(): Promise<Feed[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT meta::id(id) AS id, url, title, siteUrl, imageUrl, lastPolledAt, lastError
         FROM feed WHERE meta::id(id) INSIDE (SELECT VALUE feedId FROM subscription);`,
    );
    return this.parseFeeds(rows);
  }

  async subscribeFeed(userId: string, feedId: string): Promise<void> {
    await this.db.query(
      `UPSERT type::record('subscription', [$uid, $fid]) CONTENT {
         user: type::record('user', $uid), feedId: $fid, addedAt: $at };`,
      { uid: userId, fid: feedId, at: new Date().toISOString() },
    );
  }

  async unsubscribeFeed(userId: string, feedId: string): Promise<void> {
    await this.db.query(
      `DELETE type::record('subscription', [$uid, $fid]);`,
      { uid: userId, fid: feedId },
    );
  }

  async getSubscriptions(userId: string): Promise<FeedSubscription[]> {
    const [subs] = await this.db.query<
      [{ feedId: string; addedAt: string }[]]
    >(
      `SELECT feedId, addedAt FROM subscription WHERE user = type::record('user', $uid);`,
      { uid: userId },
    );
    if (!subs?.length) return [];
    const [feedRows] = await this.db.query<[unknown[]]>(
      `SELECT meta::id(id) AS id, url, title, siteUrl, imageUrl, lastPolledAt, lastError
         FROM feed WHERE meta::id(id) INSIDE $ids;`,
      { ids: subs.map((s) => s.feedId) },
    );
    const feeds = new Map(this.parseFeeds(feedRows).map((f) => [f.id, f]));
    return subs
      .flatMap((s) => {
        const feed = feeds.get(s.feedId);
        return feed ? [{ feed, addedAt: s.addedAt }] : [];
      })
      .sort((a, b) => a.feed.title.localeCompare(b.feed.title));
  }

  async insertFeedItems(
    feedId: string,
    items: Omit<FeedItem, 'feedId' | 'feedTitle' | 'read'>[],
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

  async getFeedItems(
    userId: string,
    query: FeedItemQuery = {},
  ): Promise<FeedItem[]> {
    const limit = query.limit ?? 100;
    const subs = await this.getSubscriptions(userId);
    const feedIds = subs
      .map((s) => s.feed.id)
      .filter((id) => !query.feedId || id === query.feedId);
    if (!feedIds.length) return [];
    const titles = new Map(subs.map((s) => [s.feed.id, s.feed.title]));
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT feedId, guid, title, link, summary, content, imageUrl, publishedAt
         FROM feed_item WHERE feedId INSIDE $ids
         ORDER BY publishedAt DESC LIMIT $limit;`,
      { ids: feedIds, limit: limit * 2 },
    );
    const [readRows] = await this.db.query<[{ guid: string }[]]>(
      `SELECT guid FROM item_read WHERE user = type::record('user', $uid);`,
      { uid: userId },
    );
    const read = new Set((readRows ?? []).map((r) => r.guid));
    return (rows ?? [])
      .map((r) => {
        const base = this.stripNulls(r) as Record<string, unknown>;
        return FeedItem.safeParse({
          ...base,
          feedTitle: titles.get(base.feedId as string) ?? '',
          read: read.has(base.guid as string),
        });
      })
      .flatMap((p) => (p.success ? [p.data] : []))
      .filter((it) => !query.unreadOnly || !it.read)
      .slice(0, limit);
  }

  async markItemsRead(userId: string, guids: string[] | 'all'): Promise<void> {
    const list =
      guids === 'all'
        ? (await this.getFeedItems(userId, { limit: 1000, unreadOnly: true })).map(
            (i) => i.guid,
          )
        : guids;
    const at = new Date().toISOString();
    for (const guid of list) {
      await this.db.query(
        `UPSERT type::record('item_read', [$uid, $guid]) CONTENT {
           user: type::record('user', $uid), guid: $guid, readAt: $at };`,
        { uid: userId, guid, at },
      );
    }
  }

  // ── Tracked media & releases ───────────────────────────────────────────

  private parseTracked(rows: unknown[] | undefined): TrackedMedia[] {
    return (rows ?? [])
      .map((r) => TrackedMedia.safeParse(this.stripNulls(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  async trackMedia(
    userId: string,
    item: Omit<TrackedMedia, 'id' | 'addedAt'>,
  ): Promise<TrackedMedia> {
    const full: TrackedMedia = {
      ...item,
      id: randomUUID(),
      addedAt: new Date().toISOString(),
    };
    // The record id is composite [user, provider, externalId]; the API-facing
    // uuid lives in the `tid` field (a CONTENT `id` would clash with record id).
    const { id: tid, ...rest } = full;
    await this.db.query(
      `UPSERT type::record('tracked_media', [$uid, $provider, $eid]) CONTENT $data;`,
      {
        uid: userId,
        provider: item.provider,
        eid: item.externalId,
        data: { ...rest, tid, user: new RecordId('user', userId) },
      },
    );
    return full;
  }

  async untrackMedia(userId: string, id: string): Promise<void> {
    // `tid` is our uuid field (record ids are composite) — delete by field.
    await this.db.query(
      `DELETE tracked_media WHERE user = type::record('user', $uid) AND tid = $tid;`,
      { uid: userId, tid: id },
    );
  }

  async getTrackedMedia(userId: string): Promise<TrackedMedia[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT tid AS id, kind, provider, externalId, title, imageUrl, url, addedAt
         FROM tracked_media WHERE user = type::record('user', $uid);`,
      { uid: userId },
    );
    return this.parseTracked(rows);
  }

  async listAllTrackedMedia(): Promise<TrackedMedia[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT tid AS id, kind, provider, externalId, title, imageUrl, url, addedAt FROM tracked_media;`,
    );
    const seen = new Map<string, TrackedMedia>();
    for (const t of this.parseTracked(rows)) {
      seen.set(`${t.provider}:${t.externalId}`, t);
    }
    return [...seen.values()];
  }

  async upsertReleases(releases: MediaRelease[]): Promise<void> {
    for (const r of releases) {
      await this.db.query(
        `UPSERT type::record('media_release', [$provider, $eid, $label]) CONTENT $data;`,
        { provider: r.provider, eid: r.externalId, label: r.label, data: r },
      );
    }
  }

  async getReleasesFor(
    userId: string,
    from: string,
    to: string,
  ): Promise<MediaRelease[]> {
    const tracked = await this.getTrackedMedia(userId);
    if (!tracked.length) return [];
    const mine = new Set(tracked.map((t) => `${t.provider}:${t.externalId}`));
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT provider, externalId, kind, title, label, releaseAt, url, imageUrl
         FROM media_release WHERE releaseAt >= $from AND releaseAt <= $to;`,
      { from: `${from}T00:00:00Z`, to: `${to}T23:59:59Z` },
    );
    return (rows ?? [])
      .map((r) => MediaRelease.safeParse(this.stripNulls(r)))
      .flatMap((p) => (p.success ? [p.data] : []))
      .filter((r) => mine.has(`${r.provider}:${r.externalId}`))
      .sort((a, b) => a.releaseAt.localeCompare(b.releaseAt));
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
