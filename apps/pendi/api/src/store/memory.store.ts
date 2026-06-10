import type { OnboardingProfile } from '@pendi/types';
import type { Store, StoredDay } from './store.interface';

/** In-memory store — for tests/CI and as a fallback when no DB is configured. */
export class MemoryStore implements Store {
  readonly kind = 'in-memory';

  private readonly profiles = new Map<string, OnboardingProfile>();
  // userId → (date → ics)
  private readonly days = new Map<string, Map<string, string>>();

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

  saveDay(userId: string, date: string, ics: string): Promise<void> {
    const byDate = this.days.get(userId) ?? new Map<string, string>();
    byDate.set(date, ics); // upsert — one entry per date
    this.days.set(userId, byDate);
    return Promise.resolve();
  }

  getDay(userId: string, date: string): Promise<string | null> {
    return Promise.resolve(this.days.get(userId)?.get(date) ?? null);
  }

  getRecentDays(userId: string, limit = 90): Promise<StoredDay[]> {
    const byDate = this.days.get(userId);
    if (!byDate) return Promise.resolve([]);
    const out = [...byDate.entries()]
      .map(([date, ics]) => ({ date, ics }))
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .slice(0, limit);
    return Promise.resolve(out);
  }
}
