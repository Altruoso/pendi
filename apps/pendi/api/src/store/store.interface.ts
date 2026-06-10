import type {
  OnboardingProfile,
  ScheduleVersion,
  DayOverride,
  Feed,
  FeedItem,
  FeedSubscription,
  TrackedMedia,
  MediaRelease,
} from '@pendi/types';

/** Options for listing reader items. */
export interface FeedItemQuery {
  limit?: number;
  unreadOnly?: boolean;
  /** Only items from this feed. */
  feedId?: string;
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

  /** Erase ALL app data for a user (profile, schedules, overrides, avatar) —
   *  used on account deletion. The Better Auth account/sessions are removed
   *  separately by Better Auth itself. */
  deleteAllUserData(userId: string): Promise<void>;
}
