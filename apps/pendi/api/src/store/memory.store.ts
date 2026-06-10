import type {
  OnboardingProfile,
  ScheduleVersion,
  DayOverride,
} from '@pendi/types';
import type { AvatarData, Store } from './store.interface';

/** In-memory store — for tests/CI and as a fallback when no DB is configured. */
export class MemoryStore implements Store {
  readonly kind = 'in-memory';
  readonly avatarsEnabled = true;

  private readonly profiles = new Map<string, OnboardingProfile>();
  private readonly schedules = new Map<string, ScheduleVersion[]>();
  // userId → (`${date}:${uid}` → override)
  private readonly overrides = new Map<string, Map<string, DayOverride>>();
  private readonly avatars = new Map<string, AvatarData>();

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

  appendSchedule(userId: string, version: ScheduleVersion): Promise<void> {
    const list = this.schedules.get(userId) ?? [];
    list.push(version);
    this.schedules.set(userId, list);
    return Promise.resolve();
  }

  getSchedules(userId: string): Promise<ScheduleVersion[]> {
    return Promise.resolve(this.schedules.get(userId) ?? []);
  }

  clearSchedules(userId: string): Promise<void> {
    this.schedules.delete(userId);
    return Promise.resolve();
  }

  saveOverride(userId: string, override: DayOverride): Promise<void> {
    const byKey = this.overrides.get(userId) ?? new Map<string, DayOverride>();
    byKey.set(`${override.date}:${override.uid}`, override); // upsert
    this.overrides.set(userId, byKey);
    return Promise.resolve();
  }

  deleteOverride(userId: string, date: string, uid: string): Promise<void> {
    this.overrides.get(userId)?.delete(`${date}:${uid}`);
    return Promise.resolve();
  }

  clearOverridesFrom(userId: string, fromDate: string): Promise<void> {
    const byKey = this.overrides.get(userId);
    if (byKey) {
      for (const [key, o] of byKey) if (o.date >= fromDate) byKey.delete(key);
    }
    return Promise.resolve();
  }

  getOverrides(userId: string, date: string): Promise<DayOverride[]> {
    const all = [...(this.overrides.get(userId)?.values() ?? [])];
    return Promise.resolve(all.filter((o) => o.date === date));
  }

  getOverridesRange(
    userId: string,
    from: string,
    to: string,
  ): Promise<DayOverride[]> {
    const all = [...(this.overrides.get(userId)?.values() ?? [])];
    return Promise.resolve(all.filter((o) => o.date >= from && o.date <= to));
  }

  putAvatar(userId: string, bytes: Uint8Array, mime: string): Promise<void> {
    this.avatars.set(userId, { bytes, mime });
    return Promise.resolve();
  }

  getAvatar(userId: string): Promise<AvatarData | null> {
    return Promise.resolve(this.avatars.get(userId) ?? null);
  }

  deleteAvatar(userId: string): Promise<void> {
    this.avatars.delete(userId);
    return Promise.resolve();
  }

  deleteAllUserData(userId: string): Promise<void> {
    this.profiles.delete(userId);
    this.schedules.delete(userId);
    this.overrides.delete(userId);
    this.avatars.delete(userId);
    return Promise.resolve();
  }
}
