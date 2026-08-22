/**
 * Tonight's sleep recommendation — it DEFENDS the user's stated target
 * (profile wake/sleep) and never chases recent behavior. The rule and its
 * states are docs/ENERGY_MODEL.md §2c.
 *
 * **`nowMs` is a parameter, never read ambiently:** the client recomputes this
 * every minute and the chat computes it at turn time, so it must never be baked
 * into a cached plan.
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
  /** How many minutes short of the full need to expect — the circadian alerting
   *  signal cuts sleep starting in the solar-day zone. 0 for night sleep. */
  expectedShortfallMin: number;
}

/**
 * The recovery path for night `daysAhead`, assuming the user follows tonight's
 * recommendation. **The pure walk-back only** — debt and nap adjustments apply
 * to tonight alone and live in `sleepGuidance`.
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

  // The guidance frame anchors on the PROFILE wake, not the observed one.
  const targetWake = parseClock(profile.wake);
  const target = parseClock(profile.sleep);
  const unfold = (m: number) => (mod(m) < targetWake ? mod(m) + 1440 : mod(m));
  const targetU = unfold(target);

  const pattern = health?.pattern;
  const observedU =
    pattern && pattern.nights >= G.minNightsForObserved
      ? unfold(pattern.onsetMin)
      : targetU;
  const gap = observedU - targetU; // + = reality runs later than the target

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

  // Debt pulls earlier, bounded by regularity and the forbidden zone.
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

  const naps = health?.naps ?? [];
  const lateNap = naps.some((n) => {
    if (n.asleepMin < G.lateNapMinLengthMin) return false;
    const endU = unfold(localMinutesOf(n.end, tz));
    return endU >= bedU - G.lateNapWindowMin && endU < bedU;
  });
  if (lateNap) bedU += G.lateNapDelayMin;

  if (opts.nextWakeMin != null) {
    let tomorrowWakeU = unfold(opts.nextWakeMin);
    if (tomorrowWakeU < 1440) tomorrowWakeU += 1440; // it's the NEXT cycle
    bedU = Math.min(bedU, tomorrowWakeU - needMinFor(profile));
  }
  const baseU = bedU; // the pre-slide recommendation

  // Never slide inside the just-woke window: the night is DONE, so the morning
  // after a late one shows the base recommendation rather than "sleep now".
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

  const sunriseClock = sunrise ? parseClock(sunrise) : 6 * 60;
  let sunriseU = unfold(sunriseClock);
  if (sunriseU <= baseU) sunriseU += 1440; // the NEXT sunrise after bed
  const cutoffU = Math.min(sunriseU, baseU + G.slideCapMin);
  if (state === "sliding" && bedU >= cutoffU) {
    // Past the give-up point the recommendation never disappears — it rolls
    // forward to the COMING cycle's pair.
    state = "next-cycle";
    bedU = baseU;
  }

  // The same rollover, seen from the far side: they skipped the night entirely
  // and are hours into a NEW cycle. A missing sync of last night's sleep must
  // never HIDE guidance, so the base pair stands.
  if (
    state === "upcoming" &&
    health &&
    (health.nights?.length ?? 0) > 0 &&
    !health.lastNight &&
    baseU - nowU > 600
  ) {
    state = "next-cycle";
  }

  // Display only, and pattern-anchored when stable — the recommendation above
  // stays target-led.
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
    // "Next day" relative to the BEDTIME's clock-day, not today's.
    wakeNextDay: Math.floor(wakeU / 1440) > Math.floor(bedU / 1440),
    melatonin: mel,
    basis,
    state,
    paysBackMin: health?.sleepDebt
      ? Math.min(90, Math.round(health.sleepDebt.hours * 30))
      : undefined,
  };
}
