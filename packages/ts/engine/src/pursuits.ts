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
  CycleActuals,
  DayBalance,
  GameDisposition,
  GoalCategory,
  NatureTag,
  OnboardingProfile,
  PlanBlock,
  Pursuit,
  PursuitLogEntry,
  QuotaReport,
  RecurringBlock,
  TimeKind,
  TrackedMedia,
  Weekday,
} from "@pendi/types";
import {
  FINISH_PUSH_PRIORITY,
  FOCUS_TUNING,
  PURSUIT_TUNING,
  QUOTA_TUNING,
} from "./catalog.js";
import { energyAt } from "./energy-model.js";
import { awakeWindow, parseClock } from "./energy-model.js";
import { defaultDelta } from "./activities.js";
import { seriesCanAutoComplete } from "./backlog.js";
import { sleepNeedMin } from "./health.js";
import {
  addDaysISO,
  bandFor,
  busyIntervalsOf,
  clock,
  daysBetweenISO,
  durationMin,
  firstFreeSlot,
  isoAt,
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

/** uid of an obligation pursuit's STANDING practice block (exam prep pinned
 *  to the sitting time) — its cadence lives in the schedule, so the daily
 *  suggestion engine leaves days with one alone. */
export const pursuitStudyUid = (id: string): string =>
  `pursuit-study-${sanitize(id)}`;

/** uid of an exam's fixed COACHING/tuition class block — a real obligation
 *  anchor on its set days. A day already carrying one needs no extra
 *  suggested session (its obligation slot is spoken for). */
export const pursuitCoachingUid = (id: string): string =>
  `pursuit-coaching-${sanitize(id)}`;

/**
 * Budget priority for a nature-tag set: obligation pins the minutes under
 * the ceiling (a funeral or community service is owed time even though it's
 * social); otherwise social → connection; otherwise personal. The non-budget
 * `leisure` tag never moves minutes — it only colors them.
 */
export function kindForNatures(
  natures: readonly NatureTag[],
  fallback: TimeKind = "personal",
): TimeKind {
  if (natures.includes("obligation")) return "work";
  if (natures.includes("social")) return "connection";
  if (natures.includes("personal")) return "personal";
  return fallback;
}

/**
 * How precisely a block should claim its time, from the person's DECLARED
 * register — {@link PlanBlock.precision}.
 *
 * `slot` for the work register, `window` for the leisure one. This is not
 * decoration: giving a leisure activity a specific time makes it feel like
 * work and measurably reduces enjoyment of the real thing, and a start time
 * ALONE is enough to do it (Tonietto & Malkoc 2016; docs/WELLBEING_EVIDENCE.md
 * §4.2 — precision buys +23pp follow-through and spends −1.09 enjoyment).
 * Precise scheduling costs a work-register task nothing, so obligation keeps
 * its slot.
 *
 * Read off `natures`, NEVER off the activity: the same show is a job for one
 * person and an evening off for another, and only they know which (§3).
 * Obligation wins over leisure the way it wins the budget in
 * {@link kindForNatures} — the standing volunteer shift is restorative AND
 * something you are expected at, and being late for it is a real cost.
 *
 * **Undefined means UNSTATED, and that is a real answer.** Tags carrying no
 * register (`personal`, `social` alone) say nothing about whether this is
 * work, so this returns nothing rather than guessing; `precision ?? "slot"`
 * downstream would resolve every unstated block to a precise time, which is
 * the §4.2 harm rather than the fix.
 */
export function precisionFor(
  natures: readonly NatureTag[] | undefined,
): "slot" | "window" | undefined {
  if (!natures?.length) return undefined;
  if (natures.includes("obligation")) return "slot";
  if (natures.includes("leisure")) return "window";
  return undefined;
}

/** Mechanical nature defaults by goal category — shown in the form, never
 *  silently authoritative: the user's own tags always win (leetcode is work
 *  for most and leisure for some). */
export function natureDefaultsForCategory(category: GoalCategory): NatureTag[] {
  switch (category) {
    case "social":
      return ["social", "leisure"];
    case "play":
    case "read":
    case "relax":
      return ["personal", "leisure"];
    case "chores":
      return ["obligation"];
    default:
      return ["personal"];
  }
}

/** Mechanical nature defaults by pursuit kind — the form preset; the user
 *  (or the LLM, asking) overrides freely. */
export function natureDefaultsForKind(kind: Pursuit["kind"]): NatureTag[] {
  return kind === "milestone" || kind === "one-off"
    ? ["personal"]
    : ["personal", "leisure"]; // finish-game/show/book + eternal practice
}

const hasTag = (p: Pursuit, t: NatureTag): boolean => p.nature.includes(t);

/** Which per-cycle waking budget a pursuit's sessions draw from. */
export function pursuitQuotaBucketOf(
  p: Pursuit,
): "youTime" | "social" | "obligated" {
  return hasTag(p, "obligation")
    ? "obligated"
    : hasTag(p, "social")
      ? "social"
      : "youTime";
}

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
 * SHRINKS progress back under it — growth never reopens, so a pursuit
 * closed early stays closed while more of it is logged. Hour-based progress
 * runs past its estimate freely (see `isComfortGame`). Pure — server and
 * local mode call this same function.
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
  const reopens =
    structural && p.status === "done" && !finished && entry.delta < 0;
  return {
    ...p,
    progress: { ...p.progress, current },
    log,
    status: finished ? "done" : reopens ? "active" : p.status,
    completedAt: finished
      ? (p.completedAt ?? entry.at)
      : reopens
        ? undefined
        : p.completedAt,
  };
}

/**
 * The pursuit's honest finish line against its linked media. Legacy promotes
 * wrote `total` = the listed episode count before the run status existed, so
 * a stored total that merely mirrors an OPEN run's listed count is machine-
 * aimed — a bookmark at the cour, not a finish line — and must not complete
 * anything. A total that differs from the listed count is the user's own
 * target and always wins; on a settled (or unlinked) row the stored total
 * stands as-is.
 */
export function pursuitFinishTotal(
  p: Pick<Pursuit, "progress">,
  meta: TrackedMedia["meta"] | undefined,
): number | undefined {
  const total = p.progress.total;
  if (total == null || seriesCanAutoComplete(meta)) return total ?? undefined;
  return total === meta?.episodes ? undefined : total;
}

/**
 * Apply a progress log against the pursuit's HONEST finish line (see
 * `pursuitFinishTotal`): a machine-aimed open-run total is set aside for the
 * clamp/completion decision and restored on the result, so logging against a
 * still-airing show can catch up but never finish at the cour. The shared
 * door for every log path that knows the linked media row.
 */
export function applyProgressLogWithMedia(
  p: Pursuit,
  entry: PursuitLogEntry,
  meta: TrackedMedia["meta"] | undefined,
): Pursuit {
  const finishTotal = pursuitFinishTotal(p, meta);
  if (finishTotal === p.progress.total) return applyProgressLog(p, entry);
  const next = applyProgressLog(
    { ...p, progress: { ...p.progress, total: finishTotal } },
    entry,
  );
  // The stored total stays on the row (it may be a target the user set that
  // happens to equal the listed count) — only the completion math ignored it.
  return { ...next, progress: { ...next.progress, total: p.progress.total } };
}

/**
 * Mirror a media-linked pursuit's episode/chapter progress onto the watchlist's
 * watched-episode count. Returns the pursuit with one net-change log entry
 * applied (source `media-sync`), or `null` when it is not an episode/chapter
 * pursuit or is already in step. The single door both the REST controller and
 * the on-device media path call, so marking an episode also updates the pursuit.
 */
export function pursuitCurrentFromWatched(
  p: Pursuit,
  watchedCount: number,
  at: string,
  meta?: TrackedMedia["meta"],
): Pursuit | null {
  if (p.progress.unit !== "episodes" && p.progress.unit !== "chapters")
    return null;
  const delta = watchedCount - p.progress.current;
  if (delta === 0) return null;
  // Aim the finish line at the show's real length the first time we know it,
  // so applyProgressLog's structural clamp/auto-complete can fire — but only
  // once the run is over: an airing show's listed count is how much is out so
  // far, not an ending, and catching up must never read as finishing.
  const base =
    p.progress.total == null &&
    meta?.episodes != null &&
    seriesCanAutoComplete(meta)
      ? { ...p, progress: { ...p.progress, total: meta.episodes } }
      : p;
  return applyProgressLogWithMedia(
    base,
    {
      at,
      delta,
      note: "synced from the watchlist",
      source: "media-sync",
    },
    meta,
  );
}

/**
 * Mirror a media row's full watched state onto its linked pursuit: credit the
 * watched-count delta (episode/chapter pursuits), and carry a completion
 * across regardless of unit — a title marked done (explicitly, or because its
 * settled run got fully watched) leaves no active pursuit stranded behind it.
 * The mirror is symmetric for the user's word: pass `explicitReopen` when the
 * patch carried completed:false against a completed row, and a done linked
 * pursuit reactivates too. (Only the caller knows that transition — a done
 * pursuit beside an un-completed row is otherwise legitimate, e.g. a reached
 * catch-up target — so it can never be inferred from the row alone.)
 * Returns `null` when nothing changes. The one rule the REST controller, the
 * on-device media path, and the read-time settle heal all share.
 */
export function syncPursuitFromMedia(
  p: Pursuit,
  media: Pick<TrackedMedia, "watchedEpisodes" | "completedAt" | "meta">,
  at: string,
  options: { explicitReopen?: boolean } = {},
): Pursuit | null {
  const synced = pursuitCurrentFromWatched(
    p,
    media.watchedEpisodes.length,
    at,
    media.meta,
  );
  const base = synced ?? p;
  if (media.completedAt && base.status !== "done") {
    return {
      ...base,
      status: "done",
      completedAt: base.completedAt ?? media.completedAt,
    };
  }
  if (!media.completedAt && options.explicitReopen && base.status === "done") {
    return { ...base, status: "active", completedAt: undefined };
  }
  return synced;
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
  const { wake, sleep } = awakeWindow(profile);
  const waking = sleep - wake;
  const ceiling =
    waking - youTimeTargetFor(profile) - QUOTA_TUNING.maintenanceMin;
  return Math.min(780, Math.max(300, ceiling));
}

const durOf = (b: PlanBlock): number => durationMin(b.start, b.end);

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
  actuals?: CycleActuals,
): QuotaReport {
  const sum = (kind: string) =>
    blocks.filter((b) => b.kind === kind).reduce((n, b) => n + durOf(b), 0);
  const breakMin = sum("break");
  const plannedSocial = balance.connectionMin ?? sum("connection");
  const sleepTarget = needMinFor(profile);
  const youTimeTarget = youTimeTargetFor(profile);
  const socialTarget = socialTargetFor(profile);
  // Reality over allotment: a logged actual (you-time / social) is what
  // actually happened, so it speaks over the plan for unmet-need detection —
  // the same policy the donut already applies (docs/GOALS.md). A user who
  // logged a real social/solo cycle is never nudged "under" against the plan.
  const socialPlanned = actuals?.socialMin ?? plannedSocial;
  const youTimePlanned =
    actuals?.youTimeMin ??
    Math.max(
      0,
      balance.freeMin + balance.personalMin - breakMin - plannedSocial,
    );

  // Recharge dial (docs/ATTENTION_STYLE.md §3): when `engaged`, minutes of
  // mastery/control activity (practice/create blocks not already counted as
  // leisure-character) satisfy the leisure LENS at a discounted weight —
  // what counts as restorative changes, never the targets, and a quiet-rest
  // day is never wrong. Unset = the lens reads exactly today's minutes.
  const baseLeisureMin = balance.leisureMin ?? 0;
  const leisureLensMin =
    profile.focusStyle?.recharge === "engaged"
      ? baseLeisureMin +
        Math.round(
          FOCUS_TUNING.masteryRestorativeWeight *
            blocks
              .filter(
                (b) =>
                  (b.category === "practice" || b.category === "create") &&
                  !(
                    b.natures?.includes("leisure") ||
                    b.activityType === "leisure"
                  ) &&
                  // Mastery restores only when it's want-to for THIS person:
                  // a dreaded or purely have-to practice is effort, not
                  // recovery (Sonnentag's mastery needs engagement; appeal
                  // and the entity's own nature tags are the per-task call).
                  b.appeal !== "dread" &&
                  !(b.natures?.includes("obligation") && b.appeal !== "love"),
              )
              .reduce((n, b) => n + durOf(b), 0),
        )
      : baseLeisureMin;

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
    leisure: lensOf(
      leisureLensMin,
      QUOTA_TUNING.leisureFloorMin,
      QUOTA_TUNING.leisureCeilMin,
    ),
    movement: lensOf(
      balance.movementMin ?? 0,
      QUOTA_TUNING.movementFloorMin,
      QUOTA_TUNING.movementCeilMin,
    ),
    obligated: {
      plannedMin: balance.obligatedMin,
      maxMin: max,
      state: balance.obligatedMin > max ? "over" : "ok",
      loaded: balance.obligatedMin > 0,
    },
  };
}

/** A soft lens entry: none / thin / ok / high against a research band. */
function lensOf(
  plannedMin: number,
  floorMin: number,
  ceilMin: number,
): NonNullable<QuotaReport["leisure"]> {
  return {
    plannedMin,
    floorMin,
    ceilMin,
    state:
      plannedMin === 0
        ? "none"
        : plannedMin < floorMin
          ? "thin"
          : plannedMin > ceilMin
            ? "high"
            : "ok",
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
 * Place at most one suggested session in free time. Eligibility and shape
 * follow the pursuit's NATURE (want-to/have-to are different animals —
 * Milyavskaya 2015; Sheldon & Elliot 1999):
 *  - personal/social pursuits ride the goal gradient (`d_t ≤
 *    suggestMaxDistance`) for a relaxed evening session;
 *  - obligation pursuits (exams, career) are deadline-driven instead: a
 *    target date within ~90 days earns a steady daytime focus session —
 *    but only inside the obligated ceiling, never out of leisure (have-to
 *    work placed as "you time" undermines the detachment that makes
 *    leisure restore — Sonnentag & Fritz 2007). Days already carrying the
 *    pursuit's standing practice block are left alone.
 * Among eligible candidates the day's QUOTA STATE picks: the pursuit whose
 * budget runs furthest under its target leads; the gradient breaks ties.
 * Dismissable via the ordinary `exclude` override.
 */
export function placePursuitBlock(
  blocks: PlanBlock[],
  profile: OnboardingProfile,
  date: string,
  curve: number[],
  effectiveSleepMin: number,
  pursuits: readonly Pursuit[] | undefined,
  excluded: ReadonlySet<string>,
  balance?: DayBalance,
  actuals?: CycleActuals,
  nowMin?: number,
): PlanBlock | null {
  if (!pursuits?.length) return null;
  if (blocks.some((b) => b.uid.startsWith("pursuit-push-"))) return null;
  if (inCompletionCooldown(pursuits, date)) return null;

  // Reality over allotment: a logged you-time/social cycle steers the
  // starvation check below, the same as need-detection (docs/GOALS.md).
  const report = balance
    ? quotaReportFor(profile, balance, blocks, actuals)
    : null;
  const deficitOf = (p: Pursuit): number => {
    if (!report) return 0;
    const bucket = pursuitQuotaBucketOf(p);
    if (bucket === "obligated") return 0; // nobody *wants* more obligation
    const q = bucket === "social" ? report.social : report.youTime;
    return Math.max(0, q.targetMin - q.plannedMin);
  };
  const ceilingRoom = (extraMin: number): boolean => {
    if (!report?.obligated) return true;
    return report.obligated.plannedMin + extraMin <= report.obligated.maxMin;
  };

  const eligible = pursuits.filter(
    (p) =>
      p.status === "active" &&
      !excluded.has(pursuitSuggestUid(p.id)) &&
      !isComfortGame(p),
  );

  // Obligation pursuits: deadline-driven, ceiling-bound, and skipped when
  // the standing practice block already covers the day.
  const obligationCandidates = eligible
    .filter(
      (p) =>
        hasTag(p, "obligation") &&
        // Exams own their placement via placeExamPractice (rotating windows on
        // a fixed cadence) — never double them up with a deadline suggestion.
        p.exam == null &&
        p.targetDate != null &&
        daysBetweenISO(date, p.targetDate) >= 0 &&
        daysBetweenISO(date, p.targetDate) <= 90 &&
        // …but an un-migrated exam (stored study/coaching block, no `exam`
        // field yet) still gets left alone on days it already covers.
        !blocks.some(
          (b) =>
            b.uid === pursuitStudyUid(p.id) ||
            b.uid === pursuitCoachingUid(p.id),
        ) &&
        ceilingRoom(45),
    )
    .sort((a, b) =>
      (a.targetDate ?? "9999") < (b.targetDate ?? "9999") ? -1 : 1,
    );

  const leisureCandidates = eligible
    .filter((p) => !hasTag(p, "obligation"))
    .map((p) => ({ p, d: goalDistanceOf(p) }))
    .filter(
      (c): c is { p: Pursuit; d: number } =>
        c.d != null && c.d <= PURSUIT_TUNING.suggestMaxDistance,
    )
    .sort((a, b) => {
      // The under-served budget leads (quota-matching beats gradient)…
      const da = deficitOf(a.p);
      const db = deficitOf(b.p);
      if (da !== db) return db - da;
      // …then closest to the finish line, then nearest target date.
      if (a.d !== b.d) return a.d - b.d;
      const at = a.p.targetDate ?? "9999-12-31";
      const bt = b.p.targetDate ?? "9999-12-31";
      return at < bt ? -1 : 1;
    });

  // A deadline inside the horizon outranks leisure for the day's one slot —
  // have-to goals need scheduled structure (Milyavskaya 2015). EXCEPTION: on a
  // you-time-starved day, the slot goes to a leisure pursuit that's genuinely
  // near the finish line instead. Restorative time is a deficit to relieve too
  // (the you-time floor is stress-mediated — Sharif 2021; detachment restores —
  // Sonnentag & Fritz 2007), and the obligation still has its standing
  // practice/exam blocks for deadline coverage, so the deadline isn't dropped.
  const topObligation = obligationCandidates[0] ?? null;
  const topLeisure = leisureCandidates[0] ?? null;
  const youTimeStarved = report?.youTime.state === "under";
  const leisureFirst =
    topLeisure != null &&
    youTimeStarved &&
    topLeisure.d <= PURSUIT_TUNING.pushMaxDistance;
  const chosen: { p: Pursuit; d: number | null } | null = leisureFirst
    ? topLeisure
    : topObligation != null
      ? { p: topObligation, d: goalDistanceOf(topObligation) }
      : topLeisure;
  if (!chosen) return null;
  const { p, d } = chosen;
  const obligation = hasTag(p, "obligation");

  const { wake, sleep } = awakeWindow(profile);
  const L = sleep - wake;
  // Leisure sessions live in the evening; obligation sessions take the
  // daytime (focus work at waking-day energy, leisure left intact). On the
  // current day the window floors at now — a suggestion never lands in the
  // past (pre-wake nowMin means the day hasn't started; no floor).
  let from = wake + Math.round(L * (obligation ? 0.2 : 0.55));
  if (nowMin != null && nowMin >= wake) from = Math.max(from, nowMin);
  const until = Math.min(effectiveSleepMin, sleep + 120) - 15; // wind-down rim
  const unfold = (m: number) => (m < wake ? m + 1440 : m);
  const slot = firstFreeSlot(busyIntervalsOf(blocks, unfold), from, until, 45);
  if (!slot) return null;

  const remaining = pursuitRemainingMin(p);
  const dur = Math.max(
    20,
    Math.min(
      PURSUIT_TUNING.sessionMaxMin,
      slot[1] - slot[0],
      remaining ?? PURSUIT_TUNING.sessionMaxMin,
    ),
  );
  const pct = d != null ? Math.round((1 - d) * 100) : null;
  const closing =
    remaining != null && remaining <= dur
      ? `the ending fits inside this slot`
      : `the ending is in sight`;
  // The session's shape follows the pursuit's nature — its minutes land in
  // the budget they belong to (work for obligations, connection for social),
  // so the balance donut and the ceiling read true.
  const social = hasTag(p, "social");
  const leisurely = p.nature.includes("leisure");
  const recommendation = obligation
    ? social
      ? `${p.title} — owed and shared at once${p.targetDate ? `; ${p.targetDate} is on the calendar` : ""}. Showing up is the whole assignment.`
      : `Steady prep for ${p.title}${p.targetDate ? ` — ${p.targetDate} is on the calendar` : ""}. Spaced sessions beat cramming, and this one fits inside your ceiling.`
    : social
      ? `You're ~${pct}% through ${p.title} — good company makes it count twice. Only if it sounds fun.`
      : `You're ~${pct}% through ${p.title} — a relaxed session here and ${closing}. Only if it sounds fun.`;
  return {
    id: `${date}-${pursuitSuggestUid(p.id)}`,
    uid: pursuitSuggestUid(p.id),
    recurring: false,
    title: p.title,
    start: isoAt(date, slot[0]),
    end: isoAt(date, slot[0] + dur),
    kind: kindForNatures(p.nature),
    energy: bandFor(energyAt(curve, slot[0] % 1440)),
    recommendation,
    activityType: leisurely ? "leisure" : obligation ? "focus" : "leisure",
    category: obligation
      ? "practice"
      : social
        ? "social"
        : CATEGORY_FOR_KIND[p.kind],
    interest: p.title,
    energyRequirement: obligation && !leisurely ? 0.6 : 0.25,
    expectedEnergyDelta: defaultDelta(
      leisurely ? "leisure" : obligation ? "focus" : "leisure",
    ),
    value: obligation ? 0.7 : 0.6,
    natures: p.nature,
    ...(p.appeal ? { appeal: p.appeal } : {}),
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

  const { wake, sleep } = awakeWindow(profile);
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
      // The push inherits the pursuit's budget and character: an obligation's
      // final stretch is obligated focus time, never disguised leisure.
      kind: kindForNatures(pursuit.nature),
      activityType: pursuit.nature.includes("leisure")
        ? "leisure"
        : hasTag(pursuit, "obligation")
          ? "focus"
          : "leisure",
      rrule: rruleFor(days.length === weekdays.length ? [] : days),
      startLocal: clock(startMin),
      durationMin: perDayMin,
      goal: pursuit.title,
      category,
      energyRequirement:
        hasTag(pursuit, "obligation") && !pursuit.nature.includes("leisure")
          ? 0.6
          : 0.35,
      value: 0.65,
      ...(pursuit.appeal ? { appeal: pursuit.appeal } : {}),
      recommendation: `This slot is spoken for — it's how the ending of ${pursuit.title} happens. Everything else comes back after ${range.to}.`,
      natures: pursuit.nature,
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
