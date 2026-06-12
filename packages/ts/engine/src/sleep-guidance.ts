/**
 * Tonight's sleep recommendation — and it DEFENDS the user's stated target
 * (profile wake/sleep), it never chases recent behavior
 * (docs/ENERGY_MODEL.md §2c). Pure: `nowMs` is a parameter, so the client
 * recomputes it every minute and the chat computes it at turn time; it is
 * never baked into cached plans.
 *
 * The rule, grounded in chronotherapy practice and post-bad-night guidance:
 *  - One late night changes NOTHING: the observed value is a multi-night
 *    median, and the recommendation holds the target ("keep your regular
 *    bedtime — sleeping in is self-inflicted jet lag").
 *  - CHRONIC drift (the median itself moved) walks back toward the target
 *    at ≤30 min per night — the practical phase-advance rate. The
 *    recommendation always lies between the observed median and the target,
 *    so it is both realistic (forbidden zone) and converging.
 *  - Debt pulls modestly earlier; regularity still beats heroics
 *    (never below target − 45).
 *
 * States:
 *  - upcoming     · bedtime is still ahead — show it.
 *  - sliding      · the user is awake past the window; the recommendation
 *                   keeps moving to stay ≥30 min after "now".
 *  - next-cycle · they've sailed through the night (a shift or an
 *                   intentional all-nighter) — stop recommending sleep.
 */
import type {
  HealthSnapshot,
  OnboardingProfile,
  SleepGuidance,
} from "@pendi/types";
import { melatoninWindow, parseClock } from "./energy-model.js";
import { localMinutesOf } from "./health.js";
import { needMinFor } from "./pursuits.js";
import { ENTRAINMENT_TUNING as E, GUIDANCE_TUNING as G } from "./catalog.js";

const mod = (m: number) => ((m % 1440) + 1440) % 1440;
const ceil15 = (m: number) => Math.ceil(m / 15) * 15;

/** One projected night of the recovery path. */
export interface ProjectedSleepCycle {
  /** Recommended lights-out for night `daysAhead`, clock minutes. */
  bedtimeMin: number;
  /** Implied wake, clock minutes. */
  wakeMin: number;
  /** True when the wake lands past midnight relative to the bedtime. */
  wakeNextDay: boolean;
  /** Projected melatonin window for that night (assumes compliance). */
  melatonin: { startMin: number; endMin: number };
  /** Whether the projection is mid-recovery or already at the target. */
  recovered: boolean;
  /**
   * Day sleep runs short — the circadian alerting signal cuts sleep that
   * starts in the solar-day zone by ~1–2 h. Forecasts should expect this
   * many minutes less than the full need (0 for night sleep).
   */
  expectedShortfallMin: number;
}

/**
 * The recovery path, night by night: assuming the user follows tonight's
 * recommendation, each subsequent night walks another ≤30 min toward the
 * target — so paging Today → tomorrow → the day after shows the pattern
 * converging back to the ideal instead of one frozen suggestion. Debt and
 * nap adjustments apply to tonight only (`sleepGuidance`); the projection
 * is the pure walk-back.
 */
export function projectedSleepCycle(
  health: HealthSnapshot | undefined,
  profile: OnboardingProfile,
  daysAhead: number,
): ProjectedSleepCycle {
  const targetWake = parseClock(profile.wake);
  const target = parseClock(profile.sleep);
  const unfold = (m: number) => (mod(m) < targetWake ? mod(m) + 1440 : mod(m));
  const targetU = unfold(target);
  const pattern = health?.pattern;
  const observedU =
    pattern && pattern.nights >= G.minNightsForObserved
      ? unfold(pattern.onsetMin)
      : targetU;
  const gap = observedU - targetU;
  // After night k the residual drift is |gap| − (k+1)·step, floored at 0.
  const residual =
    Math.sign(gap) *
    Math.max(0, Math.abs(gap) - (daysAhead + 1) * G.walkBackStepMin);
  const bedU =
    Math.abs(gap) <= G.walkBackStepMin ? targetU : targetU + residual;
  const wakeU = bedU + needMinFor(profile);
  const bedClock = mod(bedU);
  const daySleep =
    bedClock >= E.daySleepZoneStartMin && bedClock <= E.daySleepZoneEndMin;
  return {
    bedtimeMin: bedClock,
    wakeMin: mod(wakeU),
    wakeNextDay: Math.floor(wakeU / 1440) > Math.floor(bedU / 1440),
    melatonin: { startMin: mod(bedU - 120), endMin: bedClock },
    recovered: residual === 0,
    expectedShortfallMin: daySleep ? E.daySleepPenaltyMin : 0,
  };
}

export function sleepGuidance(
  health: HealthSnapshot | undefined,
  profile: OnboardingProfile,
  nowMs: number,
  sunrise?: string,
  opts: {
    /** Tomorrow's explicit wake (clock min) — tonight back-plans from it:
     *  "marathon at 05:00" → lights out by 21:00, full need preserved. */
    nextWakeMin?: number;
  } = {},
): SleepGuidance {
  const tz = health?.tzOffsetMin ?? 0;

  // The guidance frame anchors on the PROFILE wake — the user's stated day.
  // (The observed pattern still anchors the physiology display: melatonin
  // band, grogginess; here it only bounds how fast we can walk back.)
  const targetWake = parseClock(profile.wake);
  const target = parseClock(profile.sleep);
  const unfold = (m: number) => (mod(m) < targetWake ? mod(m) + 1440 : mod(m));
  const targetU = unfold(target);

  // Observed onset median (≥3 nights — robust to any single bad night).
  const pattern = health?.pattern;
  const observedU =
    pattern && pattern.nights >= G.minNightsForObserved
      ? unfold(pattern.onsetMin)
      : targetU;
  const gap = observedU - targetU; // + = reality runs later than the target

  // 1 · Walk-back: between observed and target, ≤30 min/night of progress.
  let bedU: number;
  let basis: SleepGuidance["basis"] = "profile";
  if (gap > G.walkBackStepMin) {
    bedU = observedU - G.walkBackStepMin;
    basis = "observed";
  } else if (gap < -G.walkBackStepMin) {
    bedU = observedU + G.walkBackStepMin;
    basis = "observed";
  } else {
    bedU = targetU;
  }

  // 2 · Debt pulls earlier — bounded by regularity and the forbidden zone.
  const debtIndex = health?.sleepDebt?.index ?? 0;
  bedU -= Math.min(
    G.debtAdvanceMaxMin,
    Math.round(G.debtAdvanceMaxMin * debtIndex),
  );
  bedU = Math.max(
    bedU,
    targetU - G.earlyFloorMin,
    observedU - G.forbiddenZoneFloorMin,
  );

  // 3 · A late, meaty nap pushes it back out.
  const naps = health?.naps ?? [];
  const lateNap = naps.some((n) => {
    if (n.asleepMin < G.lateNapMinLengthMin) return false;
    const endU = unfold(localMinutesOf(n.end, tz));
    return endU >= bedU - G.lateNapWindowMin && endU < bedU;
  });
  if (lateNap) bedU += G.lateNapDelayMin;

  // 3b · An explicit wake tomorrow wins: back-plan so the full need fits.
  if (opts.nextWakeMin != null) {
    let tomorrowWakeU = unfold(opts.nextWakeMin);
    if (tomorrowWakeU < 1440) tomorrowWakeU += 1440; // it's the NEXT cycle
    bedU = Math.min(bedU, tomorrowWakeU - needMinFor(profile));
  }
  const baseU = bedU; // the pre-slide recommendation

  // 4 · Sliding: due/past and still awake → stay ahead of now. Never within
  // the just-woke window (the night is DONE; tonight's rec is the base one).
  const nowU = unfold(localMinutesOf(nowMs, tz));
  const justWoke =
    health?.lastNight != null &&
    nowMs - health.lastNight.end >= 0 &&
    nowMs - health.lastNight.end < G.justWokeGuardMin * 60_000;
  let state: SleepGuidance["state"] = "upcoming";
  if (!justWoke && nowU >= bedU - G.slideTriggerLeadMin) {
    state = "sliding";
    bedU = ceil15(nowU + G.slideBufferMin);
  }

  // 5 · The give-up point: the first of (sunrise after the base bedtime,
  // base + 8 h). Past it, stop recommending — they're through the night.
  const sunriseClock = sunrise ? parseClock(sunrise) : 6 * 60;
  let sunriseU = unfold(sunriseClock);
  if (sunriseU <= baseU) sunriseU += 1440; // the NEXT sunrise after bed
  const cutoffU = Math.min(sunriseU, baseU + G.slideCapMin);
  if (state === "sliding" && bedU >= cutoffU) {
    // Through the night: the recommendation never disappears — it rolls
    // forward to the COMING cycle's pair (the regular bedtime tonight, and
    // the wake that follows it).
    state = "next-cycle";
    bedU = baseU;
  }

  // 5b · The wrapped case the clock can't express: the user skipped the
  // night entirely and is now deep into a NEW cycle (now sits hours before
  // the next base bedtime, yet no main sleep ended today even though they
  // normally track it). That IS "through the night", seen from the far side.
  if (
    state === "upcoming" &&
    health &&
    (health.nights?.length ?? 0) > 0 &&
    !health.lastNight &&
    baseU - nowU > 600
  ) {
    // Same rollover, seen from the far side — and a missing sync of last
    // night's sleep must never HIDE guidance: the base pair stands.
    state = "next-cycle";
  }

  // The physiology window for display: pattern-anchored when stable (the
  // anchors drive the curve; the recommendation above stays target-led).
  const mel =
    health && pattern?.stable
      ? {
          startMin: mod(pattern.onsetMin - 120),
          endMin: mod(pattern.onsetMin),
        }
      : melatoninWindow(profile);

  const need = needMinFor(profile);
  const wakeU = bedU + need;
  return {
    bedtimeMin: mod(bedU),
    wakeMin: mod(wakeU),
    // "Next day" relative to the bedtime's own clock-day: the implied wake
    // crosses midnight when the unfolded wake passes a 1440 boundary the
    // bedtime hasn't.
    wakeNextDay: Math.floor(wakeU / 1440) > Math.floor(bedU / 1440),
    melatonin: mel,
    basis,
    state,
    paysBackMin: health?.sleepDebt
      ? Math.min(90, Math.round(health.sleepDebt.hours * 30))
      : undefined,
  };
}
