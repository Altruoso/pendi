import { randomUUID } from 'node:crypto';
import type {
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

/** In-memory store — for tests/CI and as a fallback when no DB is configured. */
export class MemoryStore implements Store {
  readonly kind = 'in-memory';
  readonly avatarsEnabled = true;

  private readonly profiles = new Map<string, OnboardingProfile>();
  private readonly schedules = new Map<string, ScheduleVersion[]>();
  // userId → (`${date}:${uid}` → override)
  private readonly overrides = new Map<string, Map<string, DayOverride>>();
  private readonly avatars = new Map<string, AvatarData>();
  private readonly feeds = new Map<string, Feed>(); // feedId → feed
  // userId → (feedId → addedAt)
  private readonly subs = new Map<string, Map<string, string>>();
  // feedId → (guid → item)
  private readonly items = new Map<string, Map<string, Omit<FeedItem, 'feedTitle' | 'read'>>>();
  // userId → set of read guids
  private readonly reads = new Map<string, Set<string>>();
  // userId → (id → tracked)
  private readonly tracked = new Map<string, Map<string, TrackedMedia>>();
  // `${provider}:${externalId}:${label}` → release
  private readonly releases = new Map<string, MediaRelease>();
  private readonly todos = new Map<string, Map<string, Todo>>();
  private readonly reminders = new Map<string, Map<string, Reminder>>();
  private readonly focus = new Map<string, FocusSession[]>();
  private readonly examPlans = new Map<string, Map<string, ExamPlan>>();
  private readonly chats = new Map<string, ChatMessage[]>();
  // `${a}|${b}` (sorted) → friendship
  private readonly friendships = new Map<string, FriendshipRow>();
  private readonly meetups = new Map<string, MeetupRow>();

  init(): Promise<void> {
    return Promise.resolve();
  }

  getProfile(userId: string): Promise<OnboardingProfile | null> {
    return Promise.resolve(this.profiles.get(userId) ?? null);
  }

  saveProfile(
    userId: string,
    profile: OnboardingProfile,
  ): Promise<OnboardingProfile> {
    this.profiles.set(userId, profile);
    return Promise.resolve(profile);
  }

  appendSchedule(userId: string, version: ScheduleVersion): Promise<void> {
    const list = this.schedules.get(userId) ?? [];
    list.push(version);
    this.schedules.set(userId, list);
    return Promise.resolve();
  }

  getSchedules(userId: string): Promise<ScheduleVersion[]> {
    return Promise.resolve(this.schedules.get(userId) ?? []);
  }

  clearSchedules(userId: string): Promise<void> {
    this.schedules.delete(userId);
    return Promise.resolve();
  }

  saveOverride(userId: string, override: DayOverride): Promise<void> {
    const byKey = this.overrides.get(userId) ?? new Map<string, DayOverride>();
    byKey.set(`${override.date}:${override.uid}`, override); // upsert
    this.overrides.set(userId, byKey);
    return Promise.resolve();
  }

  deleteOverride(userId: string, date: string, uid: string): Promise<void> {
    this.overrides.get(userId)?.delete(`${date}:${uid}`);
    return Promise.resolve();
  }

  clearOverridesFrom(userId: string, fromDate: string): Promise<void> {
    const byKey = this.overrides.get(userId);
    if (byKey) {
      for (const [key, o] of byKey) if (o.date >= fromDate) byKey.delete(key);
    }
    return Promise.resolve();
  }

  getOverrides(userId: string, date: string): Promise<DayOverride[]> {
    const all = [...(this.overrides.get(userId)?.values() ?? [])];
    return Promise.resolve(all.filter((o) => o.date === date));
  }

  getOverridesRange(
    userId: string,
    from: string,
    to: string,
  ): Promise<DayOverride[]> {
    const all = [...(this.overrides.get(userId)?.values() ?? [])];
    return Promise.resolve(all.filter((o) => o.date >= from && o.date <= to));
  }

  putAvatar(userId: string, bytes: Uint8Array, mime: string): Promise<void> {
    this.avatars.set(userId, { bytes, mime });
    return Promise.resolve();
  }

  getAvatar(userId: string): Promise<AvatarData | null> {
    return Promise.resolve(this.avatars.get(userId) ?? null);
  }

  deleteAvatar(userId: string): Promise<void> {
    this.avatars.delete(userId);
    return Promise.resolve();
  }

  // ── Feeds & reader ─────────────────────────────────────────────────────

  upsertFeed(feed: Omit<Feed, 'id'> & { id?: string }): Promise<Feed> {
    const existing = [...this.feeds.values()].find((f) => f.url === feed.url);
    if (existing) return Promise.resolve(existing);
    const full: Feed = { ...feed, id: feed.id ?? randomUUID() };
    this.feeds.set(full.id, full);
    return Promise.resolve(full);
  }

  updateFeed(feedId: string, patch: Partial<Omit<Feed, 'id'>>): Promise<void> {
    const f = this.feeds.get(feedId);
    if (f) this.feeds.set(feedId, { ...f, ...patch });
    return Promise.resolve();
  }

  listSubscribedFeeds(): Promise<Feed[]> {
    const wanted = new Set<string>();
    for (const m of this.subs.values()) for (const id of m.keys()) wanted.add(id);
    return Promise.resolve([...wanted].flatMap((id) => this.feeds.get(id) ?? []));
  }

  subscribeFeed(userId: string, feedId: string): Promise<void> {
    const m = this.subs.get(userId) ?? new Map<string, string>();
    if (!m.has(feedId)) m.set(feedId, new Date().toISOString());
    this.subs.set(userId, m);
    return Promise.resolve();
  }

  unsubscribeFeed(userId: string, feedId: string): Promise<void> {
    this.subs.get(userId)?.delete(feedId);
    return Promise.resolve();
  }

  getSubscriptions(userId: string): Promise<FeedSubscription[]> {
    const m = this.subs.get(userId) ?? new Map<string, string>();
    return Promise.resolve(
      [...m.entries()].flatMap(([feedId, addedAt]) => {
        const feed = this.feeds.get(feedId);
        return feed ? [{ feed, addedAt }] : [];
      }),
    );
  }

  insertFeedItems(
    feedId: string,
    items: Omit<FeedItem, 'feedId' | 'feedTitle' | 'read'>[],
  ): Promise<number> {
    const byGuid = this.items.get(feedId) ?? new Map();
    let added = 0;
    for (const it of items) {
      if (byGuid.has(it.guid)) continue;
      byGuid.set(it.guid, { ...it, feedId });
      added++;
    }
    this.items.set(feedId, byGuid);
    return Promise.resolve(added);
  }

  getFeedItems(userId: string, query: FeedItemQuery = {}): Promise<FeedItem[]> {
    const limit = query.limit ?? 100;
    const subIds = [...(this.subs.get(userId)?.keys() ?? [])].filter(
      (id) => !query.feedId || id === query.feedId,
    );
    const read = this.reads.get(userId) ?? new Set<string>();
    const all: FeedItem[] = subIds.flatMap((feedId) => {
      const feed = this.feeds.get(feedId);
      return [...(this.items.get(feedId)?.values() ?? [])].map((it) => ({
        ...it,
        feedTitle: feed?.title ?? '',
        read: read.has(it.guid),
      }));
    });
    return Promise.resolve(
      all
        .filter((it) => !query.unreadOnly || !it.read)
        .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
        .slice(0, limit),
    );
  }

  async markItemsRead(userId: string, guids: string[] | 'all'): Promise<void> {
    const read = this.reads.get(userId) ?? new Set<string>();
    const list =
      guids === 'all'
        ? (await this.getFeedItems(userId, { limit: 1000 })).map((i) => i.guid)
        : guids;
    for (const g of list) read.add(g);
    this.reads.set(userId, read);
  }

  // ── Tracked media & releases ───────────────────────────────────────────

  trackMedia(
    userId: string,
    item: Omit<TrackedMedia, 'id' | 'addedAt'>,
  ): Promise<TrackedMedia> {
    const m = this.tracked.get(userId) ?? new Map<string, TrackedMedia>();
    const existing = [...m.values()].find(
      (t) => t.provider === item.provider && t.externalId === item.externalId,
    );
    if (existing) return Promise.resolve(existing);
    const full: TrackedMedia = {
      ...item,
      id: randomUUID(),
      addedAt: new Date().toISOString(),
    };
    m.set(full.id, full);
    this.tracked.set(userId, m);
    return Promise.resolve(full);
  }

  untrackMedia(userId: string, id: string): Promise<void> {
    this.tracked.get(userId)?.delete(id);
    return Promise.resolve();
  }

  getTrackedMedia(userId: string): Promise<TrackedMedia[]> {
    return Promise.resolve([...(this.tracked.get(userId)?.values() ?? [])]);
  }

  listAllTrackedMedia(): Promise<TrackedMedia[]> {
    const seen = new Map<string, TrackedMedia>();
    for (const m of this.tracked.values()) {
      for (const t of m.values()) seen.set(`${t.provider}:${t.externalId}`, t);
    }
    return Promise.resolve([...seen.values()]);
  }

  upsertReleases(releases: MediaRelease[]): Promise<void> {
    for (const r of releases) {
      this.releases.set(`${r.provider}:${r.externalId}:${r.label}`, r);
    }
    return Promise.resolve();
  }

  getReleasesFor(
    userId: string,
    from: string,
    to: string,
  ): Promise<MediaRelease[]> {
    const mine = new Set(
      [...(this.tracked.get(userId)?.values() ?? [])].map(
        (t) => `${t.provider}:${t.externalId}`,
      ),
    );
    return Promise.resolve(
      [...this.releases.values()]
        .filter((r) => mine.has(`${r.provider}:${r.externalId}`))
        .filter((r) => {
          const d = r.releaseAt.slice(0, 10);
          return d >= from && d <= to;
        })
        .sort((a, b) => a.releaseAt.localeCompare(b.releaseAt)),
    );
  }

  // ── Todos, reminders, focus, exam plans ────────────────────────────────

  createTodo(userId: string, todo: Omit<Todo, 'id'>): Promise<Todo> {
    const full: Todo = { ...todo, id: randomUUID() };
    const m = this.todos.get(userId) ?? new Map<string, Todo>();
    m.set(full.id, full);
    this.todos.set(userId, m);
    return Promise.resolve(full);
  }

  updateTodo(
    userId: string,
    id: string,
    patch: Partial<Omit<Todo, 'id'>>,
  ): Promise<Todo | null> {
    const m = this.todos.get(userId);
    const t = m?.get(id);
    if (!m || !t) return Promise.resolve(null);
    const next = { ...t, ...patch };
    m.set(id, next);
    return Promise.resolve(next);
  }

  deleteTodo(userId: string, id: string): Promise<void> {
    this.todos.get(userId)?.delete(id);
    return Promise.resolve();
  }

  getTodos(userId: string): Promise<Todo[]> {
    return Promise.resolve([...(this.todos.get(userId)?.values() ?? [])]);
  }

  createReminder(
    userId: string,
    reminder: Omit<Reminder, 'id'>,
  ): Promise<Reminder> {
    const full: Reminder = { ...reminder, id: randomUUID() };
    const m = this.reminders.get(userId) ?? new Map<string, Reminder>();
    m.set(full.id, full);
    this.reminders.set(userId, m);
    return Promise.resolve(full);
  }

  getReminders(userId: string): Promise<Reminder[]> {
    return Promise.resolve(
      [...(this.reminders.get(userId)?.values() ?? [])].sort((a, b) =>
        a.dueAt.localeCompare(b.dueAt),
      ),
    );
  }

  getDueReminders(
    nowIso: string,
  ): Promise<{ userId: string; reminder: Reminder }[]> {
    const due: { userId: string; reminder: Reminder }[] = [];
    for (const [userId, m] of this.reminders) {
      for (const r of m.values()) {
        if (r.status === 'pending' && r.dueAt <= nowIso) {
          due.push({ userId, reminder: r });
        }
      }
    }
    return Promise.resolve(due);
  }

  updateReminderStatus(
    userId: string,
    id: string,
    status: Reminder['status'],
  ): Promise<void> {
    const m = this.reminders.get(userId);
    const r = m?.get(id);
    if (m && r) m.set(id, { ...r, status });
    return Promise.resolve();
  }

  recordFocusSession(
    userId: string,
    session: Omit<FocusSession, 'id'>,
  ): Promise<FocusSession> {
    const full: FocusSession = { ...session, id: randomUUID() };
    const list = this.focus.get(userId) ?? [];
    list.push(full);
    this.focus.set(userId, list);
    return Promise.resolve(full);
  }

  getFocusSessions(userId: string, date: string): Promise<FocusSession[]> {
    return Promise.resolve(
      (this.focus.get(userId) ?? []).filter((s) =>
        s.startedAt.startsWith(date),
      ),
    );
  }

  saveExamPlan(userId: string, plan: ExamPlan): Promise<ExamPlan> {
    const m = this.examPlans.get(userId) ?? new Map<string, ExamPlan>();
    m.set(plan.id, plan);
    this.examPlans.set(userId, m);
    return Promise.resolve(plan);
  }

  getExamPlans(userId: string): Promise<ExamPlan[]> {
    return Promise.resolve([...(this.examPlans.get(userId)?.values() ?? [])]);
  }

  getUserEmail(): Promise<string | null> {
    return Promise.resolve(null); // no auth tables in the in-memory store
  }

  // ── Chat history ───────────────────────────────────────────────────────

  appendChatMessage(
    userId: string,
    msg: Omit<ChatMessage, 'id'>,
  ): Promise<ChatMessage> {
    const full: ChatMessage = { ...msg, id: randomUUID() };
    const list = this.chats.get(userId) ?? [];
    list.push(full);
    this.chats.set(userId, list.slice(-500));
    return Promise.resolve(full);
  }

  getChatHistory(userId: string, limit = 30): Promise<ChatMessage[]> {
    return Promise.resolve((this.chats.get(userId) ?? []).slice(-limit));
  }

  clearChat(userId: string): Promise<void> {
    this.chats.delete(userId);
    return Promise.resolve();
  }

  // ── Social ─────────────────────────────────────────────────────────────
  // The in-memory store has no auth tables, so user lookup returns null —
  // social features effectively need SurrealDB (fine for dev fallback).

  findUserByEmail(): Promise<PublicUserRow | null> {
    return Promise.resolve(null);
  }

  getUserPublic(): Promise<PublicUserRow | null> {
    return Promise.resolve(null);
  }

  private fkey(a: string, b: string): string {
    return [a, b].sort().join('|');
  }

  getFriendship(a: string, b: string): Promise<FriendshipRow | null> {
    return Promise.resolve(this.friendships.get(this.fkey(a, b)) ?? null);
  }

  saveFriendship(row: FriendshipRow): Promise<void> {
    this.friendships.set(this.fkey(row.requester, row.addressee), row);
    return Promise.resolve();
  }

  deleteFriendship(a: string, b: string): Promise<void> {
    this.friendships.delete(this.fkey(a, b));
    return Promise.resolve();
  }

  listFriendships(userId: string): Promise<FriendshipRow[]> {
    return Promise.resolve(
      [...this.friendships.values()].filter(
        (f) => f.requester === userId || f.addressee === userId,
      ),
    );
  }

  saveMeetup(row: MeetupRow): Promise<void> {
    this.meetups.set(row.id, row);
    return Promise.resolve();
  }

  getMeetup(id: string): Promise<MeetupRow | null> {
    return Promise.resolve(this.meetups.get(id) ?? null);
  }

  listMeetups(userId: string): Promise<MeetupRow[]> {
    return Promise.resolve(
      [...this.meetups.values()]
        .filter((m) => m.proposer === userId || m.invitee === userId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    );
  }

  deleteAllUserData(userId: string): Promise<void> {
    this.profiles.delete(userId);
    this.schedules.delete(userId);
    this.overrides.delete(userId);
    this.avatars.delete(userId);
    this.subs.delete(userId);
    this.reads.delete(userId);
    this.tracked.delete(userId);
    this.todos.delete(userId);
    this.reminders.delete(userId);
    this.focus.delete(userId);
    this.examPlans.delete(userId);
    this.chats.delete(userId);
    return Promise.resolve();
  }
}
