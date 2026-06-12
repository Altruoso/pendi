/**
 * Pursuits — finite, project-based leisure (docs/GOALS.md) — and per-cycle
 * time quotas. Pure like the rest of the engine: data in, decisions out; no
 * I/O, no clocks, no models. The constants live in catalog.ts and trace to
 * docs/research/EXTRACTED_PARAMETERS.md ("Pursuits & you-time quotas").
 *
 * Three ideas carry this module:
 *  - goal distance is proportional (`d_t = remaining/total`, Kivetz 2006) —
 *    suggestion and finish-push eligibility key off it;
 *  - progress is an explicit recording, applied through one shared pure
 *    function so server and on-device behave identically (Harkin 2016);
 *  - a finish push is a temporary ranged schedule version that *shields* the
 *    booked slot (Gollwitzer & Sheeran 2006), pausing only discretionary
 *    blocks — never anchors, social, relax, or exercise.
 */
import type {
  DayBalance,
  GameDisposition,
  GoalCategory,
  OnboardingProfile,
  PlanBlock,
  Pursuit,
  PursuitLogEntry,
  QuotaReport,
  RecurringBlock,
  Weekday,
} from "@pendi/types";
import {
  FINISH_PUSH_PRIORITY,
  PURSUIT_TUNING,
  QUOTA_TUNING,
} from "./catalog.js";
import { energyAt } from "./energy-model.js";
import { parseClock } from "./energy-model.js";
import { defaultDelta } from "./activities.js";
import { sleepNeedMin } from "./health.js";
import {
  addDaysISO,
  bandFor,
  clock,
  daysBetweenISO,
  isoAt,
  minutesOfISO,
  occursOn,
  rruleFor,
  weekdayOf,
  type Interval,
} from "./time.js";

export { FINISH_PUSH_PRIORITY, PURSUIT_TUNING, QUOTA_TUNING };

// ── Identity helpers (uids shared by engine, API, local mode, UI) ───────────

const sanitize = (id: string): string => id.replace(/[^a-zA-Z0-9_-]/g, "-");

/** uid of the suggested (dismissable) session block for a pursuit. */
export const pursuitSuggestUid = (id: string): string =>
  `pursuit-${sanitize(id)}`;

/** uid prefix of a pursuit's finish-push blocks (cancel filters on this). */
export const pursuitPushUid = (id: string): string =>
  `pursuit-push-${sanitize(id)}`;

/**
 * The canonical shelf order, shared by server, local mode, and the UI:
 * active → shelved → done; within active/shelved the user's drag order
 * (`sortOrder`) wins, target date breaks ties, unordered cards sink;
 * finished pursuits read newest-first. Pure and stable.
 */
export function sortPursuits(list: Pursuit[]): Pursuit[] {
  const rank = (s: Pursuit["status"]): number =>
    s === "active" ? 0 : s === "shelved" ? 1 : 2;
  return [...list].sort((a, b) => {
    if (a.status !== b.status) return rank(a.status) - rank(b.status);
    if (a.status === "done") {
      return (b.completedAt ?? "").localeCompare(a.completedAt ?? "");
    }
    const sa = a.sortOrder ?? Number.POSITIVE_INFINITY;
    const sb = b.sortOrder ?? Number.POSITIVE_INFINITY;
    if (sa !== sb) return sa - sb;
    return (a.targetDate ?? "9999").localeCompare(b.targetDate ?? "9999");
  });
}

// ── Goal distance & pace (Kivetz 2006; Locke & Latham 2002) ─────────────────

/** Proportional distance to the finish line: `d_t = (total − current)/total`.
 *  `null` when the pursuit has no measurable total. */
export function goalDistanceOf(p: Pursuit): number | null {
  // An eternal practice ("perfect the piano") has no finish line by
  // definition — no distance, so nothing downstream (session suggestions,
  // finish pushes, completion talk) ever treats it as finishable.
  if (p.kind === "eternal") return null;
  const { current, total } = p.progress;
  if (total == null || total <= 0) return null;
  return Math.min(1, Math.max(0, (total - current) / total));
}

/** Minutes one progress unit costs, when known (hours are always 60). */
export function minPerUnitOf(p: Pursuit): number | null {
  if (p.progress.minPerUnit != null) return p.progress.minPerUnit;
  return p.progress.unit === "hours" ? 60 : null;
}

/** Remaining effort in minutes, when computable. */
export function pursuitRemainingMin(p: Pursuit): number | null {
  const { current, total } = p.progress;
  const per = minPerUnitOf(p);
  if (total == null || per == null) return null;
  return Math.max(0, Math.round((total - current) * per));
}

/** Logged minutes over the trailing `windowDays` ending at `date`. */
export function loggedMinSince(
  p: Pursuit,
  date: string,
  windowDays = 14,
): number {
  const per = minPerUnitOf(p);
  if (per == null) return 0;
  const from = addDaysISO(date, -windowDays);
  let units = 0;
  for (const entry of p.log) {
    const day = entry.at.slice(0, 10);
    if (day >= from && day <= date && entry.delta > 0) units += entry.delta;
  }
  return Math.round(units * per);
}

/** Observed pace (min/week) from the last 14 days of logs. */
export function recentPaceMinPerWeek(p: Pursuit, date: string): number {
  return Math.round(loggedMinSince(p, date, 14) / 2);
}

/** Pace (min/week) the target date asks for — `null` without one. */
export function paceNeededMinPerWeek(p: Pursuit, date: string): number | null {
  const remaining = pursuitRemainingMin(p);
  if (remaining == null || p.targetDate == null) return null;
  const days = Math.max(1, daysBetweenISO(date, p.targetDate));
  return Math.round((remaining / days) * 7);
}

/** Projected finish date at the observed pace — `null` when unknowable. */
export function projectedFinishDate(p: Pursuit, date: string): string | null {
  const remaining = pursuitRemainingMin(p);
  const pace = recentPaceMinPerWeek(p, date);
  if (remaining == null || pace <= 0) return null;
  return addDaysISO(date, Math.ceil((remaining / pace) * 7));
}

// ── Progress logging (Harkin 2016 — one shared pure mutation) ───────────────

/** Units where the total is STRUCTURE (a real last episode/chapter/page)
 *  rather than an estimate — these clamp and auto-complete. Hours are an
 *  estimate (HLTB says ~120 h; your run may take 200): they never clamp and
 *  never auto-complete — finishing a game is an explicit act. */
const STRUCTURAL_UNITS: ReadonlySet<Pursuit["progress"]["unit"]> = new Set([
  "percent",
  "episodes",
  "chapters",
  "pages",
  "sessions",
]);

/**
 * Apply one explicit progress recording. Structural units clamp to
 * [0, total], auto-complete at the total, and re-open when a correction
 * drops back under; hour-based progress runs past its estimate freely (see
 * `isComfortGame`). Pure — server and local mode call this same function.
 */
export function applyProgressLog(p: Pursuit, entry: PursuitLogEntry): Pursuit {
  const total = p.progress.total;
  // Eternal practices only accumulate: no clamp, no auto-completion — even
  // if a total sneaks onto one, it is a marker, never a finish line.
  const structural =
    p.kind !== "eternal" && STRUCTURAL_UNITS.has(p.progress.unit);
  const raw = p.progress.current + entry.delta;
  const current =
    structural && total != null
      ? Math.min(total, Math.max(0, raw))
      : Math.max(0, raw);
  const log = [...p.log, entry].slice(-PURSUIT_TUNING.logCap);
  const finished = structural && total != null && current >= total;
  return {
    ...p,
    progress: { ...p.progress, current },
    log,
    status: finished
      ? "done"
      : structural && p.status === "done"
        ? "active"
        : p.status,
    completedAt: finished
      ? (p.completedAt ?? entry.at)
      : structural && p.status === "done"
        ? undefined
        : p.completedAt,
  };
}

/**
 * Played well past the completion estimate without finishing? It has likely
 * become a comfort game — a place to return to rather than a road to an
 * ending. Worth offering a kinder frame (an amenity), never a verdict: the
 * reasons are nobody's business and all of them are fine.
 */
export function isComfortGame(p: Pursuit): boolean {
  return (
    p.kind === "finish-game" &&
    p.status === "active" &&
    p.progress.total != null &&
    p.progress.current >= p.progress.total * PURSUIT_TUNING.comfortRatio
  );
}

/** Any pursuit completed within the cooldown window before `date`?
 *  (Post-completion effort reset — let the win breathe; Kivetz 2006.) */
export function inCompletionCooldown(
  pursuits: readonly Pursuit[],
  date: string,
): boolean {
  return pursuits.some((p) => {
    if (!p.completedAt) return false;
    const diff = daysBetweenISO(p.completedAt.slice(0, 10), date);
    return diff >= 0 && diff < PURSUIT_TUNING.cooldownDays;
  });
}

// ── Game disposition heuristic (SLP criterion, keyless floor) ────────────────

/** Keyword hints for games that are repeatable engines, not finishable
 *  stories — the casual-leisure/amenity side of the trichotomy. */
const AMENITY_GAME_HINTS: [RegExp, string[]][] = [
  [
    /gran turismo|forza|iracing|assetto|dirt rally|wreckfest|f1 \d/i,
    ["sim", "racing"],
  ],
  [
    /beat ?saber|supernatural|fitxr|ring fit|just dance|zwift/i,
    ["vr", "cardio", "indoor"],
  ],
  [/flight sim|x-plane|farming sim|truck simulator/i, ["sim"]],
  [
    /minecraft|terraria|stardew|animal crossing|the sims|factorio|satisfactory|cities[: ]?skylines|rimworld|dwarf fortress|kerbal/i,
    ["sandbox"],
  ],
  [
    /fortnite|valorant|league of legends|dota|overwatch|apex legends|counter-?strike|cs2|rocket league|fifa|fc \d\d|nba 2k|madden|pubg|warzone|smash bros|street fighter|tekken|mario kart|fall guys|splatoon/i,
    ["multiplayer", "competitive"],
  ],
  [
    /world of warcraft|final fantasy xiv|ffxiv|destiny 2|warframe|genshin|honkai|runescape|\bmmo\b/i,
    ["live-service"],
  ],
  [/tetris|balatro|vampire survivors|chess|poker/i, ["endless"]],
];

/**
 * Deterministic floor for the game↔amenity classifier: amenity = repeatable
 * need-satisfaction engine without a terminal state (docs/GOALS.md). Anything
 * un-hinted is `either` — the LLM (or the user) decides; the heuristic never
 * declares a game a pursuit on its own.
 */
export function classifyGameHeuristic(title: string): {
  disposition: GameDisposition;
  tags: string[];
} {
  const tags = new Set<string>();
  for (const [re, ts] of AMENITY_GAME_HINTS) {
    if (re.test(title)) ts.forEach((t) => tags.add(t));
  }
  return tags.size > 0
    ? { disposition: "amenity", tags: [...tags] }
    : { disposition: "either", tags: [] };
}

// ── Quotas (per wake→sleep cycle — docs/GOALS.md) ────────────────────────────

/** The user's sleep target: their quota, else the age-banded need. */
export function needMinFor(profile: OnboardingProfile): number {
  return profile.quotas?.sleepMin ?? sleepNeedMin(profile.age);
}

/** The user's you-time target: their quota, else the 3.5 h midpoint.
 *  You-time is SOLO discretionary time — social is its own category. */
export function youTimeTargetFor(profile: OnboardingProfile): number {
  return profile.quotas?.youTimeMin ?? QUOTA_TUNING.youTimeDefaultMin;
}

/** The user's social target: their quota (0 is a valid choice), else 1 h. */
export function socialTargetFor(profile: OnboardingProfile): number {
  return profile.quotas?.socialMin ?? QUOTA_TUNING.socialDefaultMin;
}

/**
 * The obligations ceiling: the user's own when set (canonical), else a
 * SUGGESTED one derived from the day's own arithmetic — the waking span
 * minus the you-time target minus the engine's maintenance anchors (meals,
 * gentle start, wind-down). Past this line a cycle can no longer hold both
 * its obligations and the life around them; the line suggests, never vetoes.
 */
export function obligatedCeilingFor(profile: OnboardingProfile): number {
  if (profile.quotas?.obligatedMaxMin != null) {
    return profile.quotas.obligatedMaxMin;
  }
  const wake = parseClock(profile.wake);
  let sleep = parseClock(profile.sleep);
  if (sleep <= wake) sleep += 1440;
  const waking = sleep - wake;
  const ceiling =
    waking - youTimeTargetFor(profile) - QUOTA_TUNING.maintenanceMin;
  return Math.min(780, Math.max(300, ceiling));
}

const durOf = (b: PlanBlock): number => {
  const s = minutesOfISO(b.start);
  const e = minutesOfISO(b.end);
  return e >= s ? e - s : e + 1440 - s;
};

/**
 * The planned day against the per-cycle quotas. "You time" is SOLO
 * discretionary time — leisure, hobbies, unplanned waking hours; social
 * (connection blocks) is its own category, and meals/obligations are
 * maintenance, not discretion. States carry tone: `under` you-time is a
 * pressure signal, `high` is never a warning. A user-set target outside a
 * suggested band WIDENS the band — their definition is canonical, so their
 * own number can never read as out-of-bounds.
 */
export function quotaReportFor(
  profile: OnboardingProfile,
  balance: DayBalance,
  blocks: PlanBlock[],
): QuotaReport {
  const sum = (kind: string) =>
    blocks.filter((b) => b.kind === kind).reduce((n, b) => n + durOf(b), 0);
  const mealMin = sum("meal");
  const socialPlanned = balance.connectionMin ?? sum("connection");
  const sleepTarget = needMinFor(profile);
  const youTimeTarget = youTimeTargetFor(profile);
  const socialTarget = socialTargetFor(profile);
  const youTimePlanned = Math.max(
    0,
    balance.freeMin + balance.personalMin - mealMin - socialPlanned,
  );

  // Bands stretch to embrace a user-set target (canonical by definition).
  const youFloor = Math.min(QUOTA_TUNING.youTimeFloorMin, youTimeTarget);
  const youCeil = Math.max(QUOTA_TUNING.youTimeCeilMin, youTimeTarget);
  const socFloor = Math.min(QUOTA_TUNING.socialFloorMin, socialTarget);
  const socCeil = Math.max(QUOTA_TUNING.socialCeilMin, socialTarget);

  // Always reported: the user's ceiling when set, the suggested one
  // otherwise. `loaded: false` marks the user's own free days (nothing
  // obligated on their schedule) — never a calendar assumption.
  const max = obligatedCeilingFor(profile);
  return {
    sleep: {
      plannedMin: balance.sleepMin,
      targetMin: sleepTarget,
      state:
        balance.sleepMin < sleepTarget - QUOTA_TUNING.sleepWarnSlackMin
          ? "under"
          : "ok",
    },
    youTime: {
      plannedMin: youTimePlanned,
      targetMin: youTimeTarget,
      state:
        youTimePlanned < youFloor
          ? "under"
          : youTimePlanned > youCeil
            ? "high"
            : "ok",
    },
    social: {
      plannedMin: socialPlanned,
      targetMin: socialTarget,
      state:
        socialPlanned < socFloor
          ? "under"
          : socialPlanned > socCeil
            ? "high"
            : "ok",
    },
    obligated: {
      plannedMin: balance.obligatedMin,
      maxMin: max,
      state: balance.obligatedMin > max ? "over" : "ok",
      loaded: balance.obligatedMin > 0,
    },
  };
}

const hoursish = (min: number): string => {
  const h = Math.round(min / 30) / 2;
  return h === Math.floor(h) ? `${h}h` : `${Math.floor(h)}½h`;
};

/**
 * Warm, deterministic day notes from the quota report — only when the user
 * has actually set quotas (no unsolicited budget commentary). `high` you-time
 * is deliberately silent: plenty of free time is never a problem.
 */
export function quotaNotes(
  profile: OnboardingProfile,
  quota: QuotaReport,
): string[] {
  if (!profile.quotas) return [];
  const notes: string[] = [];
  if (quota.sleep.state === "under") {
    notes.push(
      `Tonight lands short of your ${hoursish(quota.sleep.targetMin)} sleep target — if the evening can soften, let it.`,
    );
  }
  if (quota.youTime.state === "under") {
    notes.push(
      `Today runs tight on you-time (~${hoursish(quota.youTime.plannedMin)}) — guard the gaps; the squeeze is the schedule, not you.`,
    );
  }
  // Social notes only when the user set their OWN target (0 included —
  // someone who chose 0 never hears about thin connection).
  if (
    profile.quotas?.socialMin != null &&
    profile.quotas.socialMin > 0 &&
    quota.social.state === "under"
  ) {
    notes.push(
      `Connection runs thin today (~${hoursish(quota.social.plannedMin)} of your ${hoursish(quota.social.targetMin)}) — even a short call counts.`,
    );
  }
  // Only the user's OWN ceiling earns a note — the suggested one stays a
  // quiet chart line (suggest, don't push).
  if (
    profile.quotas?.obligatedMaxMin != null &&
    quota.obligated?.state === "over"
  ) {
    notes.push(
      `Obligations run past your ${hoursish(quota.obligated.maxMin)} ceiling today — an honest day, not a failing one.`,
    );
  }
  return notes;
}

// ── Suggested session (mirrors the release-block suggestion) ─────────────────

const CATEGORY_FOR_KIND: Record<Pursuit["kind"], GoalCategory> = {
  "finish-game": "play",
  "finish-show": "play",
  "finish-book": "read",
  milestone: "other",
  "one-off": "other",
  // Never reached for placement (no goal distance → never eligible), but a
  // practice maps to practice if anything ever needs the category.
  eternal: "practice",
};

/**
 * Place at most one suggested session for the nearest-to-done pursuit in free
 * evening time. Eligible: active, measurable, `d_t ≤ suggestMaxDistance`, not
 * excluded today, no push block already on the day, and not inside the
 * post-completion cooldown. Dismissable via the ordinary `exclude` override —
 * dismissal leaves no trace.
 */
export function placePursuitBlock(
  blocks: PlanBlock[],
  profile: OnboardingProfile,
  date: string,
  curve: number[],
  effectiveSleepMin: number,
  pursuits: readonly Pursuit[] | undefined,
  excluded: ReadonlySet<string>,
): PlanBlock | null {
  if (!pursuits?.length) return null;
  if (blocks.some((b) => b.uid.startsWith("pursuit-push-"))) return null;
  if (inCompletionCooldown(pursuits, date)) return null;

  const candidates = pursuits
    .filter(
      (p) =>
        p.status === "active" &&
        !excluded.has(pursuitSuggestUid(p.id)) &&
        !isComfortGame(p),
    )
    .map((p) => ({ p, d: goalDistanceOf(p) }))
    .filter(
      (c): c is { p: Pursuit; d: number } =>
        c.d != null && c.d <= PURSUIT_TUNING.suggestMaxDistance,
    )
    .sort((a, b) => {
      if (a.d !== b.d) return a.d - b.d; // closest to the finish line first
      const at = a.p.targetDate ?? "9999-12-31";
      const bt = b.p.targetDate ?? "9999-12-31";
      return at < bt ? -1 : 1;
    });
  if (candidates.length === 0) return null;
  const { p, d } = candidates[0];

  const wake = parseClock(profile.wake);
  let sleep = parseClock(profile.sleep);
  if (sleep <= wake) sleep += 1440;
  const L = sleep - wake;
  const from = wake + Math.round(L * 0.55);
  const until = Math.min(effectiveSleepMin, sleep + 120) - 15; // wind-down rim
  const unfold = (m: number) => (m < wake ? m + 1440 : m);
  const busy: Interval[] = blocks
    .map((b) => {
      const s = unfold(minutesOfISO(b.start));
      const e = Math.max(s + 5, unfold(minutesOfISO(b.end)));
      return [s, e] as Interval;
    })
    .sort((a, b) => a[0] - b[0]);

  let slot: Interval | null = null;
  let cursor = from;
  for (const [s, e] of busy) {
    if (e <= cursor) continue;
    if (s - cursor >= 45) {
      slot = [cursor, Math.min(s, until)];
      break;
    }
    cursor = Math.max(cursor, e);
    if (cursor >= until) break;
  }
  if (!slot && until - cursor >= 45) slot = [cursor, until];
  if (!slot || slot[1] - slot[0] < 45) return null;

  const remaining = pursuitRemainingMin(p);
  const dur = Math.max(
    20,
    Math.min(
      PURSUIT_TUNING.sessionMaxMin,
      slot[1] - slot[0],
      remaining ?? PURSUIT_TUNING.sessionMaxMin,
    ),
  );
  const pct = Math.round((1 - d) * 100);
  const closing =
    remaining != null && remaining <= dur
      ? `the ending fits inside this slot`
      : `the ending is in sight`;
  return {
    id: `${date}-${pursuitSuggestUid(p.id)}`,
    uid: pursuitSuggestUid(p.id),
    recurring: false,
    title: p.title,
    start: isoAt(date, slot[0]),
    end: isoAt(date, slot[0] + dur),
    kind: "personal",
    energy: bandFor(energyAt(curve, slot[0] % 1440)),
    recommendation: `You're ~${pct}% through ${p.title} — a relaxed session here and ${closing}. Only if it sounds fun.`,
    activityType: "leisure",
    category: CATEGORY_FOR_KIND[p.kind],
    interest: p.title,
    energyRequirement: 0.25,
    expectedEnergyDelta: defaultDelta("leisure"),
    value: 0.6,
  };
}

// ── Finish push (temporary ranged schedule version — docs/GOALS.md) ──────────

export interface FinishPushComposition {
  /** The push version's full block list (base − paused + push blocks). */
  blocks: RecurringBlock[];
  /** Discretionary blocks paused for the range (they return after it). */
  pausedUids: string[];
  perDayMin: number;
  /** Weekdays the push block(s) cover. */
  days: Weekday[];
  /** One honest line about what was booked and what stepped aside. */
  note: string;
}

const PAUSABLE_CATEGORIES: ReadonlySet<string> = new Set([
  "play",
  "read",
  "create",
]);
const PAUSE_ORDER: Record<string, number> = { play: 0, read: 1, create: 2 };

/**
 * Compose a finish push over [from, to]: a recurring evening block sized to
 * the remaining effort, layered as a temporary higher-priority schedule
 * version (`FINISH_PUSH_PRIORITY`). If the evening band can't fit it, only
 * discretionary goal blocks pause — leisure in play/read/create — never
 * social, relax, or exercise, never anchors or commitments. Pure; the caller
 * persists the result via the schedule-version append.
 */
export function composeFinishPush(
  baseBlocks: RecurringBlock[],
  profile: OnboardingProfile,
  pursuit: Pursuit,
  range: { from: string; to: string },
  opts: { dailyMin?: number } = {},
): FinishPushComposition {
  const nDays = Math.min(
    PURSUIT_TUNING.pushMaxRangeDays,
    Math.max(1, daysBetweenISO(range.from, range.to) + 1),
  );
  const dates = Array.from({ length: nDays }, (_, i) =>
    addDaysISO(range.from, i),
  );
  const weekdays = [...new Set(dates.map(weekdayOf))];

  const remaining = pursuitRemainingMin(pursuit);
  const wanted =
    opts.dailyMin ??
    (remaining != null
      ? Math.ceil(remaining / nDays)
      : PURSUIT_TUNING.pushDailyMinMin);
  const perDayMin = Math.min(
    PURSUIT_TUNING.pushDailyMaxMin,
    Math.max(PURSUIT_TUNING.pushDailyMinMin, wanted),
  );

  const wake = parseClock(profile.wake);
  let sleep = parseClock(profile.sleep);
  if (sleep <= wake) sleep += 1440;
  const L = sleep - wake;
  const from = wake + Math.round(L * 0.55);
  const until = sleep - 75; // wind-down anchors at sleep−60; leave its rim
  const unfold = (m: number) => (m < wake ? m + 1440 : m);

  // Evening-band busy intervals per weekday in the range.
  const busyOn = (day: Weekday, blocks: RecurringBlock[]): Interval[] => {
    const date = dates[weekdays.indexOf(day)] ?? dates[0];
    return blocks
      .filter((rb) => occursOn(rb.rrule, date))
      .map((rb) => {
        const s = unfold(parseClock(rb.startLocal));
        return [s, s + rb.durationMin] as Interval;
      })
      .sort((a, b) => a[0] - b[0]);
  };

  const slotOn = (day: Weekday, blocks: RecurringBlock[]): number | null => {
    let cursor = from;
    for (const [s, e] of busyOn(day, blocks)) {
      if (e <= cursor) continue;
      if (s - cursor >= perDayMin) break;
      cursor = Math.max(cursor, e);
      if (cursor + perDayMin > until) return null;
    }
    return cursor + perDayMin <= until ? cursor : null;
  };

  // Pause discretionary blocks (play → read → create) until every weekday
  // in the range has a slot — or nothing pausable remains.
  let kept = [...baseBlocks];
  const pausedUids: string[] = [];
  const pausable = baseBlocks
    .filter(
      (rb) =>
        rb.uid.startsWith("goal-") &&
        rb.activityType === "leisure" &&
        rb.category != null &&
        PAUSABLE_CATEGORIES.has(rb.category),
    )
    .sort(
      (a, b) =>
        (PAUSE_ORDER[a.category ?? ""] ?? 9) -
        (PAUSE_ORDER[b.category ?? ""] ?? 9),
    );
  const fitsEverywhere = (blocks: RecurringBlock[]) =>
    weekdays.every((d) => slotOn(d, blocks) != null);
  for (const candidate of pausable) {
    if (fitsEverywhere(kept)) break;
    kept = kept.filter((rb) => rb.uid !== candidate.uid);
    pausedUids.push(candidate.uid);
  }

  // One push block per distinct start time, weekdays grouped.
  const starts = new Map<number, Weekday[]>();
  for (const day of weekdays) {
    const start = slotOn(day, kept);
    if (start == null) continue; // honestly skipped — note says so
    const group = starts.get(start) ?? [];
    group.push(day);
    starts.set(start, group);
  }
  const coveredDays = [...starts.values()].flat();
  const category = CATEGORY_FOR_KIND[pursuit.kind];
  const pushBlocks: RecurringBlock[] = [...starts.entries()].map(
    ([startMin, days], i) => ({
      uid:
        i === 0
          ? pursuitPushUid(pursuit.id)
          : `${pursuitPushUid(pursuit.id)}-${i + 1}`,
      title: `Finish: ${pursuit.title}`,
      kind: "personal",
      activityType: "leisure",
      rrule: rruleFor(days.length === weekdays.length ? [] : days),
      startLocal: clock(startMin),
      durationMin: perDayMin,
      goal: pursuit.title,
      category,
      energyRequirement: 0.35,
      value: 0.65,
      recommendation: `This slot is spoken for — it's how the ending of ${pursuit.title} happens. Everything else comes back after ${range.to}.`,
    }),
  );

  const missed = weekdays.length - coveredDays.length;
  const noteBits = [
    `Booked ~${perDayMin} min/day for "${pursuit.title}" through ${range.to}.`,
  ];
  if (pausedUids.length > 0)
    noteBits.push(
      `${pausedUids.length} ${pausedUids.length === 1 ? "block steps" : "blocks step"} aside and return after.`,
    );
  if (missed > 0)
    noteBits.push(
      `${missed} ${missed === 1 ? "day was" : "days were"} too full to book.`,
    );

  return {
    blocks: [...kept, ...pushBlocks],
    pausedUids,
    perDayMin,
    days: coveredDays,
    note: noteBits.join(" "),
  };
}
