import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type {
  GeneratedDayPlan,
  OnboardingProfile,
  SaveOverrideRequest,
  ScheduleUpdateRequest,
  ScheduleVersion,
  DayOverride,
} from '@pendi/types';
import {
  buildBaseSchedule,
  resolveSchedule,
  expandSchedule,
} from '@pendi/engine';
import { WeatherService } from '../weather/weather.service';
import { StoreService } from '../store/store.service';
import { PLAN_GENERATOR, type PlanGenerator } from './plan-generator';

export const today = (): string => new Date().toISOString().slice(0, 10);
export const addDays = (iso: string, n: number): string =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000)
    .toISOString()
    .slice(0, 10);

/**
 * The one place day plans are generated and schedules/overrides are mutated.
 * The REST controller, the chat tools, the social meetup flow, and the exam
 * flow all go through these methods so behavior never forks per entry point.
 */
@Injectable()
export class PlansService {
  constructor(
    @Inject(PLAN_GENERATOR) private readonly generator: PlanGenerator,
    private readonly weather: WeatherService,
    private readonly store: StoreService,
  ) {}

  /** A base schedule version from the profile (priority 0, effective from today). */
  baseVersion(profile: OnboardingProfile): ScheduleVersion {
    return {
      id: randomUUID(),
      priority: 0,
      validFrom: today(),
      validUntil: null,
      blocks: buildBaseSchedule(profile),
      source: 'profile',
      createdAt: new Date().toISOString(),
    };
  }

  /** Resolve the blocks effective on `date`, persisting a base version on first use. */
  async resolveBlocks(
    userId: string,
    profile: OnboardingProfile,
    date: string,
  ) {
    const versions = await this.store.getSchedules(userId);
    if (versions.length === 0) {
      const base = this.baseVersion(profile);
      await this.store.appendSchedule(userId, base);
      versions.push(base);
    }
    const resolved = resolveSchedule(versions, date);
    return resolved ? resolved.blocks : buildBaseSchedule(profile);
  }

  /**
   * Resolve + expand one day (schedule + overrides → blocks + energy curve).
   * `refine` runs the copy generator (Claude when configured); skip it for
   * internal consumers (chat tools, free/busy intersection) that only need
   * the deterministic structure.
   */
  async generateForDate(
    userId: string,
    date: string,
    opts: { profile?: OnboardingProfile; refine?: boolean } = {},
  ): Promise<GeneratedDayPlan> {
    const profile = opts.profile ?? (await this.store.getProfile(userId));
    if (!profile) throw new NotFoundException('No profile yet');
    const weather = await this.weather.forLocationOnDate(
      profile.location,
      date,
    );
    const blocks = await this.resolveBlocks(userId, profile, date);
    const overrides = await this.store.getOverrides(userId, date);
    // Tracked-media releases landing on this date get a suggested watch slot.
    const releases = await this.store
      .getReleasesFor(userId, date, date)
      .catch(() => []);
    const plan = expandSchedule(blocks, profile, date, weather, overrides, {
      releases,
    });
    return opts.refine ? this.generator.refine(plan, profile) : plan;
  }

  /** Upsert a per-day adjustment (move/skip/add/outcome) over the schedule. */
  async applyOverride(
    userId: string,
    req: SaveOverrideRequest,
    source: 'user' | 'llm' = 'user',
  ): Promise<DayOverride> {
    const override: DayOverride = {
      id: `${req.date}:${req.uid}`,
      ...req,
      source,
      createdAt: new Date().toISOString(),
    };
    await this.store.saveOverride(userId, override);
    return override;
  }

  /** Remove a per-day override (undo a one-time add / revert a this-day change). */
  async removeOverride(
    userId: string,
    date: string,
    uid: string,
  ): Promise<void> {
    await this.store.deleteOverride(userId, date, uid);
  }

  /** The effective recurring schedule version for a date, or null. */
  async getSchedule(
    userId: string,
    date: string,
  ): Promise<ScheduleVersion | null> {
    const versions = await this.store.getSchedules(userId);
    return resolveSchedule(versions, date);
  }

  /** Append a schedule version (append-only; temporary = higher priority + range). */
  async appendVersion(
    userId: string,
    req: ScheduleUpdateRequest,
  ): Promise<ScheduleVersion> {
    const version: ScheduleVersion = {
      id: randomUUID(),
      priority: req.priority ?? 0,
      validFrom: req.validFrom ?? today(),
      validUntil: req.validUntil ?? null,
      blocks: req.blocks,
      source: req.source,
      createdAt: new Date().toISOString(),
    };
    await this.store.appendSchedule(userId, version);
    return version;
  }

  /**
   * Recreate the standing schedule from the current profile — a full reset.
   * Wipes every schedule version and all upcoming (today-onward) per-day edits,
   * then generates a single fresh base. Past days are untouched.
   */
  async recreate(userId: string): Promise<ScheduleVersion> {
    const profile = await this.store.getProfile(userId);
    if (!profile) throw new NotFoundException('No profile to build from');
    await this.store.clearSchedules(userId);
    await this.store.clearOverridesFrom(userId, today());
    const base = this.baseVersion(profile);
    await this.store.appendSchedule(userId, base);
    return base;
  }
}
