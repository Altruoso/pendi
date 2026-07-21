/**
 * The weekly capacity forecast — how much of each weekday a person actually
 * has, and how much of it sits INSIDE each commitment.
 *
 * This exists to break a cycle. Project capacity wants to know the day's real
 * free time, but `expandSchedule` → `placeProjectBlocks` → `capacityFill`
 * means asking the day plan for it would ask `expandSchedule` for its own
 * output. So the forecast is derived from the recurring SKELETON
 * (`buildBaseSchedule`) instead: sleep, the gentle start, breaks, commitments
 * + commute, wind-down and the placed goals. The skeleton is entirely
 * project-independent and already computed before any project is placed, so
 * reading it costs nothing and closes the loop.
 *
 * A forecast, never a verdict. It says what a TYPICAL Tuesday holds, because
 * a weekly skeleton is the only project-independent statement of a person's
 * time that exists. Per-day overrides, external calendar events and the
 * conflict repair all move real days off it; every consumer must treat these
 * minutes as the honest expectation, not a promise.
 */
import type {
  Commitment,
  OnboardingProfile,
  RecurringBlock,
  Weekday,
} from "@pendi/types";
import { awakeWindow, parseClock } from "./energy-model.js";
import { buildBaseSchedule } from "./schedule.js";
import { WEEKDAY_ORDER, daysOfRrule, type Interval } from "./time.js";

/** What one weekday holds. */
export interface DayCapacity {
  weekday: Weekday;
  /**
   * Unclaimed minutes in the placeable daytime band, after the skeleton.
   *
   * The band is the same one `placeProjectBlocks` sweeps — the waking day
   * minus its first fifth (deadline work runs at waking-day energy, leaving
   * the evening intact) and minus the wind-down rim — so the number answers
   * the question the fill actually asks. Time inside a commitment is NOT free:
   * it is reported separately below, because it is a different pool.
   */
  freeMin: number;
  /**
   * Minutes available INSIDE each commitment on this weekday, keyed by the
   * commitment's own id.
   *
   * `Commitment.headspaceMin` is the answer when the person gave one — and
   * **zero is a real answer**, meaning this container hosts no work at all.
   * Absent, it falls back to the span minus whatever the skeleton already puts
   * inside it (lunch splitting a workday, a standing meeting), which is the
   * same containment-by-TIME stance `busyInside` takes in projects.ts.
   */
  insideCommitment: Record<string, number>;
}

export type WeeklyCapacity = Record<Weekday, DayCapacity>;

/** Merge overlapping intervals, then total the minutes they cover inside
 *  `[lo, hi]`. Deterministic: sort by start, sweep once. */
function coveredWithin(ivs: Interval[], lo: number, hi: number): number {
  if (hi <= lo) return 0;
  const clipped = ivs
    .map(([s, e]): Interval => [Math.max(s, lo), Math.min(e, hi)])
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let curEnd = lo;
  for (const [s, e] of clipped) {
    const start = Math.max(s, curEnd);
    if (e > start) {
      total += e - start;
      curEnd = e;
    }
  }
  return total;
}

/** A commitment's span in minutes from its own clock, unwrapping an overnight
 *  end (the 22:00 → 06:00 shift is 8 hours, not −16). Mirrors the private
 *  helper in projects.ts; both read the same two fields defensively, because
 *  on-device rows written by older builds can be missing them. */
function commitmentSpanMin(c: Commitment): number {
  const s = parseClock(c.start ?? "09:00");
  const e = parseClock(c.end ?? "17:00");
  return (e <= s ? e + 1440 : e) - s;
}

/**
 * The forecast, from a skeleton the caller already has.
 *
 * Split out from {@link weeklyCapacity} so a caller holding a RESOLVED
 * schedule version (a user-edited one, not the profile's derived base) can
 * forecast from what the person actually runs.
 */
export function capacityFromSkeleton(
  skeleton: RecurringBlock[],
  profile: OnboardingProfile,
): WeeklyCapacity {
  const { wake, sleep, unfold } = awakeWindow(profile);
  const L = sleep - wake;
  // The placement band placeProjectBlocks sweeps (`from`/`until` there). Kept
  // in step with it deliberately: a forecast measured over a different window
  // than the one the placer uses would be a number nobody can act on.
  const bandFrom = wake + Math.round(L * 0.2);
  const bandUntil = sleep - 15;

  /** The skeleton's blocks for one weekday, in the unfolded waking frame. */
  const spansOn = (
    day: Weekday,
  ): { block: RecurringBlock; span: Interval }[] => {
    const out: { block: RecurringBlock; span: Interval }[] = [];
    for (const b of skeleton) {
      if (!daysOfRrule(b.rrule).includes(day)) continue;
      const s = unfold(parseClock(b.startLocal));
      out.push({ block: b, span: [s, s + Math.max(5, b.durationMin)] });
    }
    return out;
  };

  const commitments = profile.commitments ?? [];

  const week = {} as WeeklyCapacity;
  for (const day of WEEKDAY_ORDER) {
    const blocks = spansOn(day);
    const busy: Interval[] = blocks.map((x) => x.span);

    // Commute is real unavailable time and the skeleton emits no block for it
    // — buildBaseSchedule only marks it busy internally. Read straight off the
    // commitment rather than re-deriving schedule.ts's padding rules: the
    // dread lead-in is an attention-style pad, not time the person is gone.
    for (const c of commitments) {
      if (!(c.days ?? []).includes(day)) continue;
      const commute = c.commuteMin ?? 0;
      if (commute <= 0) continue;
      const cs = unfold(parseClock(c.start ?? "09:00"));
      const ce = cs + commitmentSpanMin(c);
      busy.push([cs - commute, cs], [ce, ce + commute]);
    }

    const insideCommitment: Record<string, number> = {};
    for (const c of commitments) {
      if (!(c.days ?? []).includes(day)) continue;
      // Zero is legal and means "hosts no work". Short-circuit it here so no
      // consumer has to remember to: a 0 that arrived by subtraction and a 0
      // the person declared must read the same downstream.
      if (c.headspaceMin === 0) {
        insideCommitment[c.id] = 0;
        continue;
      }
      const cs = unfold(parseClock(c.start ?? "09:00"));
      const span = commitmentSpanMin(c);
      const ce = cs + span;
      const label = (c.label ?? "").trim().toLowerCase();
      // What else the skeleton already puts inside this span. The commitment's
      // OWN segments are the container being carved up, not an obstacle to it
      // — matched by containment plus label, exactly as busyInside does,
      // because schedule.ts splits a commitment around lunch into segments
      // that both carry its label and neither naming scheme is a contract.
      const occupied = blocks
        .filter(({ block, span: [bs, be] }) => {
          if (bs < cs || be > ce) return false; // not inside
          return (block.title ?? "").trim().toLowerCase() !== label;
        })
        .map((x) => x.span);
      const open = Math.max(0, span - coveredWithin(occupied, cs, ce));
      insideCommitment[c.id] =
        c.headspaceMin != null ? Math.min(c.headspaceMin, span) : open;
    }

    const bandLen = Math.max(0, bandUntil - bandFrom);
    week[day] = {
      weekday: day,
      freeMin: Math.max(0, bandLen - coveredWithin(busy, bandFrom, bandUntil)),
      insideCommitment,
    };
  }
  return week;
}

/**
 * The forecast for a profile — the weekly skeleton, measured.
 *
 * Pure and cheap enough to call per plan: `buildBaseSchedule` is a bounded
 * weekly placement pass, and the day plan already runs it once.
 */
export function weeklyCapacity(profile: OnboardingProfile): WeeklyCapacity {
  return capacityFromSkeleton(buildBaseSchedule(profile), profile);
}

/** Free minutes across the whole week — the denominator for "does this week
 *  hold what I have promised it". */
export function weeklyFreeMin(capacity: WeeklyCapacity): number {
  return WEEKDAY_ORDER.reduce((n, d) => n + capacity[d].freeMin, 0);
}

/**
 * The one scalar `ProjectCapacityCtx.dailyBudgetMin` wants: what a typical day
 * can give a project that has not declared its own budget.
 *
 * Three properties, each deliberate:
 *
 *  - **The median, not the mean.** One wide Saturday must not inflate the
 *    weekday answer, and one fully-booked Wednesday must not deflate it.
 *  - **Capped at the tuning default.** A person with a wide-open week does not
 *    get an auto-generated, more aggressive plan than they have today; the
 *    forecast only ever makes the default MORE honest, never larger. Deciding
 *    to spend six free hours on a project is theirs to declare
 *    (docs/WELLBEING_EVIDENCE.md §0.0 — the evidence binds our initiative).
 *  - **Floored at one real session.** A fully-committed week would otherwise
 *    hand back 0, which is the documented hazard: `capacityFill`'s remaining
 *    total stops decreasing (it spins to the horizon guard) and
 *    `remaining / budget` becomes NaN. A project the person deliberately
 *    created deserves the smallest real session rather than silence.
 */
export function typicalProjectBudgetMin(
  capacity: WeeklyCapacity,
  opts: { floorMin: number; ceilingMin: number },
): number {
  const free = WEEKDAY_ORDER.map((d) => capacity[d].freeMin).sort(
    (a, b) => a - b,
  );
  // Seven days: the median is the 4th. Written generically so the helper does
  // not silently depend on the week's length.
  const mid = free[Math.floor(free.length / 2)] ?? 0;
  return Math.max(opts.floorMin, Math.min(opts.ceilingMin, Math.round(mid)));
}
