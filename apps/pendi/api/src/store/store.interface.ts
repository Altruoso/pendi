import type { OnboardingProfile, PlanHistoryEntry } from '@pendi/types';

/**
 * App-domain persistence: profiles + plan history, keyed by the Better Auth user
 * id. Implemented by SurrealDB (real) and an in-memory fallback. Accounts/sessions
 * are owned by Better Auth, not this store.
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

  addHistory(userId: string, entries: PlanHistoryEntry[]): Promise<void>;
  getHistory(userId: string): Promise<PlanHistoryEntry[]>;
}
