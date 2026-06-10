import type { OnboardingProfile } from '@pendi/types';

/** A stored day: the plan serialized as an iCalendar (`.ics`) document. */
export interface StoredDay {
  /** ISO date (YYYY-MM-DD). */
  date: string;
  /** The day's events as a VCALENDAR document. */
  ics: string;
}

/**
 * App-domain persistence: profiles + the day plans (stored as ICS, one document
 * per day). Implemented by SurrealDB (real) and an in-memory fallback.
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

  /** Upsert a day's plan as an ICS document (one row per user+date). */
  saveDay(userId: string, date: string, ics: string): Promise<void>;
  /** A single day's ICS, or null if none stored (point lookup). */
  getDay(userId: string, date: string): Promise<string | null>;
  /** Recent days, newest first — for cadence and calendar export. */
  getRecentDays(userId: string, limit?: number): Promise<StoredDay[]>;
}
