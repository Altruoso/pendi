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

/** Options for listing reader items. */
export interface FeedItemQuery {
  limit?: number;
  unreadOnly?: boolean;
  /** Only items from this feed. */
  feedId?: string;
}

/** A stored friendship row (direction = requester→addressee while pending). */
export interface FriendshipRow {
  requester: string;
  addressee: string;
  status: 'pending' | 'accepted';
  shareByRequester: boolean;
  shareByAddressee: boolean;
  createdAt: string;
}

/** A stored meetup proposal. */
export interface MeetupRow {
  id: string;
  proposer: string;
  invitee: string;
  date: string;
  startLocal: string;
  durationMin: number;
  title: string;
  status: 'pending' | 'accepted' | 'declined';
  createdAt: string;
}

/** Minimal public account info (from the Better Auth `user` table). */
export interface PublicUserRow {
  id: string;
  name: string;
  email: string;
}

/** A stored profile avatar: raw image bytes plus the MIME type to serve it with. */
export interface AvatarData {
  bytes: Uint8Array;
  mime: string;
}

/**
 * App-domain persistence: profiles, the user's append-only **schedule versions**
 * (recurring blocks), and per-day **overrides** (standalone adjustments over the
 * resolved schedule). A day is computed from these — never stored per-day.
 * Accounts/sessions are owned by Better Auth, not this store.
 */
export interface Store {
  /** Connect / prepare. Throws if a configured backend is unreachable. */
  init(): Promise<void>;
  /** Release resources (close connections). */
  close?(): Promise<void>;
  /** A short label for logs ("surrealdb" | "in-memory"). */
  readonly kind: string;

  getProfile(userId: string): Promise<OnboardingProfile | null>;
  saveProfile(
    userId: string,
    profile: OnboardingProfile,
  ): Promise<OnboardingProfile>;

  /** Append a schedule version (immutable; past schedules are never rewritten). */
  appendSchedule(userId: string, version: ScheduleVersion): Promise<void>;
  /** All of the user's schedule versions (for priority/effectivity resolution). */
  getSchedules(userId: string): Promise<ScheduleVersion[]>;
  /** Remove ALL of the user's schedule versions (for a full schedule reset). */
  clearSchedules(userId: string): Promise<void>;

  /** Upsert a per-day override (keyed by user + date + block uid). */
  saveOverride(userId: string, override: DayOverride): Promise<void>;
  /** Remove a per-day override (undo a one-time add / revert a this-day change). */
  deleteOverride(userId: string, date: string, uid: string): Promise<void>;
  /** Remove the user's per-day overrides dated on/after `fromDate` (reset upcoming). */
  clearOverridesFrom(userId: string, fromDate: string): Promise<void>;
  /** Overrides for a single date. */
  getOverrides(userId: string, date: string): Promise<DayOverride[]>;
  /** Overrides across a date range (inclusive) — for calendar export. */
  getOverridesRange(
    userId: string,
    from: string,
    to: string,
  ): Promise<DayOverride[]>;

  /** Whether object storage (avatar bucket) is available on this backend. */
  readonly avatarsEnabled: boolean;
  /** Store/replace the user's avatar image bytes. Throws if avatars unavailable. */
  putAvatar(userId: string, bytes: Uint8Array, mime: string): Promise<void>;
  /** The user's avatar bytes + MIME, or null if none set. */
  getAvatar(userId: string): Promise<AvatarData | null>;
  /** Remove the user's avatar. */
  deleteAvatar(userId: string): Promise<void>;

  // ── Feeds & reader ──────────────────────────────────────────────────────
  /** Create-or-get a feed by URL (URL is the natural key). */
  upsertFeed(feed: Omit<Feed, 'id'> & { id?: string }): Promise<Feed>;
  /** Patch feed metadata (poll bookkeeping: title, lastPolledAt, lastError…). */
  updateFeed(feedId: string, patch: Partial<Omit<Feed, 'id'>>): Promise<void>;
  /** Feeds with at least one subscriber (the poller's work list). */
  listSubscribedFeeds(): Promise<Feed[]>;
  subscribeFeed(userId: string, feedId: string): Promise<void>;
  unsubscribeFeed(userId: string, feedId: string): Promise<void>;
  getSubscriptions(userId: string): Promise<FeedSubscription[]>;
  /** Insert new items (deduped by feed+guid); returns how many were new. */
  insertFeedItems(
    feedId: string,
    items: Omit<FeedItem, 'feedId' | 'feedTitle' | 'read'>[],
  ): Promise<number>;
  /** Reader items across the user's subscriptions, newest first, with read flags. */
  getFeedItems(userId: string, query?: FeedItemQuery): Promise<FeedItem[]>;
  /** Mark items read (`guids`) or everything currently unread (`all`). */
  markItemsRead(userId: string, guids: string[] | 'all'): Promise<void>;

  // ── Tracked media & releases ────────────────────────────────────────────
  trackMedia(
    userId: string,
    item: Omit<TrackedMedia, 'id' | 'addedAt'>,
  ): Promise<TrackedMedia>;
  untrackMedia(userId: string, id: string): Promise<void>;
  getTrackedMedia(userId: string): Promise<TrackedMedia[]>;
  /** Every distinct tracked item across all users (release-sync work list). */
  listAllTrackedMedia(): Promise<TrackedMedia[]>;
  /** Upsert releases (keyed provider+externalId+label). */
  upsertReleases(releases: MediaRelease[]): Promise<void>;
  /** Releases in [from, to] for media THIS user tracks. */
  getReleasesFor(
    userId: string,
    from: string,
    to: string,
  ): Promise<MediaRelease[]>;

  // ── Todos, reminders, focus, exam plans ─────────────────────────────────
  createTodo(userId: string, todo: Omit<Todo, 'id'>): Promise<Todo>;
  updateTodo(
    userId: string,
    id: string,
    patch: Partial<Omit<Todo, 'id'>>,
  ): Promise<Todo | null>;
  deleteTodo(userId: string, id: string): Promise<void>;
  getTodos(userId: string): Promise<Todo[]>;

  createReminder(
    userId: string,
    reminder: Omit<Reminder, 'id'>,
  ): Promise<Reminder>;
  getReminders(userId: string): Promise<Reminder[]>;
  /** Pending reminders due at/before `nowIso`, ACROSS ALL USERS (delivery cron). */
  getDueReminders(
    nowIso: string,
  ): Promise<{ userId: string; reminder: Reminder }[]>;
  updateReminderStatus(
    userId: string,
    id: string,
    status: Reminder['status'],
  ): Promise<void>;

  recordFocusSession(
    userId: string,
    session: Omit<FocusSession, 'id'>,
  ): Promise<FocusSession>;
  /** Sessions whose startedAt falls on `date` (user-local ISO date prefix). */
  getFocusSessions(userId: string, date: string): Promise<FocusSession[]>;

  saveExamPlan(userId: string, plan: ExamPlan): Promise<ExamPlan>;
  getExamPlans(userId: string): Promise<ExamPlan[]>;

  /** The Better Auth account email for delivery, when resolvable. */
  getUserEmail(userId: string): Promise<string | null>;

  // ── Chat history ─────────────────────────────────────────────────────────
  appendChatMessage(
    userId: string,
    msg: Omit<ChatMessage, 'id'>,
  ): Promise<ChatMessage>;
  /** Most recent `limit` messages, oldest→newest. */
  getChatHistory(userId: string, limit?: number): Promise<ChatMessage[]>;
  clearChat(userId: string): Promise<void>;

  // ── Social ───────────────────────────────────────────────────────────────
  findUserByEmail(email: string): Promise<PublicUserRow | null>;
  getUserPublic(userId: string): Promise<PublicUserRow | null>;
  /** The friendship row between two users (either direction), if any. */
  getFriendship(a: string, b: string): Promise<FriendshipRow | null>;
  saveFriendship(row: FriendshipRow): Promise<void>;
  deleteFriendship(a: string, b: string): Promise<void>;
  /** All friendships this user participates in (any status). */
  listFriendships(userId: string): Promise<FriendshipRow[]>;
  saveMeetup(row: MeetupRow): Promise<void>;
  getMeetup(id: string): Promise<MeetupRow | null>;
  /** Meetups this user proposed or received, newest first. */
  listMeetups(userId: string): Promise<MeetupRow[]>;

  /** Erase ALL app data for a user (profile, schedules, overrides, avatar) —
   *  used on account deletion. The Better Auth account/sessions are removed
   *  separately by Better Auth itself. */
  deleteAllUserData(userId: string): Promise<void>;
}
