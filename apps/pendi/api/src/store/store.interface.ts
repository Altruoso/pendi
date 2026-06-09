import type { OnboardingProfile, PlanHistoryEntry } from '@pendi/types';

/** A user record as stored (includes the password hash; never returned raw). */
export interface StoredUser {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
}

/**
 * Persistence strategy for accounts, profiles, and plan history. Implemented by
 * an in-memory store (dev/CI/fallback) and a SurrealDB store (real persistence).
 */
export interface Store {
  /** Connect / prepare. Throws if a configured backend is unreachable. */
  init(): Promise<void>;
  /** Release resources (close connections). */
  close?(): Promise<void>;
  /** A short label for logs ("surrealdb" | "in-memory"). */
  readonly kind: string;

  createUser(user: StoredUser): Promise<StoredUser>;
  getUserByEmail(email: string): Promise<StoredUser | null>;
  getUserById(id: string): Promise<StoredUser | null>;

  getProfile(userId: string): Promise<OnboardingProfile | null>;
  saveProfile(
    userId: string,
    profile: OnboardingProfile,
  ): Promise<OnboardingProfile>;

  addHistory(userId: string, entries: PlanHistoryEntry[]): Promise<void>;
  getHistory(userId: string): Promise<PlanHistoryEntry[]>;
}
