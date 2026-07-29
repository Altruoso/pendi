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

// `today`/`addDays` now live in @pendi/engine (the shared date helpers the chat
// tools also need); re-exported here so the API's existing import sites
// (controller, pursuits, social) keep resolving them from plans.service.
export { today, addDays };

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
    // APPENDED, not slotted in beside `calendarSources` where it would read
    // better: `plans.service.overrides.spec.ts` constructs this service
    // positionally, so inserting a parameter in the middle silently re-aims
    // every dependency that test pins by index.
    private readonly conflictDecisions: PlanConflictDecisionRepository,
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
    health?: HealthSnapshot,
    pursuits?: Pursuit[],
  ): string {
    const basis = JSON.stringify({
      p: profile,
      // The compact health view Claude actually sees — stable across
      // same-day refreshes, so an unchanged morning still hits the cache
      // while a new workout/nap re-keys the copy.
      h: healthContextFor(health),
      // Pursuit context + quota report ride the refine payload the same way:
      // logged progress or a quota change re-keys the copy naturally.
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
   * The calendars the user has switched ON, as `id → user-given name`.
   *
   * Two jobs in one read, because they must agree. The KEYS are the gate: events
   * from a disabled source stay stored (re-enabling is instant and costs no
   * re-sync) but must stop shaping the day — the Life-tab toggle promises
   * exactly that, and the per-day event query keys only on `(user, date)`, so
   * the filter has to happen here. The VALUES are provenance: a block the
   * timeline says came from "Work" and not just "a calendar" needs the label the
   * user themselves gave that source, and this is the only place it is known.
   * Deriving the two separately is how a name ends up attached to a source the
   * gate already dropped.
   *
   * A read failure yields an empty map, i.e. no imported anchors: a broken
   * calendar read may quietly cost the day its meetings, never quietly reinstate
   * a calendar the user turned off.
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
      /** Device-health summary; falls back to the user's synced snapshot. */
      health?: HealthSnapshot;
      /** Client-local "now" (minutes since midnight), only for the current
       *  day — keeps regenerated suggestions out of the past. */
      nowMin?: number;
    } = {},
  ): Promise<GeneratedDayPlan> {
    const profile = opts.profile ?? (await this.profiles.get(userId));
    if (!profile) throw new NotFoundException('No profile yet');
    // No snapshot on the request (web, chat without a fresh one) → the one
    // the native app last synced. The engine's same-day gate makes a stale
    // snapshot harmlessly inert for other dates.
    const health =
      opts.health ??
      (await this.healthSnapshots.get(userId).catch(() => null)) ??
      undefined;
    // A forced refresh (user pull-to-refresh) refetches live weather too, not
    // just the AI copy — so a now-clearing sky updates on demand.
    const weather = await this.weather.forLocationOnDate(
      profile.location,
      date,
      { refresh: opts.refresh },
    );
    const blocks = await this.resolveBlocks(userId, profile, date);
    const overrides = await this.overrides.byDate(userId, date);
    // Imported external-calendar events become this day's FIXED ANCHORS — the
    // same role commitments play (docs/SCHEDULING.md). They ride in as
    // IN-MEMORY `add` overrides that are never written back: persisting them
    // would feed them into the outbound .ics and echo every imported event
    // straight back out of Pendi. `externalEventAnchors` also stamps the
    // `extcal-` uid prefix the feed filters on, and honours the user's own
    // `exclude` overrides so "not on my day today" still wins. Best-effort: a
    // calendar read must never be able to break the day.
    //
    // `sourceNames` carries the user's own label for each connected calendar
    // through to the block, so the timeline can say "from Work" instead of "from
    // somewhere". The engine cannot look it up: it never sees `calendar_source`.
    //
    // `externalEventAnchors` and not the thinner `externalEventOverrides`
    // wrapper: the latter throws away `notes`, and the per-day import ceiling
    // used to bite in silence — a person whose afternoon is missing from the
    // timeline is owed the sentence that says why.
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
    // Tracked-media releases landing on this date get a suggested watch slot.
    const releases = await this.releases
      .forUser(userId, date, date)
      .catch(() => []);
    // Active pursuits: a near-finish one may earn a suggested evening session;
    // the quota report reads the profile's quotas (docs/GOALS.md).
    const pursuits = await this.pursuits.listByUser(userId).catch(() => []);
    // Active projects + their steps: a deadline-driven project may claim the
    // day's one focus session, ahead of pursuit leisure (docs/PROJECTS.md).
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
    // Group projects shared WITH me (accepted only): my day carries MY
    // workstream — steps assigned to me — resolved through the owner's scope.
    // The full chain rides along so blocking stays honest.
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
    // Whose step lands on MY day: an ACCEPTED assignment to me always; a
    // proposed hand-off is nobody's until consented; unassigned stays on the
    // owner's day (docs/PROJECTS.md).
    const myProjectStep = (s: ProjectStep) => {
      const a = effectiveAssignee(s);
      return a == null ? ownedIds.has(s.projectId) : a === userId;
    };
    // The ideal timeline anchors at the USER's local today (their profile's
    // resolved timezone; UTC fallback) — the plan's `date` arrives client-
    // local, and comparing it against a UTC anchor would blank the real
    // today every evening west of UTC.
    const projectsRefDate = todayInTz(profile.location?.timezone);
    // Group projects run member-PARALLEL: the day places sessions from the
    // allocation's per-member walk (the same windows the project timeline
    // shows), so the two surfaces can never disagree. The allocation math
    // only needs the roster rows, never resolved users. Best-effort.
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
    // User-logged actuals for this cycle: reality over allotment for unmet-need
    // detection, so a logged social/solo day isn't nudged "under" (docs/GOALS.md).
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
      // The ideal timeline anchors at the user's real today: a future day's
      // plan shows THAT day's planned sessions, a past day's history only.
      projectsRefDate,
      projectAllocWindows,
      actuals,
      // A duplicate the user settled as "two different meetings" must stop
      // hiding the double-booking underneath it.
      distinctPairs: (await this.conflictKeys(userId)).distinct,
      nowMin: opts.nowMin,
      // What the import pass had to say for itself (today: the ceiling dropped
      // events). The engine cannot derive it — a dropped event never became an
      // override, so by expansion time it has left no trace.
      externalNotes: external.notes,
    });

    // The engine reports the clashes it refuses to repair; the standing answers
    // to them live here, so hiding the settled ones is this layer's job.
    const surfaced = await this.hideSettledConflicts(userId, plan);

    // The deterministic plan is done; resolving the words on top of it (durable
    // warm copy + the cached Claude rewrite) is its own concern.
    return this.resolveCopy({
      userId,
      date,
      plan: surfaced,
      profile,
      health,
      pursuits,
      // AI copy-refinement is a hosted-AI accelerator → gate it on entitlement AND
      // the rolling rate limit. The deterministic plan above is untouched (the Free
      // floor), and any previously-saved warm copy still shows; only a NEW Claude
      // rewrite is withheld from an unentitled / over-budget user — so a chat-429'd
      // user can't loop `refresh:true` for free, unmetered rewrites. (`&&`
      // short-circuits when refine=false, skipping the rate-limit read.)
      refine: (opts.refine ?? false) && (await this.aiRefineAllowed(userId)),
      refresh: opts.refresh,
    });
  }

  /**
   * Drop the clashes this user has already answered.
   *
   * IN THE SERVICE AND NOT THE ENGINE, deliberately. The conflict pass is a pure
   * function of the day's blocks; a person's standing answers are neither an
   * input to that computation nor derivable from it, and pushing them down would
   * mean every caller of `expandSchedule` — the on-device path, the free/busy
   * intersection, every test — has to carry a user's decision set to get a
   * correct day out.
   *
   * EVERY resolution suppresses, not just two of them. `PlanConflictDecision`
   * defines all three as permanent statements about the PAIR rather than about
   * one morning, precisely so a standing 09:00 clash between a work calendar and
   * a family calendar stops asking after the first answer; re-raising a settled
   * question because the answer happened to be `merged` is the thing the table
   * exists to prevent. `merged` does carry one instruction beyond suppression —
   * "these two imported events are the same real meeting", which a future
   * generation folds into a single block carrying both sources.
   *
   * THIS function never touches `blocks` — it only decides what still gets
   * asked, and `accepted` / `distinct` do nothing else at all. The one answer
   * that changes a day is `merged`, and it acts upstream via
   * `mergedConflictKeys`, in the importer. Undoing any decision
   * (`DELETE /plans/conflicts/decisions/:key`) brings the question back and
   * unfolds the pair, because nothing here was ever written to a stored block —
   * Pendi still never moves what it does not own.
   *
   * `undefined` in stays `undefined` out: absent means "the pass did not run",
   * which is NOT "no conflicts", and a filter must not quietly upgrade one into
   * the other. A failed read of the decisions suppresses nothing — being asked
   * again about something you settled is a nuisance; never being shown a real
   * clash is a missed appointment.
   */
  /**
   * The `PlanConflict.id`s this user answered `merged` — "those two imported
   * events are the same real meeting".
   *
   * Fed to the importer so the pair actually folds into ONE anchor. Suppressing
   * the question without folding would leave the day showing two blocks after
   * the user said there was one, which is the opposite of what they told us.
   *
   * Fails open to an empty set: a failed read means nothing folds, which shows
   * a duplicate that could have been tidied — strictly better than a read error
   * making a real commitment disappear.
   */
  private async mergedConflictKeys(userId: string): Promise<Set<string>> {
    return (await this.conflictKeys(userId)).merged;
  }

  /**
   * The two answers the ENGINE needs, from one read.
   *
   * `merged` folds a pair into a single anchor. `distinct` stops a settled
   * duplicate question from suppressing the double-booking underneath it —
   * without it, answering "two different meetings" makes Pendi go quiet about
   * two real commitments on the same minutes.
   *
   * Fails open to empty sets: nothing folds and nothing un-suppresses, which
   * costs a duplicate on screen or a question already answered. Both are
   * nuisances; a read error hiding a real clash is a missed appointment.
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
    // `PlanConflictDecision.key` IS the `PlanConflict.id` being answered — one
    // canonical spelling from `planConflictId`, so this is a plain lookup and
    // never a re-derivation.
    const settled = new Set(answered.map((d) => d.key));
    const remaining: PlanConflict[] = conflicts.filter(
      (c) => !settled.has(c.id),
    );
    return remaining.length === conflicts.length
      ? plan
      : { ...plan, conflicts: remaining };
  }

  /**
   * Resolve the words on top of a computed plan. The durable per-(user, date)
   * copy is written when Claude refines a day and read back on EVERY later
   * request for it, so quiet `refine: false` refreshes keep the warm words
   * instead of regressing to deterministic copy, and the web shows the same
   * intro the phone's health-aware generation produced even when this request
   * has no snapshot. The Claude rewrite is the only part that costs credits, so
   * it's cached by an input hash and persisted.
   */
  /** Whether a NEW Claude copy-rewrite may run: entitled AND within the rolling
   *  budget. Over budget (or a burst spike) → false, so the day keeps its
   *  last-saved / deterministic copy rather than a 429 (copy is ambient, not an
   *  action). Mirrors the chat rate-limit so the quota means the same everywhere. */
  private async aiRefineAllowed(userId: string): Promise<boolean> {
    if (!(await this.ent.isAiEntitled(userId))) return false;
    try {
      await this.ent.enforceRateLimit(userId);
      return true;
    } catch {
      return false;
    }
  }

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
    // No health context on THIS request but a health-aware copy already
    // exists for the day → it beats regenerating blander words.
    if (saved?.healthAware && !healthContextFor(health)) {
      return applyCopy(saved);
    }
    const refined = await this.generator.refine(
      plan,
      profile,
      health,
      extras,
      // Meter the paid rewrite against the user's rolling budget (best-effort,
      // never blocks the plan) — this path previously spent tokens uncounted.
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

  /**
   * Per-cycle balance + quota adherence over a date range (≤31 days) — the
   * Goals tab's history charts. Deterministic structure only: no weather, no
   * copy refinement, no suggestion blocks; just how each cycle's hours land
   * against the user's quotas.
   */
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
    // Up to a year — the Reflect tab's Year view buckets these into months.
    // expandSchedule is pure/in-memory per day, so a year stays cheap.
    const days = Math.min(span, 366) + 1;
    const versions = await this.schedules.listByUser(userId);
    const allOverrides = await this.overrides
      .byRange(userId, from, addDays(from, days - 1))
      .catch(() => [] as DayOverride[]);
    // User-logged actuals (social / you-time) ride along — reality over
    // allotment, same as measured sleep.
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
    // see it too — otherwise a week spent in meetings reads as wide open. One
    // range read, then the same in-memory injection the single-day path uses.
    const externalByDate = new Map<string, ExternalEvent[]>();
    for (const e of await this.externalEvents
      .byUserAndDateRange(userId, from, addDays(from, days - 1))
      .catch(() => [] as ExternalEvent[])) {
      externalByDate.set(e.date, [...(externalByDate.get(e.date) ?? []), e]);
    }
    // Same enabled-source gate as the single-day path: a calendar the user
    // switched off must not shape the balance lens either, or the history
    // would disagree with the days it summarizes. Provenance rides along for the
    // same reason — one read, one shape, so the two paths cannot disagree about
    // which calendar a block came from.
    const sourceNames = await this.enabledCalendarSources(userId);
    const enabledSourceIds = new Set(sourceNames.keys());
    // Read once for the whole range: the same fold has to apply to every day in
    // it, or the balance view and the day view disagree about how many meetings
    // the user has.
    const mergedPairs = await this.mergedConflictKeys(userId);
    // `externalEventAnchors`, the same entry point the single-day path uses.
    // Cross-source reconciliation, provenance and the ceiling note are ONE
    // behaviour; a lens that reached them through a different door would
    // eventually describe a different week than the days it summarizes.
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
          // paths differing in what they hand the engine is how they start
          // computing different days, and a note is one `conflictNotes` entry
          // away from being surfaced here the moment there is a place for it.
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

  /** Log what actually happened in a cycle (social / you-time minutes) —
   *  merge-upsert per date; the balance views speak from it. */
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
    // Patches MERGE into the day's existing override for the uid — marking
    // a moved block done must never un-move it — and an explicit `null`
    // clears that key ("unmark it"). Nulls are transient request markers:
    // they are stripped here and never persisted.
    //
    // AN IMPORTED CALENDAR ANCHOR IS NEVER PERSISTED AS AN `add`. Its `add`
    // lives only in memory (`externalEventAnchors`), so the client — which
    // sees `recurring: false` and therefore sends `op: 'add'` for any this-day
    // edit — would write a SECOND add for the same uid: the day would render
    // the meeting twice forever, and the stored add would flow straight into
    // the outbound feed, the exact echo the `extcal-` prefix exists to stop.
    // A `modify` says the same thing correctly: `expandSchedule` layers it onto
    // the in-memory add, and no add row is ever written for the uid.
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

  /** Remove a per-day override (undo a one-time add / revert a this-day change).
   *
   *  For an imported calendar anchor there is no row to remove — its `add` is
   *  in-memory — so "take this off my day" is an `exclude`, which is what
   *  `externalEventAnchors` reads and the only thing that can keep the anchor
   *  off the day. Deleting nothing and reporting success would let the block
   *  reappear behind a "Removed" toast. */
  async removeOverride(
    userId: string,
    date: string,
    uid: string,
  ): Promise<void> {
    if (isExternalEventUid(uid)) {
      // An imported event has no stored row to delete — it is re-injected in
      // memory on every expand — so "remove it from today" can only be recorded
      // as an `exclude`, the one signal the importer reads.
      //
      // Which makes this route BIDIRECTIONAL, and it has to be: if the block is
      // already excluded, the caller is undoing the hide, and re-upserting the
      // same exclude would silently re-affirm it. That was the bug — the Undo on
      // "Hidden from this day" appeared to work and changed nothing, and there
      // was no way back short of clearing the day. Deleting the exclusion is the
      // only un-hide an imported event can have.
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
    // Removing a profile-derived block "everywhere" must also remove its
    // source (commitment / goal / meal), or the next profile save would
    // rebuild the base schedule and resurrect it. ONLY for permanent base
    // edits: a temporary ranged version (finish push, vacation week) merely
    // *pauses* blocks — pruning there would permanently delete the goals it
    // paused, turning a two-week push into a profile edit.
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
    // The standing schedule is where a recurring block's notifyAtStart lives,
    // so every upcoming day may have changed shape under a queued nudge.
    this.planChanges.scheduleChanged(userId);
    return version;
  }

  /**
   * Mirror whole-schedule block removals back into the profile: a dropped
   * `commit-*` uid deletes that commitment, `goal-*` deletes the goal, and a
   * dropped meal anchor flips its "I skip this meal" essential. Non-derived
   * uids (wind-down, gentle-start, user events) are left alone.
   */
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
    // Normalized up front so a legacy profile (three meal fields, no list)
    // gets migrated by the same write that skips one of them.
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
        // Removing a break from the day marks it skipped rather than deleting
        // it: the configuration (its time, its length, how much caffeine is in
        // it) survives, so putting it back is one switch and not a setup.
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
    // A full reset: versions gone, upcoming per-day edits gone. Anything queued
    // off the old shape is owed to nobody.
    this.planChanges.scheduleChanged(userId);
    return base;
  }
}
