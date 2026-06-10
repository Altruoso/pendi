import type {
  OnboardingProfile,
  ScheduleVersion,
  DayOverride,
} from '@pendi/types';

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

  /** Erase ALL app data for a user (profile, schedules, overrides, avatar) —
   *  used on account deletion. The Better Auth account/sessions are removed
   *  separately by Better Auth itself. */
  deleteAllUserData(userId: string): Promise<void>;
}
