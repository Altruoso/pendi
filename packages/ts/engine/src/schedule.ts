/**
 * Recurring schedules + per-day expansion — the iCalendar master/override model
 * (docs/SCHEDULING.md). A user has a standing **schedule** of recurring blocks
 * (each with an RRULE saying which days it recurs); a given day is *computed* by
 * resolving the effective schedule version, expanding the blocks that occur on
 * that date, applying that day's overrides, and resolving per-day conflicts
 * (resolve-day.ts). Pure; no I/O, no calendar deps.
 */
import type {
  OnboardingProfile,
  WeatherSummary,
  GeneratedDayPlan,
  PlanBlock,
  RecurringBlock,
  ScheduleVersion,
  DayOverride,
  DayBalance,
  CycleActuals,
  ExternalEvent,
  HealthSnapshot,
  MediaRelease,
  OverridePatch,
  Project,
  ProjectAllocation,
  ProjectStep,
  Pursuit,
  ExamSlot,
  Weekday,
  Goal,
  BreakAnchor,
  DayBreak,
  GoalCategory,
  NatureTag,
  TimeWindow,
} from "@pendi/types";
import {
  breakDurationMin,
  essentialsToBreaks,
  planConflictId,
} from "@pendi/types";
import {
  awakeWindow,
  parseClock,
  applyFocusWindow,
  baselineEnergy,
  applyActivityEffects,
  applyCaffeine,
  applyWorkoutBoosts,
  healthAdjustedBaseline,
  healthAppliesOn,
  napBoosts,
  napInertiaDips,
  sleepAnchors,
  suppressedBlockIds,
  workoutBoosts,
  energyAt,
  SAMPLE_STEP,
} from "./energy-model.js";
import { requirementFor, defaultDelta } from "./activities.js";
import { CAFFEINE_TUNING, FOCUS_TUNING } from "./catalog.js";
import { dayCutoffs } from "./cutoffs.js";
import { deadlineUrgency, dayReferenceMs, todoDeadlineMs } from "./urgency.js";
import {
  activationCostOf,
  dialsOf,
  firstStepFor,
  hyperfocusProne,
  ifThenFor,
  warmUpMinutesFor,
  wrapUpMinutesFor,
  wrapUpStepFor,
} from "./focus-style.js";
import { localDateOf, localMinutesOf } from "./health.js";
import { buildIntro } from "./recommender.js";
import { GOAL_CONFIG, daypartOf } from "./goal-config.js";
import { detectPlanConflicts } from "./conflicts.js";
import { resolveDayConflicts } from "./resolve-day.js";
import { applyAmenitySubstitutions } from "./substitutions.js";
import {
  bandFor,
  busyIntervalsOf,
  clock,
  daysBetweenISO,
  durationMin,
  firstFreeSlot,
  blockSlug as slug,
  isFree,
  isoAt,
  minutesOfISO,
  occursOn,
  rruleFor,
  weekdayOf,
  WEEKDAY_ORDER,
  type Interval,
  daysOfRrule,
} from "./time.js";
import {
  kindForNatures,
  natureDefaultsForCategory,
  placePursuitBlock,
  pursuitCoachingUid,
  pursuitStudyUid,
  quotaNotes,
  quotaReportFor,
} from "./pursuits.js";
import { placeProjectBlocks } from "./projects.js";
import { capacityFromSkeleton } from "./capacity.js";
import { freshnessFromSessions } from "./retention.js";

// Calendar helpers live in time.ts (shared with pursuits.ts); re-exported
// here so existing `from "./schedule.js"` import sites keep working.
export { occursOn, weekdayOf } from "./time.js";

// The conflict pass is part of the scheduling surface and reaches `@pendi/engine`
// through this module's barrel entry. The dependency only runs one way —
// conflicts.ts must never import this file back, or the cycle is real.
export * from "./conflicts.js";

const ORDER: Weekday[] = WEEKDAY_ORDER;

/** Transition breathing room between scheduled goal blocks (minutes). */
const GAP = 10;

/** Spread `cadence` occurrences evenly across the week (no weekend assumptions). */
export function spreadDays(cadence: number): Weekday[] {
  const n = Math.max(1, Math.min(7, Math.round(cadence)));
  if (n >= 7) return [...ORDER];
  const out = new Set<Weekday>();
  for (let i = 0; i < n; i++) out.add(ORDER[Math.round((i * 7) / n) % 7]);
  return [...out];
}

const cap = (s: string): string =>
  s ? s.charAt(0).toUpperCase() + s.slice(1) : s;

/** A goal's recurring block at a chosen start, on the days it could be placed.
 *  `sitting` numbers additional day-group placements of the SAME goal (a
 *  weekday-evening piano and a weekend-morning piano are sittings 1 and 2);
 *  `sessDur` overrides the length for a shorter-varied burst. */
/**
 * The one thing a break gets warned about. Caffeine within ~6 h of bed still
 * measurably cost sleep in a controlled trial — even for people who reported
 * sleeping fine (Drake et al. 2013, J Clin Sleep Med), which is exactly why
 * it is worth saying out loud rather than leaving to be noticed.
 *
 * Said once, for the latest dose only, and phrased as information rather than
 * instruction: it is the user's coffee, and a planner that nags about it stops
 * being a companion (PRODUCT.md). Nothing is moved or removed.
 */
function caffeineNotes(
  blocks: PlanBlock[],
  effectiveSleepMin: number,
  profile: OnboardingProfile,
): string[] {
  const { wake, unfold } = awakeWindow(profile);
  let latest: { title: string; start: number } | null = null;
  for (const b of blocks) {
    if (!b.caffeineMg) continue;
    const start = unfold(parseClock(b.start.slice(11, 16)));
    if (start < wake) continue;
    if (!latest || start > latest.start) latest = { title: b.title, start };
  }
  if (!latest) return [];
  const hoursToBed = (effectiveSleepMin - latest.start) / 60;
  if (hoursToBed <= 0 || hoursToBed >= CAFFEINE_TUNING.sleepGuardMin / 60) {
    return [];
  }
  const rounded = Math.max(1, Math.round(hoursToBed));
  return [
    `${latest.title} lands about ${rounded} ${rounded === 1 ? "hour" : "hours"} before bed — caffeine that close can shorten sleep even when falling asleep feels fine.`,
  ];
}

function goalBlock(
  goal: Goal,
  startMin: number,
  days: Weekday[],
  sitting = 1,
  sessDur?: number,
): RecurringBlock {
  const cfg = GOAL_CONFIG[goal.category];
  // The user's nature tags are canonical (never auto-labelled); unset falls
  // back to the category's mechanical default. Explicit tags can re-bucket
  // a hobby (pro gamer: gaming personal, NOT leisure → focus) and re-kind
  // it (chores tagged social+obligation stay obligated but count social).
  const natures = goal.natures?.length
    ? [...new Set(goal.natures)]
    : natureDefaultsForCategory(goal.category);
  return {
    uid:
      sitting > 1
        ? `goal-${slug(goal.label)}-${sitting}`
        : `goal-${slug(goal.label)}`,
    title: cap(goal.label),
    kind: kindForNatures(natures, cfg.kind),
    activityType: natures.includes("leisure")
      ? "leisure"
      : cfg.activityType === "leisure"
        ? "focus"
        : cfg.activityType,
    rrule: rruleFor(days),
    startLocal: clock(startMin),
    durationMin: sessDur ?? goal.durationMin,
    goal: goal.label,
    category: goal.category,
    energyRequirement: cfg.energyReq,
    value: 0.6,
    recommendation: cfg.copy(goal.label, daypartOf(startMin)),
    natures,
    ...(goal.appeal ? { appeal: goal.appeal } : {}),
  };
}

/**
 * Build the base recurring schedule: fixed anchors first (commitments, a
 * sleep-inertia buffer + gentle start, three meals, wind-down), then place each
 * goal into the best free slot across its days — energy- and preference-aware,
 * never overlapping, with a 10-min transition gap (docs/ENERGY_MODEL §6).
 * Overflow is honest: a goal that fits no slot is left out (`unplacedGoals`).
 *
 * Anchors here are *weekly ideals*; days where a commitment collides with one
 * are repaired per-day by `resolveDayConflicts` (e.g. a 21:00–23:00 class
 * pushes that day's wind-down to 23:00).
 */
export function buildBaseSchedule(
  profile: OnboardingProfile,
): RecurringBlock[] {
  const { wake, sleep } = awakeWindow(profile);
  const dayEnd = Math.min(sleep, 1439);
  const L = sleep - wake;
  const blocks: RecurringBlock[] = [];

  // Per-weekday occupancy so goals never land on an anchor or each other.
  const busy: Record<Weekday, Interval[]> = {
    MO: [],
    TU: [],
    WE: [],
    TH: [],
    FR: [],
    SA: [],
    SU: [],
  };
  // Ends of dreaded blocks per weekday: relief moments, not momentum anchors
  // (the anchor must be reinforcing — Mace 1988; Zuluaga & Normand 2008).
  const dreadEnds: Record<Weekday, number[]> = {
    MO: [],
    TU: [],
    WE: [],
    TH: [],
    FR: [],
    SA: [],
    SU: [],
  };
  const markBusy = (days: Weekday[], s: number, e: number) => {
    for (const d of days.length ? days : ORDER) busy[d].push([s, e]);
  };

  // The day's breaks (Life › You → Breaks). A pinned time wins; a blank one is
  // placed from its anchor. Clamped into the waking day either way, so a typo
  // can't strand a break at 3am.
  const essentials = profile.essentials ?? {};
  const breaks = essentialsToBreaks(essentials).filter((b) => b.skip !== true);
  const breakAt = (
    pref: string | undefined,
    fallback: number,
    durationMin: number,
  ): number => {
    if (!pref) return fallback;
    let m = parseClock(pref);
    if (m < wake) m += 1440; // "00:30 dinner" means after midnight, not pre-dawn
    return Math.max(wake + 30, Math.min(m, dayEnd - durationMin));
  };

  // Sleep inertia: the first ~30 min after waking is grogginess, not free time
  // (Tassi & Muzet 2000; Trotti 2017) — nothing gets scheduled into it.
  const gentleS = wake + 30;
  markBusy(ORDER, wake, gentleS);

  // Gentle start (daily).
  blocks.push({
    uid: "gentle-start",
    title: "Gentle start",
    kind: "movement",
    activityType: "movement",
    rrule: "FREQ=DAILY",
    startLocal: clock(gentleS),
    durationMin: 30,
    energyRequirement: requirementFor("movement"),
    value: 0.5,
    recommendation:
      "Ease in with some light movement — it wakes the brain and lifts the whole morning.",
  });
  markBusy(ORDER, gentleS, gentleS + 30);

  // ── Breaks ───────────────────────────────────────────────────────────────
  // (see `caffeineNotes` below for the one thing a break can be warned about)
  // Meals used to be three hardcoded blocks; they are now three seeded entries
  // in a list anyone can add to, and the research that justified their timing
  // is attached to the MEAL kind rather than to the words "breakfast" and
  // "dinner". A coffee at 11 is placed and protected the same way — the engine
  // only asks what kind of break it is, never what it's called.

  // Nominal midday, computed from the midday MEAL even when that meal is
  // skipped: the commitment split and the post-lunch-dip penalty anchor to it,
  // and both are about the shape of the afternoon, not about eating.
  const allBreaks = essentialsToBreaks(essentials);
  const middayMeal = allBreaks.find(
    (b) => b.kind === "meal" && b.anchor === "midday",
  );
  const middayLen = middayMeal ? breakDurationMin(middayMeal) : 45;
  const lunchMin = breakAt(
    middayMeal?.at,
    Math.min(dayEnd - 90, Math.max(wake + 240, 12 * 60 + 30)),
    middayLen,
  );
  const splitsAroundMidday = middayMeal != null && middayMeal.skip !== true;

  /** Where an un-pinned break lands, by the part of day it belongs to. */
  const anchorStart = (anchor: BreakAnchor): number => {
    if (anchor === "morning") return wake + 60;
    if (anchor === "evening") {
      // Finishing ≥2–3 h before bed protects sleep and metabolic health
      // (St-Onge 2017; Gu et al. 2020 on late dinners).
      return Math.min(
        Math.max(lunchMin + middayLen + 120, sleep - 180),
        sleep - 105,
      );
    }
    return lunchMin;
  };

  const recommendFor = (b: DayBreak): string => {
    if (b.kind === "meal") {
      // Eating within ~2 h of waking supports circadian alignment
      // (St-Onge et al. 2017, AHA statement).
      if (b.anchor === "morning")
        return "Something real within a couple of hours of waking — it sets the day's metabolic clock.";
      if (b.anchor === "evening")
        return "Daylight between this and bed — your sleep will thank you.";
      return "A proper meal, away from screens — it pays off this afternoon.";
    }
    if (b.kind === "drink" && (b.caffeineMg ?? 0) > 0) {
      // Caffeine's alerting effect arrives in ~30–60 min (Institute of
      // Medicine 2001); the curve picks it up from here.
      return "Give it half an hour to land — that's when it actually helps.";
    }
    return "A few minutes properly away — short breaks pay for themselves.";
  };

  // Placed in day order so an auto-placed break can see what's already there.
  // A PINNED time is left exactly where it was asked for, even if it collides:
  // the user said that time, and quietly moving it would be the graph deciding
  // it knows better. Only un-pinned breaks get nudged clear.
  const placed: Interval[] = [];
  const scheduledBreaks = breaks
    .map((b) => {
      const durationMin = breakDurationMin(b);
      const pinned = b.at != null;
      let start = breakAt(b.at, anchorStart(b.anchor), durationMin);
      if (!pinned) {
        for (let tries = 0; tries < 8; tries++) {
          const clash = placed.some(
            ([s, e]) => start < e && s < start + durationMin,
          );
          if (!clash) break;
          start = Math.min(start + 15, dayEnd - durationMin);
        }
      }
      placed.push([start, start + durationMin]);
      return { b, start, durationMin };
    })
    .sort((x, y) => x.start - y.start);

  for (const { b, start, durationMin } of scheduledBreaks) {
    blocks.push({
      uid: `break-${b.id}`,
      title: cap(b.label),
      kind: "break",
      activityType: "break",
      rrule: "FREQ=DAILY",
      startLocal: clock(start),
      durationMin,
      energyRequirement: requirementFor("break"),
      value: b.kind === "meal" ? 0.4 : 0.3,
      recommendation: recommendFor(b),
      ...(b.kind === "drink" && b.caffeineMg
        ? { caffeineMg: b.caffeineMg }
        : {}),
    });
    markBusy(ORDER, start, start + durationMin);
  }

  // Commitments (work / school / class …) — split around lunch when they span
  // it (no lunch, no split).
  (profile.commitments ?? []).forEach((c, i) => {
    if (!c.days.length) return;
    const cs = parseClock(c.start);
    let ce = parseClock(c.end);
    if (ce <= cs) ce += 1440;
    const baseUid = `commit-${slug(c.label || c.type)}-${i}`;
    const segs: Interval[] =
      splitsAroundMidday && cs < lunchMin && lunchMin + middayLen < ce
        ? [
            [cs, lunchMin],
            [lunchMin + middayLen, ce],
          ]
        : [[cs, ce]];
    // A commitment is obligated by definition, but its tags can add social
    // and/or leisure (the team dinner, community service) — the balance lens
    // counts those without moving the minutes out of the obligated budget.
    const cNatures: NatureTag[] = c.natures?.length
      ? [...new Set(["obligation" as const, ...c.natures])]
      : ["obligation"];
    segs.forEach(([s, e], j) => {
      blocks.push({
        uid: segs.length > 1 ? `${baseUid}-${j}` : baseUid,
        title: cap(c.label),
        kind: "work",
        activityType: cNatures.includes("leisure") ? "leisure" : "focus",
        rrule: rruleFor(c.days),
        startLocal: clock(s),
        durationMin: Math.max(15, e - s),
        energyRequirement: requirementFor(
          cNatures.includes("leisure") ? "leisure" : "focus",
        ),
        value: 0.7,
        recommendation: c.location
          ? `${cap(c.label)} — at ${c.location}.`
          : `${cap(c.label)}.`,
        natures: cNatures,
        ...(c.appeal ? { appeal: c.appeal } : {}),
      });
    });
    // Reserve the commute buffer around the commitment so nothing is scheduled
    // into the time it takes to get there and back. A DREADED commitment is
    // hard to enter (extra lead-in — the wall is at the door) but fast to
    // leave (escape, no reset period), so only its START pads further; its
    // end is also a poor momentum anchor (tracked below).
    const commute = c.commuteMin ?? 0;
    const leadIn =
      profile.focusStyle?.activation === "hard" && c.appeal === "dread"
        ? FOCUS_TUNING.dreadLeadInMin
        : 0;
    markBusy(c.days, cs - commute - leadIn, ce + commute);
    if (c.appeal === "dread") {
      for (const d of c.days) dreadEnds[d].push(ce + commute);
    }
  });

  // Wind down (daily) — a consistent pre-sleep routine is one of the
  // best-evidenced sleep-hygiene levers (Irish et al. 2015).
  const wdS = sleep - 60;
  blocks.push({
    uid: "wind-down",
    title: "Wind down",
    kind: "personal",
    activityType: "rest",
    rrule: "FREQ=DAILY",
    startLocal: clock(wdS),
    durationMin: 45,
    energyRequirement: requirementFor("rest"),
    value: 0.4,
    recommendation:
      "Wind down gently — dim the lights, ease off screens. Protecting sleep protects tomorrow.",
  });
  markBusy(ORDER, wdS, sleep);

  // Representative energy curve (circadian shape is date-independent). A
  // declared peak-focus window boosts it the same way it boosts the live
  // curve, so demanding work is routed INTO the window (ATTENTION_STYLE §6).
  const curve = applyFocusWindow(
    baselineEnergy(profile, "2026-06-15"),
    profile.focusStyle?.focusWindow,
  );

  // Attention-style dials (docs/ATTENTION_STYLE.md; unset = today's exact
  // behavior). `optimistic` doubles the transition gap (§5 — variance beats
  // bias); the loadShape and activation terms join the scorer below.
  const dials = dialsOf(profile);
  const gap =
    dials.timeSense === "optimistic" ? FOCUS_TUNING.optimisticGapMin : GAP;
  // Padded spans of already-placed goals per weekday, remembered with their
  // category so the loadShape term can interleave or consolidate (§4).
  const placedGoals: Record<
    Weekday,
    { s: number; e: number; category: GoalCategory }[]
  > = { MO: [], TU: [], WE: [], TH: [], FR: [], SA: [], SU: [] };

  // The window a goal should land in: the user's pick, else the category's
  // research-backed default (ENERGY_MODEL §6).
  const effectiveWindow = (goal: Goal): TimeWindow =>
    goal.preferredWindow !== "anytime"
      ? goal.preferredWindow
      : GOAL_CONFIG[goal.category].defaultWindow;

  const windowBand = (w: TimeWindow): Interval => {
    switch (w) {
      case "morning":
        return [wake, wake + L * 0.25];
      case "midday":
        return [wake + L * 0.25, wake + L * 0.5];
      case "afternoon":
        return [wake + L * 0.5, wake + L * 0.75];
      case "evening":
        return [wake + L * 0.75, sleep];
      default:
        return [wake, sleep];
    }
  };

  // The end of the longest obligation (≥6 h) — leisure prefers landing after it
  // on working days (don't spend scarce pre-work minutes on optional fun).
  const longDayEnd = (profile.commitments ?? []).reduce((acc, c) => {
    const cs = parseClock(c.start);
    let ce = parseClock(c.end);
    if (ce <= cs) ce += 1440;
    return ce - cs >= 360 && c.days.length ? Math.max(acc, ce) : acc;
  }, 0);

  // Place goals most-constrained first (specific window, higher demand, longer).
  // `?? []` throughout this function: the fields carry zod defaults, but the
  // engine also runs against on-device rows written by older builds, and a
  // profile missing `goals` must degrade to a day with no goals rather than
  // throw in the middle of building one. Reachable through the exported
  // `weeklyCapacity` / `placeProjectBlocks`, not only through expandSchedule.
  const sorted = [...(profile.goals ?? [])].sort((a, b) => {
    const aw = effectiveWindow(a) !== "anytime" ? 1 : 0;
    const bw = effectiveWindow(b) !== "anytime" ? 1 : 0;
    if (aw !== bw) return bw - aw;
    const ar = GOAL_CONFIG[a.category].energyReq;
    const br = GOAL_CONFIG[b.category].energyReq;
    if (ar !== br) return br - ar;
    return b.durationMin - a.durationMin;
  });

  for (const goal of sorted) {
    const cfg = GOAL_CONFIG[goal.category];
    const wantDays = goal.byDays?.length
      ? goal.byDays
      : spreadDays(goal.cadencePerWeek);
    const dur = goal.durationMin;
    const commute = goal.commuteMin ?? 0;
    const pad = commute + gap;
    // Hard-to-start goals (derived activation cost) only matter when the
    // activation dial says starting is the expensive part (§1).
    const highActivation =
      dials.activation === "hard" &&
      activationCostOf({
        category: goal.category,
        natures: goal.natures,
        appeal: goal.appeal,
      }) >= FOCUS_TUNING.activationCostHigh;
    const latest = sleep - cfg.avoidBeforeSleepMin;
    const win = effectiveWindow(goal);
    const [wb0, wb1] = windowBand(win);
    const leisureish =
      cfg.activityType === "leisure" || cfg.activityType === "rest";
    // Find the best slot covering as many of `days` as possible at ONE clock
    // time (coverage first, comfort second). The 5-minute step matters: a
    // 15-minute grid walks straight past the only span wide pads leave open.
    // `band` restricts candidates to slots whose midpoint falls inside it —
    // the window-first pass below.
    const findSlot = (
      days: Weekday[],
      dur: number,
      band?: Interval,
    ): { s: number; days: Weekday[]; score: number } | null => {
      let best: { s: number; days: Weekday[]; score: number } | null = null;
      // The slot must leave room for commute + a transition gap on both sides.
      for (
        let s = wake + commute;
        s + dur + commute <= Math.min(dayEnd, latest);
        s += 5
      ) {
        const e = s + dur;
        if (band && (s + dur / 2 < band[0] || s + dur / 2 > band[1])) continue;
        const freeDays = days.filter((d) => isFree(busy[d], s - pad, e + pad));
        if (freeDays.length === 0) continue; // never "place" onto zero days
        if (!freeDays.length) continue;
        const mid = s + dur / 2;
        const en = energyAt(curve, mid % 1440);
        // Demand-matching: high-demand goals want high-energy slots, restful ones
        // want the valleys, flexible ones sit near the middle, and creative work
        // wants the OFF-peak — low-ish but still awake — where insight flows best
        // (the synchrony effect, Wieth & Zacks 2011), not the deep rest valley.
        const energyScore =
          cfg.energyBias === "high"
            ? en
            : cfg.energyBias === "low"
              ? 1 - en
              : cfg.energyBias === "creative"
                ? 1 - Math.abs(en - 0.35)
                : 1 - Math.abs(en - 0.5);
        const inWindow = mid >= wb0 && mid <= wb1 ? 1 : 0;
        // Within a chosen window, prefer its center (replaces the old
        // earliest-wins tiebreak that crammed goals into the early morning).
        const centerCloseness =
          win === "anytime" || wb1 <= wb0
            ? 0
            : 0.5 *
              Math.max(
                0,
                1 - Math.abs(mid - (wb0 + wb1) / 2) / ((wb1 - wb0) / 2),
              );
        // Prefer slots that abut existing blocks — fewer awkward slivers of time.
        const dayBusy = busy[freeDays[0]];
        const adjacency = dayBusy.some(
          ([a, b]) =>
            Math.abs(s - pad - b) <= 5 || Math.abs(a - (e + pad)) <= 5,
        )
          ? 0.25
          : 0;
        // Behavioral momentum (§1, Mace 1988): hard-to-start work earns a bonus
        // for starting directly AFTER an already-placed block — direction only,
        // never before. 0 unless the activation dial is "hard".
        const momentum =
          highActivation &&
          dayBusy.some(
            ([, b]) =>
              Math.abs(s - pad - b) <= 5 &&
              !dreadEnds[freeDays[0]].some((d) => Math.abs(d - b) <= 1),
          )
            ? FOCUS_TUNING.anchorAfterBonus
            : 0;
        // Load shape (§4): shorter-varied interleaves (same-category adjacency
        // penalized), fewer-longer consolidates (rewarded). 0 when unset.
        const sameCategoryNear =
          dials.loadShape != null &&
          placedGoals[freeDays[0]].some(
            (g) =>
              g.category === goal.category &&
              (Math.abs(s - pad - g.e) <= 5 || Math.abs(g.s - (e + pad)) <= 5),
          );
        const shapeTerm = !sameCategoryNear
          ? 0
          : dials.loadShape === "shorter-varied"
            ? -FOCUS_TUNING.sameCategoryAdjacency
            : FOCUS_TUNING.sameCategoryAdjacency;
        // On long-obligation days, optional leisure belongs after the workday —
        // don't spend the scarce pre-work morning on it.
        const eveningBonus =
          leisureish && longDayEnd > 0 && s >= longDayEnd ? 0.5 : 0;
        // Post-lunch dip (Monk 2005): keep high-demand goals out of the trough.
        // With activation "hard" the trough is avoided for ALL hard-to-start
        // goals regardless of energy bias (§1).
        const dipPenalty =
          (cfg.energyBias === "high" || highActivation) &&
          mid >= lunchMin + 30 &&
          mid <= lunchMin + 150
            ? 0.35
            : 0;
        const score =
          inWindow * 3 +
          energyScore +
          centerCloseness +
          adjacency +
          momentum +
          shapeTerm +
          eveningBonus -
          dipPenalty;
        if (
          !best ||
          freeDays.length > best.days.length ||
          (freeDays.length === best.days.length && score > best.score)
        ) {
          best = { s, days: freeDays, score };
        }
      }
      return best;
    };

    // Cover the DECLARED cadence, not just one clock time: the user's cadence
    // is canonical, so when no single time fits every wanted day (a 9-5 plus
    // an evening practice leaves weekends on a different rhythm), the same
    // practice lands at different times on the remaining days — up to a few
    // sittings, consistency over sameness (Lally 2010: automaticity grows
    // with repetition frequency — skipped days are lost repetitions; Cepeda
    // 2006: distributed practice beats massed for retention/skill).
    // With loadShape "shorter-varied" a day that can't fit the full length
    // gets a shorter burst instead of a silent skip (never below
    // minBlockShortMin, and only on the dial — session length is user-set).
    // Window FIRST, coverage within it: a slot inside the goal's window (the
    // user's explicit pick, else the category default) always beats an
    // out-of-window slot, even one covering more days at a single clock time —
    // the sitting loop below recovers coverage at other times, and honest
    // shortfall beats daily gaming at 8:40 in the morning. The full-day scan
    // is the fallback when the window has no room at all, and the whole rule
    // for the last sitting (coverage backstop).
    const findSlotPreferWindow = (
      days: Weekday[],
      d: number,
      sitting: number,
    ): { s: number; days: Weekday[]; score: number } | null =>
      // The LAST sitting drops the band restriction outright: a fragmented
      // window can eat sittings one day at a time, and the cap must never
      // strand days the plain full-day scan would still cover.
      sitting >= 3
        ? findSlot(days, d)
        : (findSlot(days, d, [wb0, wb1]) ?? findSlot(days, d));
    let remaining = wantDays;
    let sitting = 0;
    while (remaining.length && sitting < 4) {
      let hit = findSlotPreferWindow(remaining, dur, sitting);
      let sessDur = dur;
      if (!hit && dials.loadShape === "shorter-varied") {
        const burst = Math.max(
          FOCUS_TUNING.minBlockShortMin,
          Math.ceil(dur / 2 / 5) * 5,
        );
        if (burst < dur) {
          hit = findSlotPreferWindow(remaining, burst, sitting);
          if (hit) sessDur = burst;
        }
      }
      if (!hit) break; // the rest genuinely doesn't fit — `goalCoverage` says so
      sitting += 1;
      blocks.push(goalBlock(goal, hit.s, hit.days, sitting, sessDur));
      markBusy(hit.days, hit.s - pad, hit.s + sessDur + pad);
      if (goal.appeal === "dread") {
        for (const d of hit.days) dreadEnds[d].push(hit.s + sessDur + pad);
      }
      for (const d of hit.days) {
        placedGoals[d].push({
          s: hit.s - pad,
          e: hit.s + sessDur + pad,
          category: goal.category,
        });
      }
      remaining = remaining.filter((d) => !hit.days.includes(d));
    }
  }

  return blocks;
}

/**
 * Honest per-goal coverage: how many of the declared weekly days the base
 * schedule actually holds (union across sittings). The cadence is the user's
 * call, so a shortfall is surfaced, never silently absorbed.
 */
export function goalCoverage(
  profile: OnboardingProfile,
): { label: string; want: number; got: number }[] {
  const blocks = buildBaseSchedule(profile);
  return profile.goals.map((g) => {
    const want = g.byDays?.length
      ? new Set(g.byDays).size
      : Math.max(1, Math.min(7, Math.round(g.cadencePerWeek)));
    const got = new Set(
      blocks
        .filter((b) => b.goal === g.label)
        .flatMap((b) => daysOfRrule(b.rrule)),
    ).size;
    return { label: g.label, want, got };
  });
}

/** Goal labels the engine couldn't fit anywhere in the week ("didn't fit" advisory). */
export function unplacedGoals(profile: OnboardingProfile): string[] {
  const placed = new Set(
    buildBaseSchedule(profile)
      .map((b) => b.goal)
      .filter(Boolean),
  );
  return profile.goals.map((g) => g.label).filter((l) => !placed.has(l));
}

/** Pick the effective schedule version for `date`: highest priority whose range covers it. */
export function resolveSchedule(
  versions: ScheduleVersion[],
  date: string,
): ScheduleVersion | null {
  const covering = versions.filter(
    (v) =>
      v.validFrom <= date && (v.validUntil == null || date <= v.validUntil),
  );
  if (covering.length === 0) return null;
  return covering.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (a.validFrom !== b.validFrom) return a.validFrom < b.validFrom ? 1 : -1;
    // Same-day saves tie on (priority, validFrom) — the newest one wins.
    return a.createdAt < b.createdAt ? 1 : -1;
  })[0];
}

function toPlanBlock(
  rb: RecurringBlock,
  date: string,
  curve: number[],
  recurring: boolean,
): PlanBlock {
  const startMin = parseClock(rb.startLocal);
  // 1440, not 1439. The old ceiling quietly shaved a minute off anything running
  // to midnight — including imported events, which `externalEventAnchors` has
  // already clamped to end at exactly 00:00, so a 23:00–24:00 meeting came out
  // as 23:00–23:59. Pendi does not shrink what it does not own, and a minute is
  // still a minute. `isoAt` folds 1440 to "00:00"; every consumer either unfolds
  // into the waking frame (`unfold(minutesOfISO(end))` → 1440) or wraps
  // (`durationMin`), so it reads as midnight rather than as the day's start.
  // ...EXCEPT when that would land back on the start. `isoAt` folds 1440 to
  // "00:00", so a block starting at 00:00 and running the whole day renders
  // start === end, and `durationMin` reads that wrap as ZERO. A full-day import
  // (the common ICS spelling of an all-day event as DATE-TIME, so `allDay` is
  // false) would then contribute nothing to the balance, be skipped by the
  // conflict pass, yield an empty busy interval — and the placer would treat a
  // completely booked day as free. One minute short of midnight is the honest
  // reading there; every other case keeps the true 1440.
  const rawEnd = Math.min(startMin + rb.durationMin, 1440);
  const endMin = rawEnd % 1440 === startMin ? 1439 : rawEnd;
  return {
    id: `${date}-${rb.uid}`,
    uid: rb.uid,
    recurring,
    title: rb.title,
    start: isoAt(date, startMin),
    end: isoAt(date, endMin),
    kind: rb.kind,
    energy: bandFor(energyAt(curve, startMin)),
    recommendation: rb.recommendation,
    activityType: rb.activityType,
    category: rb.category,
    interest: rb.goal,
    energyRequirement: rb.energyRequirement,
    expectedEnergyDelta: defaultDelta(rb.activityType),
    value: rb.value,
    ...(rb.caffeineMg ? { caffeineMg: rb.caffeineMg } : {}),
    ...(rb.natures?.length ? { natures: rb.natures } : {}),
    ...(rb.appeal ? { appeal: rb.appeal } : {}),
    // Only ride along when actually asked for: the notification queue reads a
    // resolved day, and an explicit `false` on every block would be noise.
    ...(rb.notifyAtStart ? { notifyAtStart: true } : {}),
    ...(rb.notifyAtStart && rb.notifyLeadMin != null
      ? { notifyLeadMin: rb.notifyLeadMin }
      : {}),
    // Provenance. This function builds its result from a hand-enumerated field
    // list rather than a spread, so anything not named here is dropped — and
    // `origin` is optional at every hop, which means `tsc` would never have said
    // a word about it. Absent on a Pendi-owned block, which is almost all of
    // them, so it stays conditional rather than becoming an empty object.
    ...(rb.origin ? { origin: rb.origin } : {}),
  };
}

/** Options for per-day expansion. */
export interface ExpandOptions {
  /** Today's tracked-media releases — at most one gets a suggested watch slot. */
  releases?: MediaRelease[];
  /**
   * Compact device-health summary (docs/ENERGY_MODEL.md §2b) — calibrates
   * the curve (grogginess, sleep/readiness multipliers, observed workouts).
   * Request-scoped; only applies to the local day it was captured on.
   */
  health?: HealthSnapshot;
  /** Tomorrow's one-off wake override ("HH:MM"), when one exists — echoed
   *  on the plan so tonight's bedtime can back-plan from it. */
  nextWakeOverride?: string;
  /** Active pursuits (docs/GOALS.md) — a near-finish one may get a suggested
   *  evening session; the day's quota report reads the user's quotas. */
  pursuits?: Pursuit[];
  /** Active projects (docs/PROJECTS.md) — the day mirrors the ideal timeline:
   *  every session the fill plans for this date lands as a block. */
  projects?: Project[];
  /** Steps per project id — the dependency DAG the capacity fill reads. */
  projectSteps?: Record<string, ProjectStep[]>;
  /** Group projects: which steps belong on THIS user's day (assignee-aware).
   *  Absent = every step (single-user behavior, unchanged). */
  myProjectStep?: (s: ProjectStep) => boolean;
  /** The real "today" anchoring the project fill (defaults to `date`), so a
   *  future day's plan shows THAT day's planned sessions, never a restart. */
  projectsRefDate?: string;
  /** Group projects: member-parallel session windows per project id — the
   *  allocation's walk, preferred over the single-resource fill so the day
   *  and the project timeline can never disagree. */
  projectAllocWindows?: Record<
    string,
    NonNullable<ProjectAllocation["windows"]>
  >;
  /** User-logged actuals (social / you-time) for THIS cycle — reality over
   *  allotment for unmet-need detection, so a logged cycle isn't nudged
   *  "under" against the plan (docs/GOALS.md). */
  actuals?: CycleActuals;
  /** Minutes since local midnight at request time — pass ONLY when `date` is
   *  the user's current day. Floors the engine-suggested placements (pursuit /
   *  release / practice / nap) so a re-expansion never plants a suggestion
   *  before now. Pre-wake (`nowMin < wake`) means the day hasn't started and
   *  applies no floor. Fixed schedule blocks and user-pinned positions are
   *  untouched — reality that already happened stays on the timeline. */
  nowMin?: number;
  /**
   * Notes from work the CALLER did before expansion, merged into the day's
   * `conflictNotes` — today, {@link ExternalEventAnchors.notes}, the honest
   * admission that the per-day import ceiling dropped events.
   *
   * The engine cannot derive these. An event the ceiling dropped never becomes
   * an override, so by the time `expandSchedule` sees the day it has left no
   * trace at all; the only place that knows is the code that did the dropping.
   */
  externalNotes?: string[];
  /**
   * `PlanConflict.id`s the user answered `distinct` — "not the same meeting".
   *
   * Threaded through to {@link detectPlanConflicts} so a settled duplicate
   * question stops suppressing the real double-booking underneath it. The engine
   * cannot know this: decisions are persisted per user, and this pass is pure.
   */
  distinctPairs?: ReadonlySet<string>;
}

/** The per-date wake override rides the override system as uid `wake`. */
export const WAKE_OVERRIDE_UID = "wake";

/** Extract the one-off wake time ("HH:MM") from a day's overrides. */
export function wakeOverrideOf(overrides: DayOverride[]): string | undefined {
  const o = overrides.find(
    (x) => x.uid === WAKE_OVERRIDE_UID && x.op === "modify",
  );
  return o?.patch?.startLocal ?? undefined;
}

// ── SHA-256, in plain TypeScript ────────────────────────────────────────────
//
// The engine runs unchanged on the server AND on-device inside a webview, so it
// cannot reach for `node:crypto`; `crypto.subtle` is the other candidate and it
// is async, which every caller here is not. FIPS 180-4 is 60 lines, so it lives
// here rather than pulling a dependency into a package whose whole point is that
// it has none. Used for one thing only — the imported-event uid — and never for
// anything security-bearing.

/** Round constants: the first 32 bits of the fractional parts of the cube roots
 *  of the first 64 primes (FIPS 180-4 §4.2.2). */
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** UTF-8 bytes of a string. Hand-rolled rather than `TextEncoder`, which is a
 *  host global this package's `lib` does not declare. Surrogate pairs are joined
 *  first, so an emoji in a foreign UID hashes as one code point. */
const utf8Bytes = (s: string): number[] => {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (next - 0xdc00);
        i++;
      }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else if (c < 0x10000) {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    } else {
      out.push(
        0xf0 | (c >> 18),
        0x80 | ((c >> 12) & 0x3f),
        0x80 | ((c >> 6) & 0x3f),
        0x80 | (c & 0x3f),
      );
    }
  }
  return out;
};

const rotr = (x: number, n: number): number =>
  ((x >>> n) | (x << (32 - n))) >>> 0;

/** Lowercase hex SHA-256 of a string's UTF-8 bytes. */
export function sha256Hex(input: string): string {
  const msg = utf8Bytes(input);
  const bitLen = msg.length * 8;
  msg.push(0x80);
  while (msg.length % 64 !== 56) msg.push(0);
  const hi = Math.floor(bitLen / 0x1_0000_0000);
  const lo = bitLen >>> 0;
  msg.push(
    (hi >>> 24) & 0xff,
    (hi >>> 16) & 0xff,
    (hi >>> 8) & 0xff,
    hi & 0xff,
  );
  msg.push(
    (lo >>> 24) & 0xff,
    (lo >>> 16) & 0xff,
    (lo >>> 8) & 0xff,
    lo & 0xff,
  );

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  for (let off = 0; off < msg.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      const p = off + i * 4;
      w[i] =
        ((msg[p] << 24) |
          (msg[p + 1] << 16) |
          (msg[p + 2] << 8) |
          msg[p + 3]) >>>
        0;
    }
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15];
      const b = w[i - 2];
      const s0 = (rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)) >>> 0;
      const s1 = (rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h[0];
    let b = h[1];
    let c = h[2];
    let d = h[3];
    let e = h[4];
    let f = h[5];
    let g = h[6];
    let hh = h[7];
    for (let i = 0; i < 64; i++) {
      const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const t1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }
  let out = "";
  for (const x of h) out += x.toString(16).padStart(8, "0");
  return out;
}

/**
 * Uid prefix carried by every plan block materialized from an imported external
 * calendar event.
 *
 * THIS PREFIX IS A CROSS-SYSTEM CONTRACT, not a cosmetic label. The outbound
 * `.ics` feed FILTERS IT OUT of everything it publishes: without that filter a
 * user who both imports their work calendar and subscribes their work calendar
 * to Pendi's feed would see every event echoed back at them, duplicating
 * forever. Producer (this file) and consumer (the feed serializer) must agree on
 * the literal string, so it lives here once and is imported, never re-typed.
 */
export const EXTERNAL_EVENT_UID_PREFIX = "extcal-";

/** True for a block that came FROM an external calendar (never publish these). */
export const isExternalEventUid = (uid: string): boolean =>
  uid.startsWith(EXTERNAL_EVENT_UID_PREFIX);

/**
 * The stable plan-block uid for one imported occurrence — `extcal-` plus the
 * first 20 hex characters of `sha256(foreignUid)`.
 *
 * **Keyed on the FOREIGN uid alone, deliberately not on the source.** RFC 5545
 * §3.8.4.7 makes `UID` globally unique for the event it identifies, so the same
 * real meeting carries the same `UID` on every calendar it reaches. Keying on
 * `(sourceId, uid)` therefore turned one standup into two blocks stacked on top
 * of each other the moment somebody connected both their work and their personal
 * calendar. The source says which mailbox an invite landed in; it does not say
 * which meeting it is. Which source(s) a block came from is not lost — it moves
 * to `origin.sources`, where it belongs, and one block can name several.
 *
 * **Hashed rather than sanitized.** This string rides through DOM keys, URLs and
 * override lookups, so it has to stay inside `[A-Za-z0-9._-]`. The old
 * `replace(/[^A-Za-z0-9._-]+/g, "_")` bought that with a function that is not
 * injective: two foreign uids differing only in stripped characters produced one
 * uid, and the de-dupe then dropped whichever arrived second without a word to
 * anyone. A hash is charset-safe by construction, and 80 bits is many orders of
 * magnitude past where a day's worth of events could collide.
 *
 * `sourceId` is accepted and IGNORED, so every existing call site keeps
 * compiling and keeps meaning the same thing.
 */
export const externalEventUid = (e: {
  uid: string;
  sourceId?: string;
}): string => `${EXTERNAL_EVENT_UID_PREFIX}${sha256Hex(e.uid).slice(0, 20)}`;

/**
 * The uid this occurrence WOULD have had under the pre-hash `(sourceId, uid)`
 * scheme.
 *
 * MIGRATION SHIM, and the only reason it exists: a user's persisted `exclude`
 * rows (and the `modify` rows the API coerces an external `add` into) reference
 * the OLD string. Switching the scheme without matching it would orphan every
 * one of them, and somebody who dismissed a meeting yesterday would watch it
 * come back today — the precise flavour of silent breakage that teaches people
 * their planner does not remember what they told it.
 *
 * Safe to delete a release after the hashed scheme ships, once no live override
 * row can still be carrying an old uid. Delete this function and its use in
 * {@link externalEventAnchors} together.
 */
export const externalEventLegacyUid = (e: {
  sourceId: string;
  uid: string;
}): string =>
  `${EXTERNAL_EVENT_UID_PREFIX}${`${e.sourceId}-${e.uid}`.replace(
    /[^A-Za-z0-9._-]+/g,
    "_",
  )}`;

/** Hard ceiling on imported anchors per day — a runaway feed must not be able
 *  to bury the day under thousands of blocks. Exported because the note that
 *  admits the ceiling bit has to be able to say what the number is. */
export const MAX_EXTERNAL_EVENTS_PER_DAY = 60;

/** Label for a source the caller could not name. A block still knows it came
 *  from somewhere, and missing provenance never becomes the reason a day fails
 *  to render. */
export const UNNAMED_CALENDAR_SOURCE = "Calendar";

export interface ExternalEventOverrideOptions {
  /** Uids the user explicitly hid for this day (their `exclude` overrides).
   *  Imported events are mirrors of a foreign calendar, but "not on MY day"
   *  stays the user's call. */
  excludedUids?: ReadonlySet<string>;
  /**
   * Source ids whose events may anchor the day. Omitted = no filtering (every
   * event passed in counts). Callers that read events by `(user, date)` — which
   * is every caller, because that is the only indexed query — MUST pass this,
   * built from the user's sources with `enabled !== false`: a disabled source
   * keeps its rows (so re-enabling is instant and costs no re-sync) and the
   * only thing "off" can mean is "stop shaping my days".
   */
  enabledSourceIds?: ReadonlySet<string>;
  /**
   * `calendar_source.id` → that source's user-given label ("Work", "Family"),
   * for the `origin` every injected block carries. The engine has no way to
   * look a name up — it never sees the source rows — so the caller that already
   * loaded them to build `enabledSourceIds` supplies both from the same read.
   * Ids missing from the map fall back to {@link UNNAMED_CALENDAR_SOURCE}.
   */
  sourceNames?: ReadonlyMap<string, string>;
  /**
   * `PlanConflict.id`s the user answered `merged` — "these two imported events
   * are the same real meeting". Each one folds its pair into a SINGLE anchor
   * carrying both calendars in `origin.sources`.
   *
   * Without this the answer is suppression-only: the question stops being asked
   * and the day still shows two blocks, which is the opposite of what the user
   * just said. Ids are built with `planConflictId`, so they match whatever the
   * detector emitted and whatever the decision row stored.
   */
  mergedPairs?: ReadonlySet<string>;
  /** Ceiling on injected anchors (defaults to {@link MAX_EXTERNAL_EVENTS_PER_DAY}). */
  max?: number;
}

/** What {@link externalEventAnchors} produces: the day's imported anchors, plus
 *  anything the user has to be told about how they were built. */
export interface ExternalEventAnchors {
  /** In-memory `add` overrides — ONE per distinct real meeting, however many
   *  calendars delivered it. */
  overrides: DayOverride[];
  /** Lines for `GeneratedDayPlan.conflictNotes`. Today there is exactly one
   *  thing worth saying: the per-day ceiling bit and some events are not on the
   *  timeline. Pass them through {@link ExpandOptions.externalNotes} — the
   *  engine cannot derive them, because a dropped event leaves no trace in the
   *  overrides it never became. */
  notes: string[];
}

/**
 * Imported calendar occurrences → **in-memory, never-persisted** `add` overrides
 * for one day, so the planner treats the user's real calendar as that day's
 * fixed anchors and schedules AROUND it.
 *
 * WHY OVERRIDES AND NOT SOMETHING ELSE — both alternatives are wrong:
 *
 *  - **Not `profile.commitments`.** The profile controller rebuilds the base
 *    schedule from scratch on every save, so anything not derivable from
 *    `buildBaseSchedule`'s inputs evaporates on the next Life-tab autosave. And
 *    a `Commitment` is a weekly days+start+end shape — it cannot express "this
 *    one Tuesday at 14:00".
 *  - **Not PERSISTED `DayOverride` rows.** Persisted overrides are part of the
 *    user's own plan and therefore flow into the outbound `.ics` feed, which
 *    would echo every imported event straight back out of Pendi. Keeping these
 *    purely in-memory means the feed physically cannot see them, with the uid
 *    prefix as a second line of defence.
 *
 * The blocks land FIXED because they arrive as `add`s and are therefore
 * `recurring: false`, which satisfies `isFixedBlock` (resolve-day.ts) on its
 * own. Mobile anchors (wind-down, meals, gentle start) and goal blocks then
 * yield to them, which is exactly the commitment behaviour. They are
 * deliberately NOT stamped `kind: "work"`: that adds nothing to fixedness and
 * would count an imported personal calendar as obligated work in the balance.
 *
 * ALL-DAY EVENTS ARE DELIBERATELY SKIPPED. "Vacation", "Bob's birthday" and
 * "Sprint 14" carry no time commitment; injecting one as a 24-hour fixed block
 * would erase the entire day's plan. They remain readable as `ExternalEvent`s;
 * they just do not reserve time.
 *
 * ONE MEETING IS ONE ANCHOR, whatever it arrived on. Occurrences sharing a
 * foreign UID are one real event (RFC 5545 §3.8.4.7) and are MERGED into a
 * single override whose `origin.sources` names every calendar that delivered it
 * — see {@link externalEventUid}. The earliest-starting occurrence supplies the
 * block's time and title; a second copy contributes its source and nothing else,
 * because two calendars that disagree about a meeting's time are still one
 * meeting, and picking a winner is the only honest option that does not invent a
 * span neither calendar sent.
 */
/** Every kind a "same event" answer can be recorded against. */
const CONFLICT_KINDS = ["suspected_duplicate", "double_booked"] as const;

/** Do these two groups occupy any of the same minutes today? */
function spansOverlap(
  a: ExternalEvent[] | undefined,
  b: ExternalEvent[] | undefined,
): boolean {
  if (!a?.length || !b?.length) return false;
  const span = (g: ExternalEvent[]): [number, number] => [
    Math.min(...g.map((e) => minutesOfISO(e.start))),
    Math.max(
      ...g.map((e) =>
        e.end.slice(0, 10) === e.start.slice(0, 10)
          ? minutesOfISO(e.end)
          : 1440,
      ),
    ),
  ];
  const [as_, ae] = span(a);
  const [bs, be] = span(b);
  return as_ < be && bs < ae;
}

/**
 * Fold groups the user has declared to be the same real meeting.
 *
 * Cross-source reconciliation already merges on the foreign UID, which RFC 5545
 * makes globally unique — but some bridges rewrite UIDs, so the same meeting can
 * arrive twice under different ones. The detector raises that as a
 * `suspected_duplicate` and NEVER merges on the similarity alone; this is where
 * the user's "yes, same event" is honoured.
 *
 * Union-find, so a chain (a~b, b~c) collapses to one anchor rather than two.
 * The survivor is the lexicographically smallest uid, matching how
 * `planConflictId` sorts, so the surviving block is stable day to day — a
 * different survivor each morning would orphan the exclude overrides written
 * against it.
 */
function foldMergedPairs(
  groups: Map<string, ExternalEvent[]>,
  mergedPairs?: ReadonlySet<string>,
): Map<string, ExternalEvent[]> {
  if (!mergedPairs?.size || groups.size < 2) return groups;

  const uids = [...groups.keys()];
  const parent = new Map(uids.map((u) => [u, u]));
  const find = (u: string): string => {
    let r = u;
    while (parent.get(r) !== r) r = parent.get(r) as string;
    return r;
  };
  for (let i = 0; i < uids.length; i++) {
    for (let j = i + 1; j < uids.length; j++) {
      const a = uids[i] as string;
      const b = uids[j] as string;
      // BOTH kinds. The sheet offers "these are the same event" whenever every
      // side is imported, and that branch is reached for `double_booked` far
      // more often than for `suspected_duplicate` — two overlapping imports fall
      // to double_booked whenever they share a source, their titles score under
      // the similarity threshold, or the overlap covers under half of either.
      // Matching only the duplicate spelling stored the answer, stopped the
      // question, and left the day showing two blocks forever.
      if (
        !CONFLICT_KINDS.some((k) => mergedPairs.has(planConflictId(k, [a, b])))
      ) {
        continue;
      }
      // Same MEETING, not necessarily the same OCCURRENCE. The decision is
      // permanent and not date-scoped, so on a day where the two land hours
      // apart they are two different sittings and folding would silently delete
      // one — a real commitment gone, with no note. Only fold what actually
      // overlaps today.
      if (!spansOverlap(groups.get(a), groups.get(b))) continue;
      const ra = find(a);
      const rb = find(b);
      if (ra === rb) continue;
      // Smallest uid wins, so the survivor does not depend on iteration order.
      parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
    }
  }

  const out = new Map<string, ExternalEvent[]>();
  for (const [uid, members] of groups) {
    const root = find(uid);
    const g = out.get(root);
    if (g) g.push(...members);
    else out.set(root, [...members]);
  }
  // Members drive both the anchor's time and its `origin` order, and the caller
  // takes members[0] as the meeting — so re-sort after folding, or a merged pair
  // would take its start from whichever uid happened to sort first.
  for (const g of out.values()) {
    g.sort((a, b) => (a.start < b.start ? -1 : 1));
  }
  // The per-day ceiling keeps the EARLIEST meetings, which is only true if the
  // map is still in start order after folding changed some groups' first member.
  return new Map(
    [...out.entries()].sort((x, y) =>
      (x[1][0]?.start ?? "") < (y[1][0]?.start ?? "") ? -1 : 1,
    ),
  );
}

export function externalEventAnchors(
  events: ExternalEvent[],
  opts: ExternalEventOverrideOptions = {},
): ExternalEventAnchors {
  const excluded = opts.excludedUids ?? new Set<string>();
  const enabledSources = opts.enabledSourceIds;
  const sourceNames = opts.sourceNames;
  const max = opts.max ?? MAX_EXTERNAL_EVENTS_PER_DAY;

  // Group by block uid — i.e. by foreign UID — preserving start order, so the
  // ceiling below still keeps the day's EARLIEST meetings.
  const groups = new Map<string, ExternalEvent[]>();
  for (const e of [...events].sort((a, b) => (a.start < b.start ? -1 : 1))) {
    if (e.allDay) continue;
    if (enabledSources && !enabledSources.has(e.sourceId)) continue;
    const uid = externalEventUid(e);
    const g = groups.get(uid);
    if (g) g.push(e);
    else groups.set(uid, [e]);
  }

  const folded = foldMergedPairs(groups, opts.mergedPairs);

  const out: DayOverride[] = [];
  const notes: string[] = [];
  let eligible = 0;
  let dropped = 0;
  for (const [uid, members] of folded) {
    if (excluded.has(uid)) continue;
    // MIGRATION SHIM (see {@link externalEventLegacyUid}). A dismissal saved
    // before the uid scheme changed points at `extcal-<sourceId>-<foreignUid>`,
    // so match that form too.
    //
    // EVERY contributing source has to be dismissed, not just one. In the
    // single-source case — which is essentially all of them — that is exactly
    // "honour the dismissal". In the two-source case the old scheme showed two
    // separate blocks, and hiding one of a visible pair is most often the user
    // hand-deduplicating; treating that as "hide the meeting" would make the
    // merge silently delete a real commitment, which is a far worse failure
    // than a dismissed event needing one more dismissal.
    if (
      members.length > 0 &&
      members.every((m) => excluded.has(externalEventLegacyUid(m)))
    ) {
      continue;
    }
    eligible++;
    if (out.length >= max) {
      dropped++;
      continue;
    }
    const e = members[0];
    // Every calendar that delivered this meeting, first-seen order. This is the
    // ONE place `origin` is minted; it rides the patch into `toPlanBlock` and
    // out to the timeline.
    const sources: { id: string; name: string }[] = [];
    for (const m of members) {
      if (sources.some((s) => s.id === m.sourceId)) continue;
      sources.push({
        id: m.sourceId,
        name: sourceNames?.get(m.sourceId) ?? UNNAMED_CALENDAR_SOURCE,
      });
    }
    // The UNION of every member's span, not the first member's. Same-uid members
    // always agree, so this is a no-op for ordinary cross-calendar
    // reconciliation; it matters for a user-declared fold, where taking
    // members[0] would show one calendar's time for a meeting the other puts
    // elsewhere — Pendi moving an imported event, which it must never do.
    const startMin = Math.min(...members.map((m) => minutesOfISO(m.start)));
    // An event may run past midnight (or, malformed, across days). It only owns
    // time on THIS day, so clamp the tail at the day boundary rather than
    // letting `durationMin`'s single wrap invent a plausible-looking length.
    const endMin = Math.max(
      ...members.map((m) =>
        // An event may run past midnight (or, malformed, across days). It only
        // owns time on THIS day, so clamp the tail at the boundary rather than
        // letting a single wrap invent a plausible-looking length.
        m.end.slice(0, 10) === m.start.slice(0, 10)
          ? minutesOfISO(m.end)
          : 1440,
      ),
    );
    const dur = Math.max(5, Math.min(1440, endMin - startMin));
    const title = e.title.trim() || "Calendar event";
    out.push({
      id: uid,
      date: e.date,
      uid,
      op: "add",
      source: "user",
      createdAt: new Date(0).toISOString(),
      patch: {
        title,
        startLocal: clock(startMin),
        durationMin: dur,
        origin: { sources },
        // NOT `kind: "work"`. Fixedness already holds — an `add` is
        // non-recurring, which is one of `isFixedBlock`'s two paths — so the
        // work stamp buys no immovability and would LIE to the balance lens:
        // `computeBalance` splits obligated/personal purely on `kind ===
        // "work"`, and an imported personal calendar (gym, dinner, dentist)
        // would read back as a week of obligated work. `natures:
        // ["obligation"]` is the honest signal that this is time already spoken
        // for, and it is what the focus-style lens reads.
        kind: "personal",
        activityType: "other",
        natures: ["obligation"],
        recommendation: e.location?.trim()
          ? `On your calendar, at ${e.location.trim()}. Pendi plans around it.`
          : "On your calendar. Pendi plans around it.",
      },
    });
  }

  // The ceiling used to bite in silence: the loop broke and the rest of the
  // day's calendar simply was not there, with nothing on the plan to say so. A
  // person looking at a timeline missing their afternoon deserves to know it is
  // a ceiling and not an empty calendar.
  if (dropped > 0) {
    notes.push(
      `Your calendars have ${eligible} events today — Pendi is planning around the first ${max}; ${dropped} later ${dropped === 1 ? "one isn't" : "ones aren't"} on this timeline.`,
    );
  }
  return { overrides: out, notes };
}

/**
 * {@link externalEventAnchors} without the notes — the long-standing signature,
 * kept so every existing call site works unchanged. Prefer `externalEventAnchors`
 * anywhere the day's `conflictNotes` are within reach: this form throws away the
 * one line that admits the per-day ceiling dropped events.
 */
export function externalEventOverrides(
  events: ExternalEvent[],
  opts: ExternalEventOverrideOptions = {},
): DayOverride[] {
  return externalEventAnchors(events, opts).overrides;
}

/** Where the waking day went, from the day's final blocks. */
function computeBalance(
  profile: OnboardingProfile,
  blocks: PlanBlock[],
): DayBalance {
  const { wake, sleep } = awakeWindow(profile);
  const waking = sleep - wake;

  /**
   * Minutes each block contributes, counting every minute of the day exactly
   * ONCE and attributing it to the INNERMOST block covering it.
   *
   * Every share below used to sum raw durations, which double-counts anything
   * nested. A project session paired `during` a commitment sits inside the
   * commitment's own block, so a 435-minute workday with a 60-minute session
   * in it reported 495 obligated minutes — an hour the person never worked.
   * A session hosted in a leisure goal's block was worse than inflated: its
   * minutes counted as obligated AND the host still counted its full span as
   * leisure, so doing project work in your art hour raised Obligations without
   * lowering Leisure at all. The donut described more day than the day has.
   *
   * Innermost-wins is the rule that fixes both, and it leaves the CHILD's own
   * register to decide what its minutes are: a passion project retagged
   * `leisure` inside a leisure block gives those minutes straight back to
   * leisure, while obligated work takes them out of it. The container is not
   * asked what its guest was doing.
   *
   * Containment is by TIME rather than by `parentUid`, because the declared
   * parent is a hint the placer cannot always supply — a commitment split
   * around lunch leaves a session with no single segment enclosing it — and an
   * uncounted nesting is exactly the bug this exists to remove.
   */
  // `durationMin` rather than `end - start`: a block that runs to midnight ends
  // at "00:00", and read literally that is a span ending before it began, i.e. a
  // block contributing zero minutes to the day it fills. The single wrap is the
  // rule the rest of the engine already uses for exactly this case.
  const spans = blocks.map((b) => {
    const s = minutesOfISO(b.start);
    return [s, s + durationMin(b.start, b.end)] as const;
  });
  const effective = blocks.map((_, i) => {
    const [s, e] = spans[i]!;
    const own = Math.max(0, e - s);
    if (own <= 0) return 0;
    // Strictly SHORTER blocks fully inside this one. Strict on purpose: two
    // blocks sharing a span are not container and guest, and subtracting each
    // from the other would erase both.
    const inner: [number, number][] = [];
    for (let j = 0; j < blocks.length; j++) {
      if (j === i) continue;
      const [js, je] = spans[j]!;
      if (je - js >= own) continue;
      if (js >= s && je <= e) inner.push([js, je]);
    }
    if (!inner.length) return own;
    // Union, so two guests that overlap each other are not subtracted twice.
    inner.sort((a, b) => a[0] - b[0]);
    let covered = 0;
    let curS = inner[0]![0];
    let curE = inner[0]![1];
    for (const [ns, ne] of inner.slice(1)) {
      if (ns > curE) {
        covered += curE - curS;
        curS = ns;
        curE = ne;
      } else if (ne > curE) {
        curE = ne;
      }
    }
    covered += curE - curS;
    return Math.max(0, own - covered);
  });
  const effectiveOf = new Map<PlanBlock, number>(
    blocks.map((b, i) => [b, effective[i]!]),
  );
  const durOf = (b: PlanBlock) => effectiveOf.get(b) ?? 0;
  const obligatedMin = blocks
    .filter((b) => b.kind === "work")
    .reduce((n, b) => n + durOf(b), 0);
  const personalMin = blocks
    .filter((b) => b.kind !== "work")
    .reduce((n, b) => n + durOf(b), 0);
  // The social share: connection-kind blocks PLUS social-tagged blocks in
  // other budgets — a funeral or community service is obligated time that
  // still carries (and costs) connection.
  const connectionMin = blocks
    .filter((b) => b.kind === "connection" || b.natures?.includes("social"))
    .reduce((n, b) => n + durOf(b), 0);
  // The leisure lens: restorative-character minutes wherever they live —
  // a leisure-tagged work meetup counts; a pro gamer's focus grind doesn't.
  const leisureMin = blocks
    .filter(
      (b) => b.natures?.includes("leisure") || b.activityType === "leisure",
    )
    .reduce((n, b) => n + durOf(b), 0);
  // Body movement (WHO 2020 is a genuine whole-day guideline) and
  // deliberate practice PER STREAM (Ericsson 1993): the ~0.5–4 h envelope
  // is per skill — 3 h of piano and 2 h of drawing are two healthy streams,
  // never one "5 h" aggregate — and the workday's focus is not practice at
  // all, so commitments stay out entirely.
  const movementMin = blocks
    .filter((b) => b.kind === "movement" || b.activityType === "movement")
    .reduce((n, b) => n + durOf(b), 0);
  // Mental engagement (descriptive share, not a judged envelope): every
  // focus-character minute counts, the workday included.
  const focusMin = blocks
    .filter((b) => b.activityType === "focus")
    .reduce((n, b) => n + durOf(b), 0);
  const practiceByStream = new Map<string, number>();
  for (const b of blocks) {
    if (b.activityType !== "focus") continue;
    if (b.uid.startsWith("commit-") || b.uid.startsWith("commute-")) continue;
    const label = b.interest ?? b.title;
    practiceByStream.set(label, (practiceByStream.get(label) ?? 0) + durOf(b));
  }
  const practice = [...practiceByStream.entries()].map(([label, minutes]) => ({
    label,
    minutes,
  }));
  // Project sessions: an "of which" slice inside the obligated share, broken
  // out so the day's time views show project time as its own block (emitted
  // only when present — a projectless day's balance is byte-identical).
  // Work-kind only, so the donut can subtract it from Obligations exactly; a
  // leisure-retagged passion project already lives in the personal share.
  const projectMin = blocks
    .filter((b) => b.uid.startsWith("project-") && b.kind === "work")
    .reduce((n, b) => n + durOf(b), 0);
  return {
    sleepMin: Math.max(0, 1440 - waking),
    obligatedMin,
    personalMin,
    freeMin: Math.max(0, waking - obligatedMin - personalMin),
    connectionMin,
    leisureMin,
    movementMin,
    focusMin,
    ...(projectMin > 0 ? { projectMin } : {}),
    ...(practice.length ? { practice } : {}),
  };
}

/** Floor a suggestion window's start at "now" when expanding the current day.
 *  Pre-wake `nowMin` (early morning / past midnight) means the calendar day
 *  hasn't started, so the whole waking day is genuinely ahead — no floor. */
function floorAtNow(from: number, wake: number, nowMin?: number): number {
  return nowMin != null && nowMin >= wake ? Math.max(from, nowMin) : from;
}

/** Place at most one suggested watch block for today's releases in free evening time. */
function placeReleaseBlock(
  blocks: PlanBlock[],
  profile: OnboardingProfile,
  date: string,
  curve: number[],
  effectiveSleepMin: number,
  releases?: MediaRelease[],
  nowMin?: number,
): PlanBlock | null {
  if (!releases?.length) return null;
  const { wake, sleep, unfold } = awakeWindow(profile);
  const L = sleep - wake;
  const from = floorAtNow(wake + Math.round(L * 0.55), wake, nowMin);
  const until = Math.min(effectiveSleepMin, sleep + 120) - 15; // leave wind-down rim
  const slot = firstFreeSlot(busyIntervalsOf(blocks, unfold), from, until, 45);
  if (!slot) return null;

  const dur = Math.min(60, slot[1] - slot[0]);
  const first = releases[0];
  const more = releases.length - 1;
  const title =
    more > 0 ? "Tonight's releases" : `${first.title} — ${first.label}`;
  const names = releases
    .slice(0, 3)
    .map((r) => `${r.title} ${r.label}`)
    .join(", ");
  return {
    id: `${date}-release`,
    uid: `release-${slug(`${first.provider}-${first.externalId}-${first.label}`)}`,
    recurring: false,
    title,
    start: isoAt(date, slot[0]),
    end: isoAt(
      date,
      Math.min(slot[0] + dur, slot[0] < 1440 ? 1439 : slot[0] + dur),
    ),
    kind: "personal",
    energy: bandFor(energyAt(curve, slot[0] % 1440)),
    recommendation:
      more > 0
        ? `Fresh today: ${names}${releases.length > 3 ? "…" : ""} — pick one and enjoy it properly.`
        : `"${first.title}" ${first.label} is out today — this slot fits it nicely.`,
    activityType: "leisure",
    category: "play",
    interest: first.title,
    energyRequirement: 0.25,
    expectedEnergyDelta: defaultDelta("leisure"),
    value: 0.55,
  };
}

/**
 * Place at most one suggested REVIEW session for the rustiest eternal pursuit
 * whose recall has slipped (spaced practice — docs/research; FSRS-lite in
 * retention.ts). Eternal practices ("perfect the piano") have no finish line
 * and so otherwise get no scheduled time at all; the forgetting curve, derived
 * from the spacing of their own logged sessions, is their backing — a gentle,
 * dismissable nudge to keep a skill from going quiet, never a chore.
 */
function placePracticeReviewBlock(
  blocks: PlanBlock[],
  profile: OnboardingProfile,
  date: string,
  curve: number[],
  effectiveSleepMin: number,
  pursuits: readonly Pursuit[] | undefined,
  excluded: ReadonlySet<string>,
  nowMin?: number,
): PlanBlock | null {
  if (!pursuits?.length) return null;
  // The rustiest DUE eternal practice (lowest current recall) leads.
  const nowISO = `${date}T12:00:00Z`;
  let best: { p: Pursuit; r: number } | null = null;
  for (const p of pursuits) {
    if (p.status !== "active" || p.kind !== "eternal" || !p.log.length)
      continue;
    const uid = `practice-${slug(p.id)}`;
    if (excluded.has(uid)) continue;
    // Already has a block today (engine- or user-placed) → leave it alone.
    if (blocks.some((b) => b.uid === uid || b.interest === p.title)) continue;
    const fresh = freshnessFromSessions(
      p.log.map((e) => e.at),
      nowISO,
    );
    if (!fresh || !fresh.due) continue;
    if (!best || fresh.retrievability < best.r) {
      best = { p, r: fresh.retrievability };
    }
  }
  if (!best) return null;
  const p = best.p;

  const { wake, sleep, unfold } = awakeWindow(profile);
  const L = sleep - wake;
  // Evening, after the day's load — but never before now on the current day.
  const from = floorAtNow(wake + Math.round(L * 0.55), wake, nowMin);
  const until = Math.min(effectiveSleepMin, sleep + 120) - 15; // wind-down rim
  const slot = firstFreeSlot(busyIntervalsOf(blocks, unfold), from, until, 30);
  if (!slot) return null;

  const dur = Math.min(45, slot[1] - slot[0]);
  const pct = Math.round(best.r * 100);
  return {
    id: `${date}-practice-${slug(p.id)}`,
    uid: `practice-${slug(p.id)}`,
    recurring: false,
    title: p.title,
    start: isoAt(date, slot[0]),
    end: isoAt(date, slot[0] + dur),
    kind: "personal",
    energy: bandFor(energyAt(curve, slot[0] % 1440)),
    recommendation: `${p.title} is getting rusty (~${pct}% fresh). A short review keeps the skill sharp; only if you've got the room.`,
    activityType: "focus",
    category: "practice",
    interest: p.title,
    energyRequirement: 0.5,
    expectedEnergyDelta: defaultDelta("focus"),
    value: 0.6,
    natures: p.nature,
  };
}

/**
 * Suggest one 20-minute power nap when the device shows real sleep debt:
 * index ≥ 0.5, no nap taken yet, and a free slot exists 4–8 h after the
 * user's *anchor* wake (their "early afternoon", whatever the wall clock
 * says — a night-shift waker at 14:00 gets 18:00–22:00) that's also ≥6 h
 * before their anchor bedtime — the lowest-energy free start wins.
 * Dismissable: an `exclude` override on uid `nap` keeps it away for the day.
 */
function placeNapBlock(
  blocks: PlanBlock[],
  profile: OnboardingProfile,
  date: string,
  curve: number[],
  health: HealthSnapshot | undefined,
  excluded: Set<string>,
  nowMin?: number,
): PlanBlock | null {
  if (!healthAppliesOn(health, date) || excluded.has("nap")) return null;
  if ((health.sleepDebt?.index ?? 0) < 0.5) return null;
  if (health.naps?.length) return null; // already napped today
  const anchors = sleepAnchors(profile, health, date);
  const wake = anchors.wakeMin;
  let sleep = anchors.sleepMin;
  if (sleep <= wake) sleep += 1440;
  const from = floorAtNow(wake + 240, wake, nowMin);
  const until = Math.min(wake + 480, sleep - 360); // 4–8h after wake, ≥6h before bed
  if (until - from < 20) return null;

  const unfold = (m: number) => (m < wake ? m + 1440 : m);
  const busy = busyIntervalsOf(blocks, unfold);

  let best: number | null = null;
  let bestEnergy = Infinity;
  for (let t = Math.ceil(from / 15) * 15; t + 20 <= until; t += 15) {
    if (busy.some(([s, e]) => t < e && t + 20 > s)) continue;
    const e = energyAt(curve, t % 1440);
    if (e < bestEnergy) {
      bestEnergy = e;
      best = t;
    }
  }
  if (best == null) return null;

  return {
    id: `${date}-nap`,
    uid: "nap",
    recurring: false,
    title: "Power nap",
    start: isoAt(date, best),
    end: isoAt(date, best + 20),
    kind: "rest",
    energy: bandFor(bestEnergy),
    recommendation:
      "You're carrying some sleep debt — 20 light minutes here pays a bit back. Set an alarm so it stays a nap.",
    activityType: "rest",
    energyRequirement: 0.05,
    expectedEnergyDelta: defaultDelta("rest"),
    value: 0.5,
  };
}

/** Pretty label for a detected workout's activity type. */
function workoutLabel(activityType: string): string {
  if (activityType === "other") return "Workout";
  if (activityType === "hiit") return "HIIT";
  return activityType.charAt(0).toUpperCase() + activityType.slice(1);
}

/** Noun for notes ("your run ran through it"). */
function workoutNoun(activityType: string): string {
  const nouns: Record<string, string> = {
    running: "run",
    walking: "walk",
    cycling: "ride",
    swimming: "swim",
    hiking: "hike",
    rowing: "row",
    hiit: "HIIT session",
    yoga: "yoga session",
    strength: "strength session",
  };
  return nouns[activityType] ?? "workout";
}

/**
 * Fold the day's DETECTED workouts (device facts) into the plan:
 *  - a workout covering a planned movement block ≥50% means that block
 *    HAPPENED — it's marked done;
 *  - any other workout becomes a read-only "· detected" block so the
 *    timeline shows when the user actually trained (its energy effect comes
 *    from the workout kernel — the block itself carries none);
 *  - a non-movement block the workout ran over clearly DIDN'T happen: it
 *    relocates to the nearest free slot later today, or — when the day's
 *    full — gets an honest "let it go" note and a skipped mark;
 *  - a standalone workout ALSO credits the day's planned movement goal even
 *    when it happened at a completely different time (a 13:25 run satisfies
 *    the 19:00 Cardio block) — provided it's at least half the planned
 *    length, so a 5-minute stroll doesn't complete a training goal.
 */
function applyDetectedWorkouts(
  blocks: PlanBlock[],
  profile: OnboardingProfile,
  date: string,
  curve: number[],
  health: HealthSnapshot | undefined,
): { blocks: PlanBlock[]; notes: string[] } {
  if (!healthAppliesOn(health, date)) return { blocks, notes: [] };
  const tz = health.tzOffsetMin;
  const workouts = (health.workouts ?? []).filter(
    (w) =>
      localDateOf(w.end, tz) === date &&
      (w.durationSec || (w.end - w.start) / 1000) / 60 >= 5,
  );
  if (!workouts.length) return { blocks, notes: [] };

  const notes: string[] = [];
  const { wake, sleep } = awakeWindow(profile);
  const unfold = (m: number) => (m < wake ? m + 1440 : m);
  const spanOf = (b: PlanBlock): Interval => {
    const s = unfold(minutesOfISO(b.start));
    return [s, Math.max(s + 5, unfold(minutesOfISO(b.end)))];
  };
  const wSpans = workouts.map(
    (w) =>
      [
        unfold(localMinutesOf(w.start, tz)),
        unfold(localMinutesOf(w.end, tz)),
      ] as Interval,
  );
  const coverage = (b: PlanBlock): number => {
    const [bs, be] = spanOf(b);
    let covered = 0;
    for (const [ws, we] of wSpans) {
      covered = Math.max(covered, Math.min(be, we) - Math.max(bs, ws));
    }
    return be > bs ? covered / (be - bs) : 0;
  };

  // 1 · Movement blocks the workout covered → done; everything else covered
  //     ≥50% → displaced (it can't have happened mid-workout).
  const displaced: PlanBlock[] = [];
  let out = blocks.map((b) => {
    if (coverage(b) < 0.5) return b;
    if (b.activityType === "movement") {
      return b.outcome ? b : { ...b, outcome: "success" as const };
    }
    // Breaks and obligations survive a workout (people eat around it;
    // commitments aren't ours to contradict). The obligation nature carries
    // imported calendar anchors too — moving one would be Pendi rewriting the
    // user's real calendar, which it never does.
    if (b.kind === "break" || b.kind === "work") return b;
    if (b.natures?.includes("obligation")) return b;
    displaced.push(b);
    return b;
  });

  // 2 · Read-only fact blocks for workouts that no planned block covers.
  const factBlocks: PlanBlock[] = workouts
    .filter((_, i) => {
      const [ws, we] = wSpans[i];
      return !out.some((b) => {
        if (b.activityType !== "movement") return false;
        const [bs, be] = spanOf(b);
        const cov = Math.min(be, we) - Math.max(bs, ws);
        return be > bs && cov / (be - bs) >= 0.5;
      });
    })
    .map((w, i) => {
      const startMin = localMinutesOf(w.start, tz);
      const endMin = localMinutesOf(w.end, tz);
      return {
        id: `${date}-workout-${i}`,
        uid: `workout-${w.end}`,
        recurring: false,
        title: `${workoutLabel(w.activityType)} · detected`,
        start: isoAt(date, startMin),
        end: isoAt(date, endMin > startMin ? endMin : startMin + 15),
        kind: "movement" as const,
        energy: bandFor(energyAt(curve, startMin % 1440)),
        recommendation: "Logged from your health data — nice work.",
        activityType: "movement" as const,
        energyRequirement: requirementFor("movement"),
        // The energy lift comes from the observed workout kernel — the fact
        // block itself must not double-count.
        expectedEnergyDelta: 0,
        value: 0,
        outcome: "success" as const,
      };
    });
  out = [...out, ...factBlocks];

  // 2b · Off-schedule credit: each standalone workout can satisfy ONE
  //      still-open planned movement block anywhere in the day, when it's
  //      at least half the planned length. The done-chip lands on the goal,
  //      the note explains why, and the fact block keeps the real time.
  const creditable = workouts
    .map((w, i) => ({
      w,
      i,
      durMin: (w.durationSec || (w.end - w.start) / 1000) / 60,
    }))
    .filter(({ i }) =>
      factBlocks.some((f) => f.uid === `workout-${workouts[i].end}`),
    )
    .sort((a, b) => b.durMin - a.durMin);
  const used = new Set<number>();
  out = out.map((b) => {
    if (
      b.activityType !== "movement" ||
      b.outcome ||
      b.uid.startsWith("workout-")
    ) {
      return b;
    }
    // Only real workout intentions earn the credit: goal-derived blocks
    // (they carry a category) and one-off user-added sessions — never
    // routine anchors like the gentle start.
    if (b.category == null && b.recurring) return b;
    const [bs, be] = spanOf(b);
    const match = creditable.find(
      ({ i, durMin }) => !used.has(i) && durMin >= (be - bs) * 0.5,
    );
    if (!match) return b;
    used.add(match.i);
    notes.push(
      `“${b.title}” is covered — your ${clock(localMinutesOf(match.w.start, tz) % 1440)} ${workoutNoun(match.w.activityType)} took care of it.`,
    );
    return { ...b, outcome: "success" as const };
  });

  // 3 · Relocate the displaced — nearest free 15-min slot after the workout
  //     (and the original start), else the honest let-go.
  for (const block of displaced) {
    const [bs, be] = spanOf(block);
    const dur = be - bs;
    const wEnd = Math.max(
      ...wSpans
        .filter(([ws, we]) => Math.min(be, we) > Math.max(bs, ws))
        .map(([, we]) => we),
    );
    const busy: Interval[] = out
      .filter((b) => b.id !== block.id)
      .map(spanOf)
      .sort((a, b) => a[0] - b[0]);
    const from = Math.ceil(Math.max(wEnd, bs) / 15) * 15;
    const until = sleep - 15; // leave the wind-down rim alone
    let slot: number | null = null;
    for (let t = from; t + dur <= until; t += 15) {
      if (!busy.some(([s, e]) => t < e && t + dur > s)) {
        slot = t;
        break;
      }
    }
    const noun = workoutNoun(
      workouts[
        wSpans.findIndex(([ws, we]) => Math.min(be, we) > Math.max(bs, ws))
      ]?.activityType ?? "other",
    );
    if (slot != null) {
      out = out.map((b) =>
        b.id === block.id
          ? {
              ...b,
              start: isoAt(date, slot % 1440),
              end: isoAt(date, (slot + dur) % 1440 || 1439),
            }
          : b,
      );
      notes.push(
        `Moved “${block.title}” to ${clock(slot % 1440)} — your ${noun} ran through it.`,
      );
    } else {
      out = out.map((b) =>
        b.id === block.id ? { ...b, outcome: "fail" as const } : b,
      );
      notes.push(
        `“${block.title}” collided with your ${noun} and today's full — let it go; it'll come around again.`,
      );
    }
  }
  return { blocks: out, notes };
}

/**
 * Place each active exam's PRACTICE session for `date` — the deterministic
 * heart of exam prep, derived from the obligation pursuit's `exam` field so it
 * behaves identically on the server and on-device (exam plans are server-only;
 * pursuits reach the engine everywhere).
 *
 * Why ROTATE the sitting windows while the slot is unconfirmed (docs/research):
 * you cannot match practice to an unknown test time, so practice cycles through
 * every candidate window across the week and month. Encoding variability and
 * the variability-of-practice / contextual-interference findings (Godden &
 * Baddeley 1975; Battig 1966; Shea & Morgan 1979; meta-analysis Sci. Rep. 2024)
 * show varied practice can depress immediate acquisition yet improve retention
 * and TRANSFER — here, transfer to whichever window turns out to be the real
 * one, with the mind trained to be sharp at each. Once the slot is CONFIRMED,
 * practice locks to it (the synchrony effect / time-of-day-specific
 * consolidation: perform at the hour you trained).
 *
 * FREE TIME comes first. Each training day, practice lands in a real
 * consolidated free slot, preferring the candidate window that actually has
 * one — plasticity (rotating windows for variety) is the tiebreaker AMONG
 * free-enough windows, never an excuse to drop a session onto a busy hour. A
 * window the exam's OWN coaching covers is skipped (you're in class). A window
 * blocked by WORK is not silently buried: if another window is free, practice
 * trains there and a note names the work-blocked one (swap if you'd rather);
 * only when NO window has consolidated free time does practice overlap the
 * preferred window and surface the genuine either/or for the user to resolve.
 * Training DAYS are the user's explicit choice (`ex.days`) when set; otherwise
 * an even spread by cadence — Pendi never silently decides which days are off.
 */
function placeExamPractice(
  blocks: PlanBlock[],
  profile: OnboardingProfile,
  date: string,
  curve: number[],
  effectiveSleepMin: number,
  pursuits: readonly Pursuit[] | undefined,
  excluded: ReadonlySet<string>,
): { blocks: PlanBlock[]; notes: string[] } {
  const placed: PlanBlock[] = [];
  const notes: string[] = [];
  if (!pursuits?.length) return { blocks: placed, notes };

  const weekday = weekdayOf(date);
  // Absolute day index → rotation offset among free windows (variety/plasticity).
  const dayNum = daysBetweenISO("1970-01-01", date);

  const { wake, sleep } = awakeWindow(profile);
  const windDown = Math.min(effectiveSleepMin, sleep + 120) - 15; // wind-down rim
  const unfold = (m: number) => (m < wake ? m + 1440 : m);

  const ivOf = (b: PlanBlock): Interval => {
    const s = unfold(minutesOfISO(b.start));
    const e = Math.max(s + 5, unfold(minutesOfISO(b.end)));
    return [s, e];
  };
  // An exam's own (possibly stale, pre-rotation) stored practice block is
  // ignored so it can't masquerade as a conflict — the caller supersedes it.
  const examStudyUids = new Set(
    pursuits.filter((p) => p.exam).map((p) => pursuitStudyUid(p.id)),
  );
  // The day's occupied intervals — shared by the free-slot search and clash
  // detection (same unfold+sort pattern as placePursuitBlock / placeReleaseBlock).
  const busy: Interval[] = blocks
    .filter((b) => !examStudyUids.has(b.uid))
    .map(ivOf)
    .sort((a, b) => a[0] - b[0]);

  for (const p of pursuits) {
    if (p.status !== "active" || !p.exam) continue;
    const uid = pursuitStudyUid(p.id);
    if (excluded.has(uid)) continue;
    const ex = p.exam;

    // DAY GATE: the user's explicit training days when set; otherwise an even
    // spread for the cadence. Never silently decides which days are off.
    const trainDays = ex.days?.length ? ex.days : spreadDays(ex.cadencePerWeek);
    if (!trainDays.includes(weekday)) continue;

    const dur = Math.min(480, Math.max(20, ex.durationMin));
    const FLOOR = Math.min(dur, 45); // partial-fit floor (handles dur < 45)
    // Confirmed → the one known window; tentative → all candidates (rotation
    // happens AFTER free-fit, so we never pre-rotate onto a busy window).
    const candidates: ExamSlot[] = ex.confirmed ? [ex.confirmed] : ex.windows;

    // Largest consolidated free sub-interval of a window (unfolded minutes),
    // clamped to the wind-down rim. null when nothing ≥ FLOOR fits.
    const freeSlotIn = (w: ExamSlot): { start: number; len: number } | null => {
      const wStart = unfold(parseClock(w.start));
      let wEnd = unfold(parseClock(w.end));
      if (wEnd <= wStart) wEnd += 1440; // window crosses midnight
      wEnd = Math.min(wEnd, windDown); // never spill past wind-down
      if (wEnd - wStart < FLOOR) return null;
      let best: { start: number; len: number } | null = null;
      let cursor = wStart;
      const consider = (from: number, to: number) => {
        const len = to - from;
        if (len >= FLOOR && (!best || len > best.len))
          best = { start: from, len };
      };
      for (const [s, e] of busy) {
        if (e <= cursor) continue;
        if (s >= wEnd) break;
        if (s > cursor) consider(cursor, Math.min(s, wEnd));
        cursor = Math.max(cursor, e);
        if (cursor >= wEnd) break;
      }
      if (cursor < wEnd) consider(cursor, wEnd);
      return best;
    };

    // The work block (if any) sharing a window — the either/or the USER decides.
    const coachingUid = pursuitCoachingUid(p.id);
    const workClashIn = (w: ExamSlot): PlanBlock | null => {
      const ws = unfold(parseClock(w.start));
      let we = unfold(parseClock(w.end));
      if (we <= ws) we += 1440;
      return (
        blocks.find((b) => {
          if (
            b.kind !== "work" ||
            b.uid === coachingUid ||
            examStudyUids.has(b.uid)
          )
            return false;
          const [os, oe] = ivOf(b);
          return ws < oe && os < we;
        }) ?? null
      );
    };

    // (1) Coaching-skip (absolute): a window your OWN class covers needs no
    // self-study — you're already in it.
    const coachingIvs: Interval[] = blocks
      .filter((b) => b.uid === coachingUid)
      .map(ivOf);
    const inClass = (w: ExamSlot): boolean => {
      const s = unfold(parseClock(w.start));
      const e = s + dur;
      return coachingIvs.some(([os, oe]) => s < oe && os < e);
    };
    const open = candidates.filter((w) => !inClass(w));
    if (open.length === 0) {
      notes.push(
        `${p.title}: your coaching already covers today's sitting windows — no extra self-study needed.`,
      );
      continue;
    }

    // (2) Free-fit ranking (PRIMARY): prefer windows with a consolidated free
    // slot — full fit before partial. Free time is never ignored for rotation.
    const analysed = open.map((w) => ({ w, free: freeSlotIn(w) }));
    const fitFull = analysed.filter((a) => a.free && a.free.len >= dur);
    const fitPartial = analysed.filter((a) => a.free); // free != null ⇒ ≥ FLOOR
    const fitting = fitFull.length ? fitFull : fitPartial;

    let chosen: ExamSlot;
    let startMin: number;
    let slotLen: number;
    let clash: PlanBlock | null = null;
    let blockedNote: string | null = null;

    if (fitting.length > 0) {
      // (3) Rotation is the tiebreaker AMONG already-fitting windows only.
      const idx = ((dayNum % fitting.length) + fitting.length) % fitting.length;
      const pick = fitting[idx];
      chosen = pick.w;
      startMin = pick.free!.start;
      slotLen = Math.min(dur, pick.free!.len);
      // (4) Did WORK push us out of a different candidate window? Name it so the
      // user keeps their context + choice — without burying prep on a busy hour.
      const bumped = analysed.find(
        (a) => !a.free && a.w !== chosen && workClashIn(a.w),
      );
      if (bumped) {
        blockedNote =
          `${p.title}: your ${bumped.w.label || bumped.w.start} window overlaps Work today — ` +
          `trained the ${chosen.label || chosen.start} window (${chosen.start}) instead. Swap if you'd rather.`;
      }
    } else {
      // (5) ALL-BLOCKED fallback (the only overlapping path): no consolidated
      // free time anywhere. Place at the rotation-preferred window and surface
      // the genuine either/or — confirmed exams reach here too (never skipped).
      const idx = ((dayNum % open.length) + open.length) % open.length;
      chosen = open[idx];
      startMin = unfold(parseClock(chosen.start));
      slotLen = dur;
      clash = workClashIn(chosen);
    }

    const endMin = startMin + slotLen;
    placed.push({
      id: `${date}-${uid}`,
      uid,
      recurring: false,
      title: `${p.title} practice`,
      start: isoAt(date, startMin),
      end: isoAt(date, endMin),
      kind: "work",
      energy: bandFor(energyAt(curve, startMin % 1440)),
      recommendation: clash
        ? `This ${chosen.label || "sitting"} window (${chosen.start}) overlaps "${clash.title}" — both are valid here, so it's yours to call: keep this prep or "${clash.title}", and drop the other from today.`
        : ex.confirmed
          ? `Practice at your confirmed ${chosen.start} sitting time — the mind performs best at the hour it has trained.`
          : `Practice in the ${chosen.label || "next"} window (${chosen.start}). Rotating your candidate slots until the date is set trains you for every one — so whichever it turns out to be, you're already in the zone.`,
      activityType: "focus",
      category: "practice",
      interest: p.title,
      energyRequirement: 0.7,
      expectedEnergyDelta: defaultDelta("focus"),
      value: 0.75,
      natures: ["obligation"],
      ...(p.appeal ? { appeal: p.appeal } : {}),
    });
    if (clash) {
      notes.push(
        `${p.title} prep and "${clash.title}" both sit at ${chosen.start} today — a real prep window either way, so the choice is yours: keep one, drop the other.`,
      );
    } else if (blockedNote) {
      notes.push(blockedNote);
    }
  }

  return { blocks: placed, notes };
}

/** The soft surfacing cue's stem — appended once, never repeated. */
const PAUSE_CUE = "A good place to pause when you are ready";

/**
 * Attention-style finishing pass over a day's final blocks
 * (docs/ATTENTION_STYLE.md). Two dial-gated touches, both no-ops when the
 * dials are unset:
 *
 *  - activation "hard" (§1): every hard-to-start block (derived
 *    `activationCost` ≥ the high bar) gets its cost stamped and a
 *    deterministic scaffold — a tiny first step plus an if-then plan cued on
 *    the block ending nearest before it ("When Lunch ends, I will …"), the
 *    reminder as the fallback cue. A user-set scaffold always wins; meals,
 *    rest, wind-down and the gentle start are never scaffolded.
 *  - disengagement "sticky" (§2): hyperfocus-prone blocks get a soft
 *    surfacing cue naming the next thing — an invitation, never a countdown.
 */
function applyFocusStyleTouches(
  blocks: PlanBlock[],
  profile: OnboardingProfile,
  urgencyOf?: (b: PlanBlock) => number,
): PlanBlock[] {
  const dials = dialsOf(profile);
  const hard = dials.activation === "hard";
  const sticky = dials.disengagement === "sticky";
  if (!hard && !sticky) return blocks;

  const { unfold } = awakeWindow(profile);
  const startOf = (b: PlanBlock) => unfold(minutesOfISO(b.start));
  const endOf = (b: PlanBlock) =>
    Math.max(startOf(b) + 5, unfold(minutesOfISO(b.end)));

  // Anchors that never need a scaffold — easing in/out isn't hard to start.
  const neverScaffold = (b: PlanBlock): boolean =>
    b.uid === "gentle-start" ||
    b.uid === "wind-down" ||
    b.kind === "break" ||
    b.activityType === "break" ||
    b.activityType === "rest";

  return blocks.map((b) => {
    let out = b;
    if (hard && !neverScaffold(out)) {
      // Urgency eases the wall: a due-now block activates on its own (delay
      // aversion), so it gets no "start small" nudge it doesn't need.
      const cost = activationCostOf(out, urgencyOf?.(out) ?? 0);
      if (cost >= FOCUS_TUNING.activationCostHigh) {
        if (out.activationCost == null) out = { ...out, activationCost: cost };
        // §7: the scaffold's time-shape — an ease-in at the block's start
        // (goal reconstruction is real work: Altmann & Trafton 2002).
        const d = endOf(out) - startOf(out);
        if (
          d >= FOCUS_TUNING.phaseMinBlockMin &&
          out.phases?.warmUpMin == null
        ) {
          out = {
            ...out,
            phases: { ...out.phases, warmUpMin: warmUpMinutesFor(d) },
          };
        }
        if (!out.activation) {
          // The concrete, perceptible cue: the block ending nearest before
          // this one starts (latest end wins; ties break on the later start).
          let prev: PlanBlock | null = null;
          for (const c of blocks) {
            if (c === b || endOf(c) > startOf(b)) continue;
            if (
              !prev ||
              endOf(c) > endOf(prev) ||
              (endOf(c) === endOf(prev) && startOf(c) > startOf(prev))
            ) {
              prev = c;
            }
          }
          const firstStep = firstStepFor(out.category, out.activityType);
          out = {
            ...out,
            activation: {
              firstStep,
              ifThen: ifThenFor(prev?.title, firstStep),
            },
          };
        }
      }
    }
    if (sticky && hyperfocusProne(out) && !neverScaffold(out)) {
      // §7: the landing — the last minutes close the task out (a ready-to-
      // resume note releases it: Leroy 2009; Leroy & Glomb 2018). Lives in
      // phases.wrapUp, never recommendation (saved copy overwrites that).
      const d = endOf(out) - startOf(out);
      if (d >= FOCUS_TUNING.phaseMinBlockMin && out.phases?.wrapUpMin == null) {
        out = {
          ...out,
          phases: {
            ...out.phases,
            wrapUpMin: wrapUpMinutesFor(d),
            wrapUp: wrapUpStepFor(),
          },
        };
      }
    }
    if (
      sticky &&
      hyperfocusProne(out) &&
      !out.recommendation.includes(PAUSE_CUE)
    ) {
      // Name the next thing — a response-shaped landmark, never an alarm.
      let next: PlanBlock | null = null;
      for (const c of blocks) {
        if (c === b || startOf(c) < endOf(b)) continue;
        if (!next || startOf(c) < startOf(next)) next = c;
      }
      const cue = next ? `${PAUSE_CUE}, then ${next.title}.` : `${PAUSE_CUE}.`;
      out = {
        ...out,
        recommendation: out.recommendation
          ? `${out.recommendation} ${cue}`
          : cue,
      };
    }
    return out;
  });
}

/**
 * Expand a schedule's recurring blocks for one date, apply that day's overrides,
 * resolve per-day conflicts (anchors yield to that day's fixed obligations),
 * optionally suggest a watch slot for tracked releases, apply weather/amenity
 * substitutions, and compute the predicted energy curve.
 */
/** Layer `over` onto `base`, key by key. Only keys the later patch actually
 *  carries win — an absent key must never erase the base's value, while an
 *  explicit `null` (e.g. `appeal`) is a real value and does. */
function mergePatch(base: OverridePatch, over?: OverridePatch): OverridePatch {
  if (!over) return base;
  const out: OverridePatch = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

export function expandSchedule(
  schedule: RecurringBlock[],
  profile: OnboardingProfile,
  date: string,
  weather?: WeatherSummary,
  overrides: DayOverride[] = [],
  opts: ExpandOptions = {},
): GeneratedDayPlan {
  // §2 composition: normalize → ·m_cycle → ·w_weather → ·m_sleep →
  // ·m_readiness → wake dip → wind-down ramp (energy-model.ts §2b).
  const wakeOverride = wakeOverrideOf(overrides);
  const baseline = healthAdjustedBaseline(profile, date, {
    weather,
    health: opts.health,
    wakeOverrideMin:
      wakeOverride != null ? parseClock(wakeOverride) : undefined,
  });

  const excluded = new Set(
    overrides.filter((o) => o.op === "exclude").map((o) => o.uid),
  );
  const modifyByUid = new Map(
    overrides.filter((o) => o.op === "modify").map((o) => [o.uid, o]),
  );

  let blocks: PlanBlock[] = schedule
    .filter((rb) => occursOn(rb.rrule, date) && !excluded.has(rb.uid))
    .map((rb) => {
      const mod = modifyByUid.get(rb.uid)?.patch;
      const merged: RecurringBlock = mod
        ? {
            ...rb,
            title: mod.title ?? rb.title,
            startLocal: mod.startLocal ?? rb.startLocal,
            durationMin: mod.durationMin ?? rb.durationMin,
            kind: mod.kind ?? rb.kind,
            activityType: mod.activityType ?? rb.activityType,
            recommendation: mod.recommendation ?? rb.recommendation,
            goal: mod.goal ?? rb.goal,
            category: mod.category ?? rb.category,
            natures: mod.natures ?? rb.natures,
            appeal: mod.appeal === null ? undefined : (mod.appeal ?? rb.appeal),
            // A per-day `modify` can mark (or unmark) just today's instance
            // without touching the recurring master.
            notifyAtStart: mod.notifyAtStart ?? rb.notifyAtStart,
            notifyLeadMin: mod.notifyLeadMin ?? rb.notifyLeadMin,
            // A stored master is always Pendi's own and a stored patch has its
            // origin stripped on write, so today this only ever carries
            // `undefined` — it is here so that the day a recurring block DOES
            // acquire provenance, this merge is not the place it disappears.
            origin: mod.origin ?? rb.origin,
          }
        : rb;
      const block = toPlanBlock(merged, date, baseline, true);
      const outcome = modifyByUid.get(rb.uid)?.patch?.outcome;
      const energy = modifyByUid.get(rb.uid)?.patch?.energy;
      return {
        ...block,
        ...(outcome ? { outcome } : {}),
        ...(energy ? { energy } : {}),
      };
    });

  // Overrides on placed project blocks (uid `project-…`) are PATCHES, never
  // materializations: the block is always placed from the timeline's sessions
  // and the user's explicit hand (position, outcome, legacy minutes) is laid
  // on top. Legacy `add` rows from older drag-edits ride the same path.
  const projectPatches = new Map<string, OverridePatch>();
  for (const o of overrides) {
    if (o.op === "exclude" || !o.patch || !o.uid.startsWith("project-")) {
      continue;
    }
    projectPatches.set(o.uid, { ...projectPatches.get(o.uid), ...o.patch });
  }

  // One-off added events for the day.
  for (const o of overrides) {
    if (o.op !== "add" || !o.patch || o.uid.startsWith("project-")) continue;
    // A `modify` on the same uid layers on top of the add. For a persisted add
    // the two are normally folded together on write, but an add can also be
    // IN-MEMORY (imported calendar anchors, `externalEventOverrides`) — there
    // is no stored add row to fold into, so the user's drag, resize or "done"
    // arrives as its own `modify` row. Without this merge every edit to an
    // imported anchor would be silently thrown away on the next fetch, and
    // `pinned` below would pin the block at the time the user moved it AWAY
    // from.
    const patch = mergePatch(o.patch, modifyByUid.get(o.uid)?.patch);
    const startMin = parseClock(patch.startLocal ?? "12:00");
    const added = toPlanBlock(
      {
        uid: o.uid,
        title: patch.title ?? "Personal time",
        kind: patch.kind ?? "personal",
        activityType: patch.activityType ?? "other",
        rrule: "FREQ=DAILY",
        startLocal: clock(startMin),
        durationMin: patch.durationMin ?? 45,
        goal: patch.goal,
        category: patch.category,
        natures: patch.natures,
        appeal: patch.appeal ?? undefined,
        notifyAtStart: patch.notifyAtStart,
        notifyLeadMin: patch.notifyLeadMin,
        // The provenance choke point: EVERY imported event becomes a block
        // through an `add` patch, so without this line `origin` dies here and
        // the timeline can never say which calendar an event came from. Silent
        // if dropped — the field is optional on both sides.
        origin: patch.origin,
        energyRequirement: 0.3,
        value: 0.5,
        recommendation: patch.recommendation ?? "",
      },
      date,
      baseline,
      false,
    );
    blocks.push(patch.outcome ? { ...added, outcome: patch.outcome } : added);
  }

  // Blocks the user explicitly placed/resized today stay exactly where put.
  const pinned = new Set(
    [...modifyByUid.entries()]
      .filter(
        ([, o]) => o.patch?.startLocal != null || o.patch?.durationMin != null,
      )
      .map(([uid]) => uid),
  );

  // Per-day conflict resolution: anchors and goals yield to the day's fixed
  // obligations (the 21:00–23:00 class pushes wind-down to 23:00, etc.).
  // The disengagement dial rides along: sticky adds honest transition
  // buffers after high-interest blocks (docs/ATTENTION_STYLE.md §2).
  const resolution = resolveDayConflicts(
    blocks,
    profile,
    date,
    baseline,
    pinned,
    {
      sticky: profile.focusStyle?.disengagement === "sticky",
      hard: profile.focusStyle?.activation === "hard",
    },
  );
  blocks = resolution.blocks;

  // Exam practice: rotate each active exam's session across its candidate
  // sitting windows (or lock to the confirmed one), skipping windows held by a
  // class/commitment that day. Placed BEFORE the optional suggestions so it
  // outranks discretionary blocks; supersedes any stale stored practice block
  // sharing its uid (migration off the old single-pin model).
  const examPractice = placeExamPractice(
    blocks,
    profile,
    date,
    baseline,
    resolution.effectiveSleepMin,
    opts.pursuits,
    excluded,
  );
  if (examPractice.blocks.length) {
    const examUids = new Set(examPractice.blocks.map((b) => b.uid));
    blocks = blocks.filter((b) => !examUids.has(b.uid));
    blocks.push(...examPractice.blocks);
  }

  // Project sessions (docs/PROJECTS.md): the day mirrors the ideal timeline —
  // every session planned for this date lands as a block, so accepted work
  // reserves its time. A dated exam outranks them (exam practice placed
  // above), and pursuits place after — leisure yields to deadline work.
  const projectPlacement = placeProjectBlocks(
    blocks,
    profile,
    date,
    baseline,
    resolution.effectiveSleepMin,
    opts.projects ?? [],
    opts.projectSteps ?? {},
    excluded,
    {
      refDate: opts.projectsRefDate,
      mine: opts.myProjectStep,
      allocWindows: opts.projectAllocWindows,
      patches: projectPatches,
      // The capacity forecast, from the schedule THIS caller resolved rather
      // than from a freshly derived base: a user-edited schedule version is
      // the truer statement of their week, and we already hold it, so the
      // placer never has to rebuild a skeleton to find out what a day holds.
      capacity: capacityFromSkeleton(schedule, profile),
    },
  );
  blocks.push(...projectPlacement.blocks);

  // A near-finish pursuit gets one suggested session in prime evening time
  // (placed first, so a release suggestion lands in a second gap if any).
  const pursuitBlock = placePursuitBlock(
    blocks,
    profile,
    date,
    baseline,
    resolution.effectiveSleepMin,
    opts.pursuits,
    excluded,
    computeBalance(profile, blocks),
    opts.actuals,
    opts.nowMin,
  );
  if (pursuitBlock) blocks.push(pursuitBlock);

  // A fresh episode/chapter/patch gets one suggested slot in free evening time.
  const releaseBlock = placeReleaseBlock(
    blocks,
    profile,
    date,
    baseline,
    resolution.effectiveSleepMin,
    opts.releases,
    opts.nowMin,
  );
  if (releaseBlock && !excluded.has(releaseBlock.uid)) {
    blocks.push(releaseBlock);
  }

  // A rusty eternal practice (forgetting curve over its own logged sessions)
  // earns a gentle review session — the spaced-practice backing for skills
  // that otherwise have no scheduled time (retention.ts).
  const practiceBlock = placePracticeReviewBlock(
    blocks,
    profile,
    date,
    baseline,
    resolution.effectiveSleepMin,
    opts.pursuits,
    excluded,
    opts.nowMin,
  );
  if (practiceBlock) blocks.push(practiceBlock);

  // Real sleep debt earns a suggested power nap in the lowest-energy gap.
  const napBlock = placeNapBlock(
    blocks,
    profile,
    date,
    baseline,
    opts.health,
    excluded,
    opts.nowMin,
  );
  if (napBlock) blocks.push(napBlock);

  // Detected workouts: facts on the timeline, planned movement marked done,
  // run-over blocks honestly relocated (or let go).
  const detected = applyDetectedWorkouts(
    blocks,
    profile,
    date,
    baseline,
    opts.health,
  );
  blocks = detected.blocks;

  // Bad weather reroutes movement through indoor-capable amenities.
  blocks = applyAmenitySubstitutions(blocks, weather, profile.amenities);

  blocks = blocks.sort((a, b) => (a.start < b.start ? -1 : 1));

  // Attention-style finishing touches (docs/ATTENTION_STYLE.md): activation
  // scaffolds on hard-to-start blocks (§1) and soft surfacing cues on
  // hyperfocus-prone ones (§2). Unset dials leave every block untouched.
  // Deadline urgency (projects, dated obligation pursuits) eases the wall:
  // a due-now task is its own activator, so scaffolds concentrate on
  // unengaging work whose deadline is far or absent.
  const refMs = dayReferenceMs(date);
  const urgencyOf = (b: PlanBlock): number => {
    for (const p of opts.projects ?? []) {
      if (p.targetDate && b.uid.startsWith(`project-${p.id}-`)) {
        return deadlineUrgency(todoDeadlineMs(p.targetDate), refMs);
      }
    }
    for (const p of opts.pursuits ?? []) {
      if (p.targetDate && b.uid === pursuitStudyUid(p.id)) {
        return deadlineUrgency(todoDeadlineMs(p.targetDate), refMs);
      }
    }
    return 0;
  };
  blocks = applyFocusStyleTouches(blocks, profile, urgencyOf);

  // Clashes the day cannot settle on its own — DETECTED, never repaired
  // (docs/SCHEDULING.md). Runs on the FINAL block list, after every placement,
  // relocation and substitution has had its say, so what it reports is exactly
  // what the person is looking at. It returns findings and touches nothing:
  // `blocks` is not reassigned here and must never be.
  const conflicts = detectPlanConflicts(blocks, {
    // The day's own waking frame — the same one `resolveDayConflicts` used, so
    // a night owl's evening does not read as two disjoint mornings.
    unfold: awakeWindow(profile).unfold,
    pinnedUids: pinned,
    isExternal: isExternalEventUid,
    // A pair the user already called "two different meetings" must stop
    // suppressing the double-booking it was hiding — otherwise answering the
    // duplicate question makes Pendi go quiet about a real clash.
    distinctPairs: opts.distinctPairs,
  });

  // NOTE ON `PlanBlock.precision` — the engine does not write it HERE, and
  // writes it in exactly one other place.
  //
  // The exception, added deliberately: `placeProjectBlocks` stamps `window` on
  // a session it nests INSIDE a window-precision container, because a child
  // drawn finer than the thing it sits in hands that container back the crisp
  // clock the whole treatment exists to withhold (§4.2). Containment is a
  // property of the PLAN — which block sits in which — so only the placer
  // knows it; the renderer would have to re-derive containment in two separate
  // components to do the same job. It is narrow (only an inherited `window`,
  // never a `slot`) and it never contradicts a person's own value, because it
  // reads `precision ?? precisionForBlock(...)` on the parent and only ever
  // makes a child rougher.
  //
  // Scheduling granularity (docs/WELLBEING_EVIDENCE.md §4.2: leisure gets a
  // window, work keeps its slot) is real and load-bearing, but the field is
  // reserved: its contract in @pendi/types says "an explicit value is THE
  // PERSON overriding that derivation". Stamping every block here would make
  // "carries a precision" mean "the engine guessed", and no surface could ever
  // tell an override apart from a derivation again — the one distinction the
  // field exists to hold.
  //
  // Every block already carries the `natures` the rule reads, so deriving at
  // READ costs nothing and keeps the override meaningful:
  // `block.precision ?? precisionFor(block.natures)`, using the shared
  // `precisionFor` exported from @pendi/types so the engine and the renderer
  // cannot drift. Breaks carry no natures and are the one activity §4.2 names
  // outright; per that helper's docstring, callers handle them explicitly
  // rather than smuggling an activity inference into the register rule.
  // Observed workouts replace the expected kernel of any planned movement
  // block they already cover (≥50% overlap) — no double-counted boost; naps
  // contribute their own recovery kernels.
  const suppressed = suppressedBlockIds(blocks, opts.health, date);
  const effectiveBlocks = suppressed.size
    ? blocks.map((b) =>
        suppressed.has(b.id) ? { ...b, expectedEnergyDelta: 0 } : b,
      )
    : blocks;
  // Caffeine rides on top of the activity kernels: it is the one input whose
  // effect outlasts the block that delivered it by hours.
  const withActivity = applyWorkoutBoosts(
    applyCaffeine(applyActivityEffects(baseline, effectiveBlocks), blocks),
    [
      ...workoutBoosts(opts.health, profile, date),
      ...napBoosts(opts.health, profile, date),
      ...napInertiaDips(opts.health, profile, date),
    ],
  );
  const energyCurve = withActivity.map((value, i) => ({
    minutes: i * SAMPLE_STEP,
    value,
  }));

  const balance = computeBalance(profile, blocks);
  const quota = quotaReportFor(profile, balance, blocks, opts.actuals);

  return {
    date,
    intro: buildIntro(profile),
    weather,
    targetEvents: blocks.length,
    energyCurve,
    blocks,
    balance,
    quota,
    cutoffs: dayCutoffs(profile, resolution.effectiveSleepMin, blocks),
    conflicts,
    conflictNotes: [
      ...(opts.externalNotes ?? []),
      ...resolution.conflictNotes,
      ...examPractice.notes,
      ...projectPlacement.notes,
      ...detected.notes,
      ...caffeineNotes(blocks, resolution.effectiveSleepMin, profile),
      ...quotaNotes(profile, quota),
    ],
    wakeOverride,
    nextWakeOverride: opts.nextWakeOverride,
  };
}
