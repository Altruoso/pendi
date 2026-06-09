import type { OnboardingProfile, PlanHistoryEntry } from '@pendi/types';
import type { Store, StoredUser } from './store.interface';

/** In-memory store — for tests/CI and as a fallback when no DB is configured. */
export class MemoryStore implements Store {
  readonly kind = 'in-memory';

  private readonly usersById = new Map<string, StoredUser>();
  private readonly usersByEmail = new Map<string, StoredUser>();
  private readonly profiles = new Map<string, OnboardingProfile>();
  private readonly history = new Map<string, PlanHistoryEntry[]>();

  init(): Promise<void> {
    return Promise.resolve();
  }

  createUser(user: StoredUser): Promise<StoredUser> {
    this.usersById.set(user.id, user);
    this.usersByEmail.set(user.email.toLowerCase(), user);
    return Promise.resolve(user);
  }

  getUserByEmail(email: string): Promise<StoredUser | null> {
    return Promise.resolve(this.usersByEmail.get(email.toLowerCase()) ?? null);
  }

  getUserById(id: string): Promise<StoredUser | null> {
    return Promise.resolve(this.usersById.get(id) ?? null);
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

  addHistory(userId: string, entries: PlanHistoryEntry[]): Promise<void> {
    if (entries.length) {
      const list = this.history.get(userId) ?? [];
      list.unshift(...entries);
      this.history.set(userId, list.slice(0, 120));
    }
    return Promise.resolve();
  }

  getHistory(userId: string): Promise<PlanHistoryEntry[]> {
    return Promise.resolve(this.history.get(userId) ?? []);
  }
}
