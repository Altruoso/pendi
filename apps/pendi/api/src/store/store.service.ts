import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
import { MemoryStore } from './memory.store';
import { SurrealStore } from './surreal.store';

/**
 * Facade over the persistence strategy. Uses **SurrealDB when `SURREALDB_URL` is
 * configured and reachable**; otherwise falls back to an in-memory store (so dev/
 * CI still work). All controllers depend on this; the backing store is swappable.
 */
@Injectable()
export class StoreService implements Store, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StoreService.name);
  private impl: Store = new MemoryStore();

  constructor(private readonly config: ConfigService) {}

  get kind(): string {
    return this.impl.kind;
  }

  async onModuleInit(): Promise<void> {
    const url = this.config.get<string>('SURREALDB_URL');
    if (url) {
      const surreal = new SurrealStore({
        url,
        namespace: this.config.get<string>('SURREALDB_NAMESPACE') ?? 'pendi',
        database: this.config.get<string>('SURREALDB_DATABASE') ?? 'pendi',
        username: this.config.get<string>('SURREALDB_USER') ?? 'root',
        password: this.config.get<string>('SURREALDB_PASS') ?? 'root',
      });
      try {
        await surreal.init();
        this.impl = surreal;
        this.logger.log(`Persistence: SurrealDB (${url}).`);
        return;
      } catch (err) {
        this.logger.error(
          `SurrealDB unreachable (${(err as Error).message}) — falling back to in-memory store. Data will NOT persist.`,
        );
      }
    } else {
      this.logger.warn('SURREALDB_URL not set — using in-memory store.');
    }
    await this.impl.init();
  }

  async onModuleDestroy(): Promise<void> {
    await this.impl.close?.();
  }

  init(): Promise<void> {
    return this.impl.init();
  }
  getProfile(userId: string): Promise<OnboardingProfile | null> {
    return this.impl.getProfile(userId);
  }
  saveProfile(
    userId: string,
    profile: OnboardingProfile,
  ): Promise<OnboardingProfile> {
    return this.impl.saveProfile(userId, profile);
  }
  appendSchedule(userId: string, version: ScheduleVersion): Promise<void> {
    return this.impl.appendSchedule(userId, version);
  }
  getSchedules(userId: string): Promise<ScheduleVersion[]> {
    return this.impl.getSchedules(userId);
  }
  clearSchedules(userId: string): Promise<void> {
    return this.impl.clearSchedules(userId);
  }
  saveOverride(userId: string, override: DayOverride): Promise<void> {
    return this.impl.saveOverride(userId, override);
  }
  deleteOverride(userId: string, date: string, uid: string): Promise<void> {
    return this.impl.deleteOverride(userId, date, uid);
  }
  clearOverridesFrom(userId: string, fromDate: string): Promise<void> {
    return this.impl.clearOverridesFrom(userId, fromDate);
  }
  getOverrides(userId: string, date: string): Promise<DayOverride[]> {
    return this.impl.getOverrides(userId, date);
  }
  getOverridesRange(
    userId: string,
    from: string,
    to: string,
  ): Promise<DayOverride[]> {
    return this.impl.getOverridesRange(userId, from, to);
  }
  get avatarsEnabled(): boolean {
    return this.impl.avatarsEnabled;
  }
  putAvatar(userId: string, bytes: Uint8Array, mime: string): Promise<void> {
    return this.impl.putAvatar(userId, bytes, mime);
  }
  getAvatar(userId: string): Promise<AvatarData | null> {
    return this.impl.getAvatar(userId);
  }
  deleteAvatar(userId: string): Promise<void> {
    return this.impl.deleteAvatar(userId);
  }
  deleteAllUserData(userId: string): Promise<void> {
    return this.impl.deleteAllUserData(userId);
  }

  // ── Feeds & reader ───────────────────────────────────────────────────────
  upsertFeed(feed: Omit<Feed, 'id'> & { id?: string }): Promise<Feed> {
    return this.impl.upsertFeed(feed);
  }
  updateFeed(feedId: string, patch: Partial<Omit<Feed, 'id'>>): Promise<void> {
    return this.impl.updateFeed(feedId, patch);
  }
  listSubscribedFeeds(): Promise<Feed[]> {
    return this.impl.listSubscribedFeeds();
  }
  subscribeFeed(userId: string, feedId: string): Promise<void> {
    return this.impl.subscribeFeed(userId, feedId);
  }
  unsubscribeFeed(userId: string, feedId: string): Promise<void> {
    return this.impl.unsubscribeFeed(userId, feedId);
  }
  getSubscriptions(userId: string): Promise<FeedSubscription[]> {
    return this.impl.getSubscriptions(userId);
  }
  insertFeedItems(
    feedId: string,
    items: Omit<FeedItem, 'feedId' | 'feedTitle' | 'read'>[],
  ): Promise<number> {
    return this.impl.insertFeedItems(feedId, items);
  }
  getFeedItems(userId: string, query?: FeedItemQuery): Promise<FeedItem[]> {
    return this.impl.getFeedItems(userId, query);
  }
  markItemsRead(userId: string, guids: string[] | 'all'): Promise<void> {
    return this.impl.markItemsRead(userId, guids);
  }

  // ── Tracked media & releases ─────────────────────────────────────────────
  trackMedia(
    userId: string,
    item: Omit<TrackedMedia, 'id' | 'addedAt'>,
  ): Promise<TrackedMedia> {
    return this.impl.trackMedia(userId, item);
  }
  untrackMedia(userId: string, id: string): Promise<void> {
    return this.impl.untrackMedia(userId, id);
  }
  getTrackedMedia(userId: string): Promise<TrackedMedia[]> {
    return this.impl.getTrackedMedia(userId);
  }
  listAllTrackedMedia(): Promise<TrackedMedia[]> {
    return this.impl.listAllTrackedMedia();
  }
  upsertReleases(releases: MediaRelease[]): Promise<void> {
    return this.impl.upsertReleases(releases);
  }
  getReleasesFor(
    userId: string,
    from: string,
    to: string,
  ): Promise<MediaRelease[]> {
    return this.impl.getReleasesFor(userId, from, to);
  }

  // ── Todos, reminders, focus, exam plans ──────────────────────────────────
  createTodo(userId: string, todo: Omit<Todo, 'id'>): Promise<Todo> {
    return this.impl.createTodo(userId, todo);
  }
  updateTodo(
    userId: string,
    id: string,
    patch: Partial<Omit<Todo, 'id'>>,
  ): Promise<Todo | null> {
    return this.impl.updateTodo(userId, id, patch);
  }
  deleteTodo(userId: string, id: string): Promise<void> {
    return this.impl.deleteTodo(userId, id);
  }
  getTodos(userId: string): Promise<Todo[]> {
    return this.impl.getTodos(userId);
  }
  createReminder(
    userId: string,
    reminder: Omit<Reminder, 'id'>,
  ): Promise<Reminder> {
    return this.impl.createReminder(userId, reminder);
  }
  getReminders(userId: string): Promise<Reminder[]> {
    return this.impl.getReminders(userId);
  }
  getDueReminders(
    nowIso: string,
  ): Promise<{ userId: string; reminder: Reminder }[]> {
    return this.impl.getDueReminders(nowIso);
  }
  updateReminderStatus(
    userId: string,
    id: string,
    status: Reminder['status'],
  ): Promise<void> {
    return this.impl.updateReminderStatus(userId, id, status);
  }
  recordFocusSession(
    userId: string,
    session: Omit<FocusSession, 'id'>,
  ): Promise<FocusSession> {
    return this.impl.recordFocusSession(userId, session);
  }
  getFocusSessions(userId: string, date: string): Promise<FocusSession[]> {
    return this.impl.getFocusSessions(userId, date);
  }
  saveExamPlan(userId: string, plan: ExamPlan): Promise<ExamPlan> {
    return this.impl.saveExamPlan(userId, plan);
  }
  getExamPlans(userId: string): Promise<ExamPlan[]> {
    return this.impl.getExamPlans(userId);
  }
  getUserEmail(userId: string): Promise<string | null> {
    return this.impl.getUserEmail(userId);
  }

  // ── Chat history ──────────────────────────────────────────────────────────
  appendChatMessage(
    userId: string,
    msg: Omit<ChatMessage, 'id'>,
  ): Promise<ChatMessage> {
    return this.impl.appendChatMessage(userId, msg);
  }
  getChatHistory(userId: string, limit?: number): Promise<ChatMessage[]> {
    return this.impl.getChatHistory(userId, limit);
  }
  clearChat(userId: string): Promise<void> {
    return this.impl.clearChat(userId);
  }

  // ── Social ────────────────────────────────────────────────────────────────
  findUserByEmail(email: string): Promise<PublicUserRow | null> {
    return this.impl.findUserByEmail(email);
  }
  getUserPublic(userId: string): Promise<PublicUserRow | null> {
    return this.impl.getUserPublic(userId);
  }
  getFriendship(a: string, b: string): Promise<FriendshipRow | null> {
    return this.impl.getFriendship(a, b);
  }
  saveFriendship(row: FriendshipRow): Promise<void> {
    return this.impl.saveFriendship(row);
  }
  deleteFriendship(a: string, b: string): Promise<void> {
    return this.impl.deleteFriendship(a, b);
  }
  listFriendships(userId: string): Promise<FriendshipRow[]> {
    return this.impl.listFriendships(userId);
  }
  saveMeetup(row: MeetupRow): Promise<void> {
    return this.impl.saveMeetup(row);
  }
  getMeetup(id: string): Promise<MeetupRow | null> {
    return this.impl.getMeetup(id);
  }
  listMeetups(userId: string): Promise<MeetupRow[]> {
    return this.impl.listMeetups(userId);
  }
}
