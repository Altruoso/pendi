import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type {
  BalanceDay,
  CalendarSource,
  CycleActuals,
  GeneratedDayPlan,
  HealthSnapshot,
  OnboardingProfile,
  PlanConflict,
  PlanConflictDecision,
  Project,
  ProjectStep,
  Pursuit,
  LogCycleActualsRequest,
  SaveOverrideRequest,
  ScheduleUpdateRequest,
  ScheduleVersion,
  DayOverride,
  ExternalEvent,
} from '@pendi/types';
import {
  blockSlug,
  buildBaseSchedule,
  computeProjectAllocation,
  externalEventAnchors,
  isExternalEventUid,
  resolveSchedule,
  expandSchedule,
  effectiveAssignee,
  sortSteps,
  wakeOverrideOf,
} from '@pendi/engine';
import type { ExternalEventAnchors } from '@pendi/engine';
import type { ProjectAllocation, ProjectMember } from '@pendi/types';
import { essentialsToBreaks } from '@pendi/types';
import { WeatherService } from '../weather/weather.service';
import { ProfileRepository } from '../profile/profile.repository';
import {
  CycleLogRepository,
  DayCopyRepository,
  CalendarSourceRepository,
  ExternalEventRepository,
  HealthSnapshotRepository,
  ProjectRepository,
  ProjectStepRepository,
  ProjectMemberRepository,
  PlanConflictDecisionRepository,
  PursuitRepository,
  type DayCopy,
} from '@pendi/data';
import { OverrideRepository, ScheduleRepository } from './plans.repository';
import { MediaReleaseRepository } from '../media/media.repository';
import { CacheService } from '../cache/cache.service';
import { EntitlementService } from '@pendi/billing';
import { AvailabilityNotifierService } from './availability-notifier.service';
import { PlanChangeNotifier } from './plan-change.notifier';
import { PLAN_GENERATOR, type PlanGenerator } from './plan-generator';
import {
  healthContextFor,
  pursuitContextFor,
  today,
  todayInTz,
  addDays,
} from '@pendi/engine';

// Owned by @pendi/engine; re-exported so the API's import sites (controller,
// pursuits, social) keep resolving them from here.
export { today, addDays };

/**
 * The one place day plans are generated and schedules/overrides are mutated —
 * REST controller, chat tools, meetups and exams all come through here, so
 * behaviour never forks per entry point. Model: docs/SCHEDULING.md.
 */
/** Long, because the input hash already handles correctness. */
const COPY_TTL_SEC = 48 * 3600;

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
    private readonly healthSnapshots: HealthSnapshotRepository,
    private readonly dayCopies: DayCopyRepository,
    private readonly pursuits: PursuitRepository,
    private readonly projects: ProjectRepository,
    private readonly projectSteps: ProjectStepRepository,
    private readonly projectMembers: ProjectMemberRepository,
    private readonly cycleLogs: CycleLogRepository,
    private readonly externalEvents: ExternalEventRepository,
    private readonly calendarSources: CalendarSourceRepository,
    private readonly cache: CacheService,
    private readonly availabilityNotifier: AvailabilityNotifierService,
    private readonly planChanges: PlanChangeNotifier,
    private readonly ent: EntitlementService,
    // APPENDED, not slotted in where it would read better:
    // `plans.service.overrides.spec.ts` constructs this service positionally, so
    // a parameter inserted in the middle silently re-aims every dependency that
    // test pins by index.
    private readonly conflictDecisions: PlanConflictDecisionRepository,
  ) {}

  /** Hashes exactly the inputs the rewrite consumes, so anything that would
   *  change the copy changes the key and stale entries are never hit — there is
   *  no invalidation path to keep correct. */
  private copyKey(
    userId: string,
    date: string,
    plan: GeneratedDayPlan,
    profile: OnboardingProfile,
    health?: HealthSnapshot,
    pursuits?: Pursuit[],
  ): string {
    const basis = JSON.stringify({
      p: profile,
      // The compact views the model sees, not the raw records: stable across
      // same-day refreshes, so an unchanged morning still hits the cache.
      h: healthContextFor(health),
      pc: pursuitContextFor(pursuits ?? [], date),
      q: plan.quota ?? null,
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

  /** Persists a base version on first use. */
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
   * The calendars the user has switched ON, as `id → user-given name`. Two jobs
   * in ONE read because they must agree: the keys gate which sources shape the
   * day, the values carry the user's own label through to the block, and
   * deriving them apart is how a name ends up on a source the gate dropped.
   *
   * A read failure yields an empty map: a broken calendar read may cost the day
   * its meetings, never quietly reinstate a calendar the user turned off.
   */
  private async enabledCalendarSources(
    userId: string,
  ): Promise<Map<string, string>> {
    const sources = await this.calendarSources
      .listByUser(userId)
      .catch(() => [] as CalendarSource[]);
    return new Map(
      sources
        .filter((s) => s.enabled !== false)
        .map((s) => [s.id, s.name] as const),
    );
  }

  /**
   * Resolve + expand one day — docs/SCHEDULING.md § "Resolving a day". `refine`
   * runs the copy generator on top; internal consumers (chat tools, free/busy
   * intersection) skip it and take the deterministic structure alone.
   */
  async generateForDate(
    userId: string,
    date: string,
    opts: {
      profile?: OnboardingProfile;
      refine?: boolean;
      refresh?: boolean;
      /** Device-health summary; falls back to the user's synced snapshot. */
      health?: HealthSnapshot;
      /** Client-local "now" (minutes since midnight), only for the current
       *  day — keeps regenerated suggestions out of the past. */
      nowMin?: number;
    } = {},
  ): Promise<GeneratedDayPlan> {
    const profile = opts.profile ?? (await this.profiles.get(userId));
    if (!profile) throw new NotFoundException('No profile yet');
    // No snapshot on the request (web, chat) → the one the native app last
    // synced. The engine's same-day gate makes a stale snapshot inert.
    const health =
      opts.health ??
      (await this.healthSnapshots.get(userId).catch(() => null)) ??
      undefined;
    // A pull-to-refresh refetches live weather too, not just the copy, so a
    // now-clearing sky updates on demand.
    const weather = await this.weather.forLocationOnDate(
      profile.location,
      date,
      { refresh: opts.refresh },
    );
    const blocks = await this.resolveBlocks(userId, profile, date);
    const overrides = await this.overrides.byDate(userId, date);
    // Imported events are this day's FIXED ANCHORS (docs/SCHEDULING.md), riding
    // in as IN-MEMORY `add` overrides that are never written back: persisting
    // them would feed the outbound .ics and echo every imported event straight
    // back out of Pendi. Best-effort — a calendar read must not break the day.
    //
    // `externalEventAnchors` and not the thinner `externalEventOverrides`: the
    // latter throws away `notes`, so the per-day import ceiling bites in silence
    // and a person whose afternoon is missing is owed the sentence saying why.
    const external = await this.externalEvents
      .byUserAndDate(userId, date)
      .then(async (events) => {
        const sourceNames = await this.enabledCalendarSources(userId);
        return externalEventAnchors(events, {
          mergedPairs: await this.mergedConflictKeys(userId),
          excludedUids: new Set(
            overrides.filter((o) => o.op === 'exclude').map((o) => o.uid),
          ),
          enabledSourceIds: new Set(sourceNames.keys()),
          sourceNames,
        });
      })
      .catch(() => ({ overrides: [], notes: [] }) as ExternalEventAnchors);
    const dayOverrides = external.overrides.length
      ? [...overrides, ...external.overrides]
      : overrides;
    // Tomorrow's explicit wake (if any) lets tonight's bedtime back-plan.
    const nextWakeOverride = wakeOverrideOf(
      await this.overrides.byDate(userId, addDays(date, 1)).catch(() => []),
    );
    // Yesterday through tomorrow; the engine picks each release's day.
    const releases = await this.releases
      .forUser(userId, addDays(date, -1), addDays(date, 1))
      .catch(() => []);
    // docs/GOALS.md — a near-finish pursuit may earn a suggested evening session.
    const pursuits = await this.pursuits.listByUser(userId).catch(() => []);
    // docs/PROJECTS.md — a deadline-driven project may claim the day's focus
    // session, ahead of pursuit leisure.
    const owned = (
      await this.projects.listByUser(userId).catch(() => [] as Project[])
    ).filter((p) => p.status === 'active');
    const ownedIds = new Set(owned.map((p) => p.id));
    const projects: Project[] = [...owned];
    const projectSteps: Record<string, ProjectStep[]> = {};
    for (const p of owned) projectSteps[p.id] = [];
    if (owned.length) {
      const steps = await this.projectSteps
        .listByUser(userId)
        .catch(() => [] as ProjectStep[]);
      for (const s of steps) projectSteps[s.projectId]?.push(s);
    }
    // Projects shared WITH me, resolved through the owner's scope. The full step
    // chain rides along so blocking stays honest.
    try {
      const rows = (await this.projectMembers.listByUser(userId)).filter(
        (r) => r.status !== 'invited' && !ownedIds.has(r.project),
      );
      for (const row of rows) {
        const roster = await this.projectMembers.listByProject(row.project);
        const ownerId = roster.find((r) => r.role === 'owner')?.user;
        if (!ownerId || ownerId === userId) continue;
        const project = await this.projects.get(ownerId, row.project);
        if (!project || project.status !== 'active') continue;
        projects.push(project);
        projectSteps[project.id] = await this.projectSteps.listByProject(
          ownerId,
          project.id,
        );
      }
    } catch {
      /* shared projects are best-effort — the owned day never breaks */
    }
    // Whose step lands on MY day (docs/PROJECTS.md): an accepted assignment to
    // me always; a proposed hand-off is nobody's until consented; unassigned
    // stays on the owner's day.
    const myProjectStep = (s: ProjectStep) => {
      const a = effectiveAssignee(s);
      return a == null ? ownedIds.has(s.projectId) : a === userId;
    };
    // The USER's local today, not UTC: the plan's `date` arrives client-local,
    // so a UTC anchor would blank the real today every evening west of UTC.
    const projectsRefDate = todayInTz(profile.location?.timezone);
    // Group projects run member-PARALLEL, off the same per-member walk the
    // project timeline draws, so the two surfaces cannot disagree.
    const projectAllocWindows: Record<
      string,
      NonNullable<ProjectAllocation['windows']>
    > = {};
    for (const p of projects) {
      try {
        const rows = (await this.projectMembers.listByProject(p.id)).filter(
          (r) => r.status !== 'invited',
        );
        if (rows.length < 2) continue;
        const roster: ProjectMember[] = rows.map((r) => ({
          user: { id: r.user, name: '', email: '' },
          role: r.role,
          dailyCapacityMin: r.dailyCapacityMin ?? 60,
          workingDays: r.workingDays,
          timeOff: r.timeOff ?? [],
          skills: r.skills ?? [],
          status: r.status ?? 'member',
        }));
        const windows = computeProjectAllocation(
          p,
          sortSteps(projectSteps[p.id] ?? []),
          roster,
          projectsRefDate,
        ).windows;
        if (windows) projectAllocWindows[p.id] = windows;
      } catch {
        /* member-parallel windows are best-effort; the fill always stands */
      }
    }
    // Reality over allotment, so a logged social day isn't nudged "under".
    const actuals = (
      await this.cycleLogs.byRange(userId, date, date).catch(() => [])
    ).find((a) => a.date === date);
    const plan = expandSchedule(blocks, profile, date, weather, dayOverrides, {
      releases,
      health,
      nextWakeOverride,
      pursuits,
      projects,
      projectSteps,
      myProjectStep,
      projectsRefDate,
      projectAllocWindows,
      actuals,
      // A duplicate the user settled as "two different meetings" must stop
      // hiding the double-booking underneath it.
      distinctPairs: (await this.conflictKeys(userId)).distinct,
      nowMin: opts.nowMin,
      // The engine cannot derive these: a dropped event never became an
      // override, so by expansion time it has left no trace.
      externalNotes: external.notes,
    });

    const surfaced = await this.hideSettledConflicts(userId, plan);

    return this.resolveCopy({
      userId,
      date,
      plan: surfaced,
      profile,
      health,
      pursuits,
      // Only a NEW rewrite is withheld from an unentitled or over-budget user:
      // the deterministic plan above is untouched and saved warm copy still
      // shows, so nobody can loop `refresh: true` for free, unmetered rewrites.
      refine: (opts.refine ?? false) && (await this.aiRefineAllowed(userId)),
      refresh: opts.refresh,
    });
  }

  /** Fed to the IMPORTER so the pair actually folds into one anchor —
   *  suppressing the question without folding would leave the day showing two
   *  blocks after the user said there was one. */
  private async mergedConflictKeys(userId: string): Promise<Set<string>> {
    return (await this.conflictKeys(userId)).merged;
  }

  /**
   * `merged` folds a pair into one anchor; `distinct` stops a settled duplicate
   * question from suppressing the double-booking underneath it. Fails open to
   * empty sets — an unfolded duplicate or a re-asked question is a nuisance,
   * while a read error hiding a real clash is a missed appointment.
   */
  private async conflictKeys(
    userId: string,
  ): Promise<{ merged: Set<string>; distinct: Set<string> }> {
    const answered = await this.conflictDecisions
      .byUser(userId)
      .catch(() => [] as PlanConflictDecision[]);
    const of = (r: PlanConflictDecision['resolution']) =>
      new Set(answered.filter((d) => d.resolution === r).map((d) => d.key));
    return { merged: of('merged'), distinct: of('distinct') };
  }

  /**
   * Drop the clashes this user has already answered. Here and not in the engine:
   * the conflict pass is a pure function of the day's blocks, so pushing standing
   * answers down would make every caller of `expandSchedule` carry a decision set
   * to get a correct day out. It touches `blocks` never — only what still gets
   * asked. `undefined` in stays `undefined` out, because absent means "the pass
   * did not run", not "no conflicts" (docs/SCHEDULING.md).
   */
  private async hideSettledConflicts(
    userId: string,
    plan: GeneratedDayPlan,
  ): Promise<GeneratedDayPlan> {
    const conflicts = plan.conflicts;
    if (!conflicts?.length) return plan;
    const answered = await this.conflictDecisions
      .byUser(userId)
      .catch(() => [] as PlanConflictDecision[]);
    if (!answered.length) return plan;
    // `PlanConflictDecision.key` IS the `PlanConflict.id`, one canonical
    // spelling from `planConflictId` — a lookup, never a re-derivation.
    const settled = new Set(answered.map((d) => d.key));
    const remaining: PlanConflict[] = conflicts.filter(
      (c) => !settled.has(c.id),
    );
    return remaining.length === conflicts.length
      ? plan
      : { ...plan, conflicts: remaining };
  }

  /** Entitled AND within the rolling budget. Over budget yields false rather
   *  than a 429, so the day keeps its last-saved copy — copy is ambient, not an
   *  action the user asked for. */
  private async aiRefineAllowed(userId: string): Promise<boolean> {
    if (!(await this.ent.isAiEntitled(userId))) return false;
    try {
      await this.ent.enforceRateLimit(userId);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * The words on top of a computed plan. The durable per-(user, date) copy is
   * written whenever a day is refined and read back on every later request, so a
   * quiet `refine: false` refresh keeps the warm words instead of regressing to
   * deterministic copy — and the web shows the intro the phone's health-aware
   * generation produced.
   */
  private async resolveCopy(args: {
    userId: string;
    date: string;
    plan: GeneratedDayPlan;
    profile: OnboardingProfile;
    health: HealthSnapshot | undefined;
    pursuits: Pursuit[];
    refine?: boolean;
    refresh?: boolean;
  }): Promise<GeneratedDayPlan> {
    const { userId, date, plan, profile, health, pursuits, refine, refresh } =
      args;
    const saved = refresh
      ? null
      : await this.dayCopies.get(userId, date).catch(() => null);
    const applyCopy = (copy: {
      intro: string;
      recs: Record<string, string>;
    }): GeneratedDayPlan => ({
      ...plan,
      intro: copy.intro || plan.intro,
      blocks: plan.blocks.map((b) => ({
        ...b,
        recommendation: copy.recs[b.id] ?? b.recommendation,
      })),
    });

    if (!refine) return saved ? applyCopy(saved) : plan;
    const extras = { pursuits: pursuitContextFor(pursuits, date) };
    if (this.generator.kind !== 'claude') {
      return saved
        ? applyCopy(saved)
        : this.generator.refine(plan, profile, health, extras);
    }

    const key = this.copyKey(userId, date, plan, profile, health, pursuits);
    if (!refresh) {
      const cached = await this.cache.getJson<RefinedCopy>(key);
      if (cached) return applyCopy(cached);
    }
    // A health-aware copy already written for the day beats regenerating blander
    // words from a request that carries no snapshot.
    if (saved?.healthAware && !healthContextFor(health)) {
      return applyCopy(saved);
    }
    const refined = await this.generator.refine(
      plan,
      profile,
      health,
      extras,
      // Best-effort: metering must never block the plan.
      (u) =>
        void this.ent
          .recordTokens(userId, u.inputTokens + u.outputTokens)
          .catch(() => undefined),
    );
    const copy: RefinedCopy = {
      intro: refined.intro,
      recs: Object.fromEntries(
        refined.blocks.map((b) => [b.id, b.recommendation]),
      ),
    };
    await this.cache.setJson(key, copy, COPY_TTL_SEC);
    await this.dayCopies
      .save(userId, date, {
        ...copy,
        healthAware: healthContextFor(health) != null,
        createdAt: new Date().toISOString(),
      } satisfies DayCopy)
      .catch(() => {});
    return refined;
  }

  /** Deterministic structure only — no weather, no copy refinement, no
   *  suggestion blocks. */
  async balanceHistory(
    userId: string,
    from: string,
    to: string,
  ): Promise<BalanceDay[]> {
    const profile = await this.profiles.get(userId);
    if (!profile) throw new NotFoundException('No profile yet');
    const span = Math.round(
      (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
        86400000,
    );
    if (Number.isNaN(span) || span < 0) return [];
    // Up to a year, for the Reflect tab's Year view. `expandSchedule` is pure
    // and in-memory per day, so a year stays cheap.
    const days = Math.min(span, 366) + 1;
    const versions = await this.schedules.listByUser(userId);
    const allOverrides = await this.overrides
      .byRange(userId, from, addDays(from, days - 1))
      .catch(() => [] as DayOverride[]);
    // Reality over allotment, same as measured sleep.
    const actualsByDate = new Map(
      (
        await this.cycleLogs
          .byRange(userId, from, addDays(from, days - 1))
          .catch(() => [] as CycleActuals[])
      ).map((a) => [a.date, a] as const),
    );
    const byDate = new Map<string, DayOverride[]>();
    for (const o of allOverrides) {
      byDate.set(o.date, [...(byDate.get(o.date) ?? []), o]);
    }
    // Imported calendar time is real obligated time, so the balance lens must
    // see it too — a week spent in meetings would otherwise read as wide open.
    const externalByDate = new Map<string, ExternalEvent[]>();
    for (const e of await this.externalEvents
      .byUserAndDateRange(userId, from, addDays(from, days - 1))
      .catch(() => [] as ExternalEvent[])) {
      externalByDate.set(e.date, [...(externalByDate.get(e.date) ?? []), e]);
    }
    // The single-day path's own gate, fold and entry point, read once for the
    // whole range: a lens reaching them through another door would describe a
    // different week than the days it summarizes.
    const sourceNames = await this.enabledCalendarSources(userId);
    const enabledSourceIds = new Set(sourceNames.keys());
    const mergedPairs = await this.mergedConflictKeys(userId);
    const anchorsFor = (date: string): ExternalEventAnchors => {
      const own = byDate.get(date) ?? [];
      const ext = externalByDate.get(date);
      if (!ext?.length) return { overrides: own, notes: [] };
      const anchors = externalEventAnchors(ext, {
        mergedPairs,
        excludedUids: new Set(
          own.filter((o) => o.op === 'exclude').map((o) => o.uid),
        ),
        enabledSourceIds,
        sourceNames,
      });
      return {
        overrides: [...own, ...anchors.overrides],
        notes: anchors.notes,
      };
    };
    const out: BalanceDay[] = [];
    for (let i = 0; i < days; i++) {
      const date = addDays(from, i);
      const resolved = resolveSchedule(versions, date);
      const blocks = resolved ? resolved.blocks : buildBaseSchedule(profile);
      const anchors = anchorsFor(date);
      const plan = expandSchedule(
        blocks,
        profile,
        date,
        undefined,
        anchors.overrides,
        {
          actuals: actualsByDate.get(date),
          // Forwarded even though `BalanceDay` has nowhere to show it: the two
          // paths handing the engine different inputs is how they start
          // computing different days.
          externalNotes: anchors.notes,
        },
      );
      if (plan.balance) {
        const logged = actualsByDate.get(date);
        out.push({
          date,
          balance: plan.balance,
          quota: plan.quota,
          ...(logged != null
            ? {
                actuals: {
                  ...(logged.socialMin != null
                    ? { socialMin: logged.socialMin }
                    : {}),
                  ...(logged.youTimeMin != null
                    ? { youTimeMin: logged.youTimeMin }
                    : {}),
                },
              }
            : {}),
        });
      }
    }
    return out;
  }

  /** Merge-upsert per date; the balance views speak from it. */
  async logCycleActuals(
    userId: string,
    req: LogCycleActualsRequest,
  ): Promise<CycleActuals> {
    return this.cycleLogs.upsertFor(userId, req);
  }

  /** Upsert a per-day adjustment (move/skip/add/outcome) over the schedule. */
  async applyOverride(
    userId: string,
    req: SaveOverrideRequest,
    source: 'user' | 'llm' = 'user',
  ): Promise<DayOverride> {
    // Patches MERGE into the day's existing override for the uid — marking a
    // moved block done must never un-move it — and an explicit `null` clears
    // that key. Nulls are transient request markers, stripped and never stored.
    //
    // AN IMPORTED CALENDAR ANCHOR IS NEVER PERSISTED AS AN `add`. Its `add`
    // lives only in memory, so honouring the client's `op: 'add'` (it sees
    // `recurring: false` and sends one for any this-day edit) would write a
    // SECOND add for the same uid: the day would render the meeting twice
    // forever, and the stored add would flow into the outbound feed — the echo
    // the `extcal-` prefix exists to stop. `modify` says the same thing
    // correctly, layering onto the in-memory add.
    const external = isExternalEventUid(req.uid);
    let op = external && req.op === 'add' ? 'modify' : req.op;
    let patch = req.patch;
    if (op === 'modify' || op === 'add') {
      const existing = (await this.overrides.byDate(userId, req.date)).find(
        (o) => o.uid === req.uid && o.op !== 'exclude',
      );
      if (existing) {
        op = existing.op === 'add' ? 'add' : op;
        patch = { ...existing.patch, ...req.patch };
      }
      patch = Object.fromEntries(
        Object.entries(patch ?? {}).filter(([, v]) => v != null),
      );
      // A modify with nothing left to say is no override at all.
      if (op === 'modify' && Object.keys(patch ?? {}).length === 0) {
        await this.overrides.remove(userId, req.date, req.uid).catch(() => {});
        void this.availabilityNotifier.availabilityChanged(userId);
        this.planChanges.dayChanged(userId, req.date);
        return {
          id: `${req.date}:${req.uid}`,
          date: req.date,
          uid: req.uid,
          op: 'modify',
          patch: {},
          source,
          createdAt: new Date().toISOString(),
        };
      }
    }
    const override: DayOverride = {
      id: `${req.date}:${req.uid}`,
      date: req.date,
      uid: req.uid,
      op,
      patch,
      source,
      createdAt: new Date().toISOString(),
    };
    await this.overrides.upsert(userId, override);
    void this.availabilityNotifier.availabilityChanged(userId);
    this.planChanges.dayChanged(userId, req.date);
    return override;
  }

  async removeOverride(
    userId: string,
    date: string,
    uid: string,
  ): Promise<void> {
    if (isExternalEventUid(uid)) {
      // An imported event is re-injected in memory on every expand, so "remove
      // it from today" can only be recorded as an `exclude` — the one signal the
      // importer reads.
      //
      // Which makes this route BIDIRECTIONAL, and it has to be: on an already
      // excluded block the caller is undoing the hide, and re-upserting the same
      // exclude would silently re-affirm it, leaving no way back short of
      // clearing the day.
      const excluded = await this.overrides
        .byDate(userId, date)
        .then((rows) => rows.some((o) => o.uid === uid && o.op === 'exclude'))
        .catch(() => false);
      if (excluded) {
        await this.overrides.remove(userId, date, uid);
      } else {
        await this.overrides.upsert(userId, {
          id: `${date}:${uid}`,
          date,
          uid,
          op: 'exclude',
          source: 'user',
          createdAt: new Date().toISOString(),
        });
      }
      void this.availabilityNotifier.availabilityChanged(userId);
      this.planChanges.dayChanged(userId, date);
      return;
    }
    await this.overrides.remove(userId, date, uid);
    void this.availabilityNotifier.availabilityChanged(userId);
    this.planChanges.dayChanged(userId, date);
  }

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
    // Removing a profile-derived block "everywhere" must also remove its source,
    // or the next profile save rebuilds the base schedule and resurrects it.
    // ONLY for permanent base edits: a ranged version (finish push, vacation
    // week) merely PAUSES blocks, so pruning there would turn a two-week push
    // into a permanent profile edit.
    if ((req.priority ?? 0) === 0 && (req.validUntil ?? null) == null) {
      await this.pruneProfileEntities(userId, req);
    }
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
    void this.availabilityNotifier.availabilityChanged(userId);
    // A recurring block's `notifyAtStart` lives on the standing schedule, so
    // every upcoming day may have changed shape under a queued nudge.
    this.planChanges.scheduleChanged(userId);
    return version;
  }

  /** Non-derived uids (wind-down, gentle-start, user events) are left alone. */
  private async pruneProfileEntities(
    userId: string,
    req: ScheduleUpdateRequest,
  ): Promise<void> {
    const profile = await this.profiles.get(userId);
    if (!profile) return;
    const current = resolveSchedule(
      await this.schedules.listByUser(userId),
      req.validFrom ?? today(),
    );
    if (!current) return;
    const kept = new Set(req.blocks.map((b) => b.uid));
    const removed = current.blocks
      .map((b) => b.uid)
      .filter((uid) => !kept.has(uid));
    if (!removed.length) return;

    let changed = false;
    // Normalized up front so a legacy profile (three meal fields, no list) is
    // migrated by the same write that skips one of them.
    const breaks = [...essentialsToBreaks(profile.essentials)];
    for (const uid of removed) {
      if (uid.startsWith('commit-')) {
        // uid = commit-<slug>-<index>; match by slug (index may have shifted).
        const stem = uid.slice('commit-'.length).replace(/-\d+$/, '');
        const next = profile.commitments.filter(
          (c) => blockSlug(c.label || c.type) !== stem,
        );
        if (next.length !== profile.commitments.length) {
          profile.commitments = next;
          changed = true;
        }
      } else if (uid.startsWith('goal-')) {
        const stem = uid.slice('goal-'.length);
        const next = profile.goals.filter((g) => blockSlug(g.label) !== stem);
        if (next.length !== profile.goals.length) {
          profile.goals = next;
          changed = true;
        }
      } else if (uid.startsWith('break-')) {
        // Skipped rather than deleted: the configuration survives, so putting
        // the break back is one switch and not a setup.
        const id = uid.slice('break-'.length);
        const idx = breaks.findIndex((b) => b.id === id);
        if (idx !== -1 && breaks[idx].skip !== true) {
          breaks[idx] = { ...breaks[idx], skip: true };
          changed = true;
        }
      }
    }
    if (changed) {
      profile.essentials = { ...(profile.essentials ?? {}), breaks };
      await this.profiles.save(userId, profile);
    }
  }

  /** A full reset: every version and all upcoming (today-onward) per-day edits
   *  go, replaced by one fresh base. Past days are untouched. */
  async recreate(userId: string): Promise<ScheduleVersion> {
    const profile = await this.profiles.get(userId);
    if (!profile) throw new NotFoundException('No profile to build from');
    await this.schedules.clearByUser(userId);
    await this.overrides.clearFrom(userId, today());
    const base = this.baseVersion(profile);
    await this.schedules.append(userId, base);
    // Anything queued off the old shape is owed to nobody.
    this.planChanges.scheduleChanged(userId);
    return base;
  }
}
