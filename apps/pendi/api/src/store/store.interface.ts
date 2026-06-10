import type {
  OnboardingProfile,
  ScheduleVersion,
  DayOverride,
} from '@pendi/types';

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

  /** Upsert a per-day override (keyed by user + date + block uid). */
  saveOverride(userId: string, override: DayOverride): Promise<void>;
  /** Remove a per-day override (undo a one-time add / revert a this-day change). */
  deleteOverride(userId: string, date: string, uid: string): Promise<void>;
  /** Overrides for a single date. */
  getOverrides(userId: string, date: string): Promise<DayOverride[]>;
  /** Overrides across a date range (inclusive) — for calendar export. */
  getOverridesRange(
    userId: string,
    from: string,
    to: string,
  ): Promise<DayOverride[]>;
}
