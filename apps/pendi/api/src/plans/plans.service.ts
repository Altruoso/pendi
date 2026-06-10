import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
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
import { ProfileRepository } from '../profile/profile.repository';
import { OverrideRepository, ScheduleRepository } from './plans.repository';
import { MediaReleaseRepository } from '../media/media.repository';
import { CacheService } from '../cache/cache.service';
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
/** TTL for cached AI copy — long; the input hash already handles correctness. */
const COPY_TTL_SEC = 48 * 3600;

/** The cached slice of a refined plan: just the words Claude wrote. */
interface RefinedCopy {
  intro: string;
  recs: Record<string, string>;
}

@Injectable()
export class PlansService {
  constructor(
    @Inject(PLAN_GENERATOR) private readonly generator: PlanGenerator,
    private readonly weather: WeatherService,
    private readonly profiles: ProfileRepository,
    private readonly schedules: ScheduleRepository,
    private readonly overrides: OverrideRepository,
    private readonly releases: MediaReleaseRepository,
    private readonly cache: CacheService,
  ) {}

  /**
   * Cache key for the AI copy-refinement: hashes exactly the inputs Claude's
   * rewrite consumes (profile + intro + each block's id/kind/title/energy/
   * interest/recommendation). Anything that would change the refined copy —
   * a moved block, new weather substitution, edited goals — changes the hash,
   * so stale entries are simply never hit; no manual invalidation needed.
   */
  private copyKey(
    userId: string,
    date: string,
    plan: GeneratedDayPlan,
    profile: OnboardingProfile,
  ): string {
    const basis = JSON.stringify({
      p: profile,
      i: plan.intro,
      b: plan.blocks.map((b) => [
        b.id,
        b.kind,
        b.title,
        b.energy,
        b.interest ?? '',
        b.recommendation,
      ]),
    });
    const hash = createHash('sha256').update(basis).digest('hex').slice(0, 20);
    return `plan:copy:v1:${userId}:${date}:${hash}`;
  }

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
    const versions = await this.schedules.listByUser(userId);
    if (versions.length === 0) {
      const base = this.baseVersion(profile);
      await this.schedules.append(userId, base);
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
   *
   * The Claude rewrite is the only part that costs credits, so its output is
   * cached by an input hash: regenerating an unchanged day serves the cached
   * copy on top of a freshly computed deterministic plan. Pass `refresh` to
   * explicitly force a new rewrite.
   */
  async generateForDate(
    userId: string,
    date: string,
    opts: {
      profile?: OnboardingProfile;
      refine?: boolean;
      refresh?: boolean;
    } = {},
  ): Promise<GeneratedDayPlan> {
    const profile = opts.profile ?? (await this.profiles.get(userId));
    if (!profile) throw new NotFoundException('No profile yet');
    const weather = await this.weather.forLocationOnDate(
      profile.location,
      date,
    );
    const blocks = await this.resolveBlocks(userId, profile, date);
    const overrides = await this.overrides.byDate(userId, date);
    // Tracked-media releases landing on this date get a suggested watch slot.
    const releases = await this.releases
      .forUser(userId, date, date)
      .catch(() => []);
    const plan = expandSchedule(blocks, profile, date, weather, overrides, {
      releases,
    });
    if (!opts.refine) return plan;
    if (this.generator.kind !== 'claude') {
      return this.generator.refine(plan, profile);
    }

    const key = this.copyKey(userId, date, plan, profile);
    if (!opts.refresh) {
      const cached = await this.cache.getJson<RefinedCopy>(key);
      if (cached) {
        return {
          ...plan,
          intro: cached.intro || plan.intro,
          blocks: plan.blocks.map((b) => ({
            ...b,
            recommendation: cached.recs[b.id] ?? b.recommendation,
          })),
        };
      }
    }
    const refined = await this.generator.refine(plan, profile);
    await this.cache.setJson(
      key,
      {
        intro: refined.intro,
        recs: Object.fromEntries(
          refined.blocks.map((b) => [b.id, b.recommendation]),
        ),
      } satisfies RefinedCopy,
      COPY_TTL_SEC,
    );
    return refined;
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
    await this.overrides.upsert(userId, override);
    return override;
  }

  /** Remove a per-day override (undo a one-time add / revert a this-day change). */
  async removeOverride(
    userId: string,
    date: string,
    uid: string,
  ): Promise<void> {
    await this.overrides.remove(userId, date, uid);
  }

  /** The effective recurring schedule version for a date, or null. */
  async getSchedule(
    userId: string,
    date: string,
  ): Promise<ScheduleVersion | null> {
    const versions = await this.schedules.listByUser(userId);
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
    await this.schedules.append(userId, version);
    return version;
  }

  /**
   * Recreate the standing schedule from the current profile — a full reset.
   * Wipes every schedule version and all upcoming (today-onward) per-day edits,
   * then generates a single fresh base. Past days are untouched.
   */
  async recreate(userId: string): Promise<ScheduleVersion> {
    const profile = await this.profiles.get(userId);
    if (!profile) throw new NotFoundException('No profile to build from');
    await this.schedules.clearByUser(userId);
    await this.overrides.clearFrom(userId, today());
    const base = this.baseVersion(profile);
    await this.schedules.append(userId, base);
    return base;
  }
}
