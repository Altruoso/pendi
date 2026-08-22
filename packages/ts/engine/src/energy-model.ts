/**
 * Energy/alertness model — the deterministic chronobiology behind Pendi.
 * Implements docs/ENERGY_MODEL.md §1–§3, which owns the science and every
 * argument behind it. Pure functions; no I/O.
 */
import type {
  OnboardingProfile,
  PlanBlock,
  EnergyPoint,
  FocusWindow,
  WeatherSummary,
  HealthSnapshot,
} from "@pendi/types";
import { outcomeOffset } from "./activities.js";
import { localDateOf, localMinutesOf, sleepNeedMin } from "./health.js";
import {
  BLOCK_KERNEL_DECAY_MIN,
  CAFFEINE_TUNING,
  DIP_TUNING,
  ENTRAINMENT_TUNING,
  FOCUS_TUNING,
  NAP_TUNING,
  RAMP_TUNING,
  READINESS_TUNING,
  SLEEP_TUNING,
  WORKOUT_TUNING,
} from "./catalog.js";

export const SAMPLE_STEP = 30; // minutes between energy samples
export const SAMPLES = (24 * 60) / SAMPLE_STEP;
const OMEGA = (2 * Math.PI) / 1440; // angular frequency, per minute (24h)

// Two-process model constants (Daan, Beersma & Borbély 1984).
const TAU_R = 18.2; // homeostatic rise constant (h, awake)
const TAU_D = 4.2; // homeostatic decay constant (h, asleep)

// Circadian phases, clock minutes (docs/ENERGY_MODEL.md §1).
const PHI_C = 1020; // fundamental acrophase ~17:00
const PHI_H = 480; // 12h harmonic peak ~08:00 & 20:00, troughs ~14:00 & 02:00
const W_C = 0.5;
const W_H = 0.35;
const W_S = 1.0;
const REF_MIDSLEEP = 180; // 03:00 reference mid-sleep (neither lark nor owl)

const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));

/** Parse "HH:MM" → minutes since midnight. */
export function parseClock(hhmm: string): number {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

/**
 * The awake window [wake, sleep) in minutes; **`sleep` may exceed 1440** when it
 * crosses midnight. `unfold` lifts a raw minute-of-day into that frame (a time
 * before wake belongs to the tail of the cycle → +1440). The single home for the
 * "cycles, not days" frame; never re-derive it.
 */
export function awakeWindow(
  profile: Pick<OnboardingProfile, "wake" | "sleep">,
) {
  const wake = parseClock(profile.wake);
  let sleep = parseClock(profile.sleep);
  if (sleep <= wake) sleep += 1440;
  return { wake, sleep, unfold: (m: number) => (m < wake ? m + 1440 : m) };
}

/** Mid-sleep point (minutes, mod 1440) — the chronotype proxy. Computed in the
 *  unfolded cycle frame: a past-midnight onset (01:00→09:00) centers on 05:00,
 *  where the naive average lands on 17:00. */
function midSleep(profile: OnboardingProfile): number {
  const { wake, sleep } = awakeWindow(profile);
  const sleepDur = 1440 - (sleep - wake);
  return (((sleep + sleepDur / 2) % 1440) + 1440) % 1440;
}

/** Steady-state morning homeostatic pressure for a repeating wake/sleep schedule. */
function morningS(profile: OnboardingProfile): number {
  const { wake, sleep } = awakeWindow(profile);
  const hWake = (sleep - wake) / 60;
  const hSleep = 24 - hWake;
  const a = Math.exp(-hWake / TAU_R);
  const b = Math.exp(-hSleep / TAU_D);
  return (b * (1 - a)) / (1 - a * b);
}

/** Signed circular distance (minutes), ∈ [−720, 720). */
const circSigned = (m: number) => ((((m + 720) % 1440) + 1440) % 1440) - 720;

/** How much of a WORK-IMPOSED schedule shift the internal clock is assumed to
 *  follow, ∈ [0.15, 0.85] (docs/ENERGY_MODEL.md §2d). No data → the
 *  conservative `lambdaBase`. */
export function entrainmentLambda(
  pattern?: import("@pendi/types").SleepPattern,
): number {
  const E = ENTRAINMENT_TUNING;
  if (!pattern || pattern.nights < E.minNights) return E.lambdaBase;
  const spread = Math.min(pattern.spreadMin ?? 90, 90);
  const stability = (1 - spread / 90) * Math.min(pattern.nights / 14, 1);
  const lambda =
    E.lambdaBase +
    E.lambdaStability * stability -
    (pattern.flipping ? E.lambdaFlipPenalty : 0);
  return clamp(lambda, E.lambdaMin, E.lambdaMax);
}

/** Phase shift (minutes) from mid-sleep + age. Shifts inside the natural
 *  chronotype range pass through whole; only the λ fraction of the excess
 *  beyond it counts (docs/ENERGY_MODEL.md §2d). */
function phaseShiftFrom(
  midSleepMin: number,
  age: number,
  lambda: number,
): number {
  let chrono = circSigned(midSleepMin - REF_MIDSLEEP); // owl > 0
  const excess = Math.abs(chrono) - ENTRAINMENT_TUNING.chronoMaxMin;
  if (excess > 0) {
    chrono =
      Math.sign(chrono) * (ENTRAINMENT_TUNING.chronoMaxMin + lambda * excess);
  }
  const ageTerm = -(age - 30) * 0.5; // older ⇒ slight advance
  return chrono + ageTerm;
}

/** Phase shift from the profile alone (no device data → base λ). */
function phaseShift(profile: OnboardingProfile): number {
  return phaseShiftFrom(
    midSleep(profile),
    profile.age,
    ENTRAINMENT_TUNING.lambdaBase,
  );
}

/** Midpoint of the onset→wake arc, clock minutes (mod 1440). */
function circularMidpoint(onsetMin: number, wakeMin: number): number {
  const wakeU = wakeMin <= onsetMin ? wakeMin + 1440 : wakeMin;
  return (((onsetMin + (wakeU - onsetMin) / 2) % 1440) + 1440) % 1440;
}

function ageAmplitude(profile: OnboardingProfile): number {
  return clamp(1 - (profile.age - 30) * 0.002, 0.85, 1);
}

/** Menstrual-cycle load multiplier (opt-in; docs/ENERGY_MODEL.md §2). */
export function cycleMultiplier(
  profile: OnboardingProfile,
  date: string,
): number {
  const c = profile.cycle;
  if (!c?.enabled || !c.lastPeriodStart) return 1;
  const start = Date.parse(c.lastPeriodStart + "T00:00:00Z");
  const day = Date.parse(date + "T00:00:00Z");
  if (Number.isNaN(start) || Number.isNaN(day)) return 1;
  const len = c.avgCycleLength || 28;
  const dayOfCycle =
    (((Math.round((day - start) / 86400000) % len) + len) % len) + 1;
  const lateLutealStart = len - 4; // last ~5 days
  if (dayOfCycle <= 5) return 0.88; // menstrual
  if (dayOfCycle >= lateLutealStart) return 0.9; // late luteal / premenstrual
  return 1; // follicular / ovulation
}

/** Weather energy multiplier (small; docs/ENERGY_MODEL.md §2). */
export function weatherMultiplier(weather?: WeatherSummary): number {
  if (!weather) return 1;
  const t = weather.tempC;
  const comfort = clamp(1 - Math.abs(t - 21) / 30, 0, 1); // 1 at the 21°C peak
  let w = 0.96 + 0.08 * comfort;
  if (weather.isDaylight) w += 0.01;
  return clamp(w, 0.92, 1.06);
}

/**
 * Baseline circadian/homeostatic energy curve (no activity effects), 48 samples
 * normalized to [0,1] across the waking window; ~0.05 while asleep.
 *
 * `wakeOverrideMin` re-anchors the window to the ACTUAL wake — Process S and the
 * window gate start there, while chronotype and steady-state stay habitual.
 * `phaseShiftOverrideMin` takes {@link circadianPhaseShift}'s answer.
 */
export function baselineEnergy(
  profile: OnboardingProfile,
  date: string,
  wakeOverrideMin?: number,
  phaseShiftOverrideMin?: number,
): number[] {
  const { wake: habitualWake, sleep } = awakeWindow(profile);
  const wake = wakeOverrideMin ?? habitualWake;
  const sW = morningS(profile);
  const shift = phaseShiftOverrideMin ?? phaseShift(profile);
  const amp = ageAmplitude(profile);
  const mCycle = cycleMultiplier(profile, date);

  const raw: number[] = new Array(SAMPLES);
  for (let i = 0; i < SAMPLES; i++) {
    const t = i * SAMPLE_STEP;
    const tt = t < wake ? t + 1440 : t;
    const awake = tt >= wake && tt < sleep;
    if (!awake) {
      raw[i] = NaN; // sentinel; becomes the rest floor after normalization
      continue;
    }
    const hAwake = (tt - wake) / 60;
    const S = 1 - (1 - sW) * Math.exp(-hAwake / TAU_R);
    const C = Math.cos(OMEGA * (t - (PHI_C + shift)));
    const H = Math.cos(2 * OMEGA * (t - (PHI_H + shift)));
    raw[i] = amp * (W_C * C + W_H * H) - W_S * S;
  }

  const vals = raw.filter((v) => !Number.isNaN(v));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = hi - lo || 1;
  return raw.map((v) =>
    Number.isNaN(v) ? 0.05 : clamp(((v - lo) / span) * mCycle),
  );
}

const KERNEL_DECAY = BLOCK_KERNEL_DECAY_MIN;

/** A block's signed energy delta, ∈ [−1, 1] (expected + outcome offset). */
function blockDelta(block: PlanBlock): number {
  const delta =
    block.expectedEnergyDelta +
    outcomeOffset(block.energyRequirement, block.value, block.outcome);
  return clamp(delta, -1, 1);
}

/** Activity kernels over a baseline curve: delta · exp(−Δt/decay) from each
 *  block's start onward. */
export function applyActivityEffects(
  baseline: number[],
  blocks: PlanBlock[],
): number[] {
  const out = baseline.slice();
  for (const block of blocks) {
    const startMin = minutesOfDay(block.start);
    if (startMin == null) continue;
    const delta = blockDelta(block);
    if (delta === 0) continue;
    for (let i = 0; i < out.length; i++) {
      const t = i * SAMPLE_STEP;
      if (t < startMin) continue;
      out[i] = clamp(out[i] + delta * Math.exp(-(t - startMin) / KERNEL_DECAY));
    }
  }
  return out;
}

/**
 * Caffeine's lift at `minutesSince` after drinking (docs/ENERGY_MODEL.md §3b).
 * A Bateman curve, not the single exponential every other kernel uses: that one
 * would peak at the first sip and be gone before the coffee mattered.
 */
export function caffeineLift(mg: number, minutesSince: number): number {
  if (mg <= 0 || minutesSince < 0) return 0;
  const { riseTauMin, halfLifeMin, maxLift, halfSatMg } = CAFFEINE_TUNING;
  const ke = Math.LN2 / halfLifeMin;
  const ka = 1 / riseTauMin;
  // Normalized so the shape peaks at 1 whatever the two rate constants are.
  const tPeak = Math.log(ka / ke) / (ka - ke);
  const peak = Math.exp(-ke * tPeak) - Math.exp(-ka * tPeak);
  const shape =
    (Math.exp(-ke * minutesSince) - Math.exp(-ka * minutesSince)) / (peak || 1);
  const dose = maxLift * (1 - Math.exp(-mg / halfSatMg));
  return Math.max(0, shape) * dose;
}

/** Lay caffeine kernels over a curve, from each block that carries a dose. */
export function applyCaffeine(curve: number[], blocks: PlanBlock[]): number[] {
  const doses = blocks
    .map((b) => ({ mg: b.caffeineMg ?? 0, at: minutesOfDay(b.start) }))
    .filter((d): d is { mg: number; at: number } => d.mg > 0 && d.at != null);
  if (!doses.length) return curve;
  return curve.map((v, i) => {
    const t = i * SAMPLE_STEP;
    let lift = 0;
    for (const d of doses) if (t >= d.at) lift += caffeineLift(d.mg, t - d.at);
    return clamp(v + lift);
  });
}

/** Minutes-of-day for an ISO datetime (local components of the string). */
function minutesOfDay(iso: string): number | null {
  const m = /T(\d{2}):(\d{2})/.exec(iso);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

// Wake-dip depth/τ — sleep inertia (Tassi & Muzet 2000; Hilditch & McHill 2019).
const DIP_DEPTH = DIP_TUNING.depth;
const DIP_DEPTH_MAX = DIP_TUNING.depthMax;
const DIP_TAU = DIP_TUNING.tauMin;
const DIP_TAU_MAX = DIP_TUNING.tauMaxMin;
const SHORT_NIGHT_MIN = DIP_TUNING.shortNightMin;

// Wind-down ramp — melatonin onset ≈ 2 h before habitual sleep (Åkerstedt &
// Folkard 1997; Irish 2015).
const WINDDOWN_LEAD = RAMP_TUNING.leadMin;
const WINDDOWN_FLOOR = RAMP_TUNING.floor;

// Sleep multiplier — dose-response of restriction (Van Dongen 2003).
const M_SLEEP_MIN = SLEEP_TUNING.mMin;
const M_SLEEP_MAX = SLEEP_TUNING.mMax;

// Readiness vs the user's OWN baseline, and only within one device: HRV is
// SDNN on some platforms and RMSSD on others, so cross-device ratios are noise.
const RHR_STRAIN_BPM = READINESS_TUNING.rhrStrainBpm;
const HRV_STRAIN_RATIO = READINESS_TUNING.hrvStrainRatio;

const WORKOUT_DECAY = WORKOUT_TUNING.decayMin;
const LATE_WORKOUT_GUARD = WORKOUT_TUNING.lateGuardMin;

const NAP_DECAY = NAP_TUNING.boostDecayMin;
const LATE_NAP_GUARD = NAP_TUNING.lateGuardMin;

/** Whether a snapshot was captured on (and therefore applies to) `date`. */
export function healthAppliesOn(
  health: HealthSnapshot | undefined,
  date: string,
): health is HealthSnapshot {
  return (
    !!health && localDateOf(health.capturedAt, health.tzOffsetMin) === date
  );
}

/** Where the physiology anchors for a day. */
export interface SleepAnchors {
  /** Habitual wake clock (minutes mod 1440). */
  wakeMin: number;
  /** Habitual sleep-onset clock (minutes mod 1440). */
  sleepMin: number;
  source: "observed" | "profile";
}

/**
 * The single anchor-resolution policy: a STABLE observed pattern wins for the
 * physiology (grogginess, melatonin window, bedtime guidance, nap windows,
 * late-activity guards). The schedule skeleton — meals, blocks, curve
 * normalization — deliberately stays on the profile clock instead; a `rhythm`
 * insight asks the user to update the profile when the two diverge far.
 */
export function sleepAnchors(
  profile: OnboardingProfile,
  health: HealthSnapshot | undefined,
  date: string,
): SleepAnchors {
  if (healthAppliesOn(health, date) && health.pattern?.stable) {
    return {
      wakeMin: health.pattern.wakeMin,
      sleepMin: health.pattern.onsetMin,
      source: "observed",
    };
  }
  return {
    wakeMin: parseClock(profile.wake),
    sleepMin: parseClock(profile.sleep),
    source: "profile",
  };
}

/**
 * The actual wake (minutes of day) for `date` from last night's sleep data,
 * clamped to ±3 h of the ANCHOR wake so a nap mis-filed as the night is
 * rejected. Undefined when there is no applicable data.
 */
export function effectiveWakeMin(
  profile: OnboardingProfile,
  date: string,
  health?: HealthSnapshot,
): number | undefined {
  if (!healthAppliesOn(health, date)) return undefined;
  const wakeClock = health.lastNight?.wakeClock;
  if (!wakeClock) return undefined;
  const habitual = sleepAnchors(profile, health, date).wakeMin;
  const actual = parseClock(wakeClock);
  // Shortest signed distance on the 24 h circle.
  const d = ((((actual - habitual + 720) % 1440) + 1440) % 1440) - 720;
  if (Math.abs(d) > 180) return undefined;
  return (((habitual + d) % 1440) + 1440) % 1440;
}

/** Sleep-quality multiplier ∈ [0.80, 1.03] from last night + debt. A nap
 *  taken today pays half its minutes against the shortfall. */
export function sleepMultiplier(
  health: HealthSnapshot | undefined,
  profile: OnboardingProfile,
  date: string,
  needMinOverride?: number,
): number {
  if (!healthAppliesOn(health, date)) return 1;
  // Mirrors needMinFor() rather than importing pursuits, to stay cycle-free.
  const needMin =
    needMinOverride ?? profile.quotas?.sleepMin ?? sleepNeedMin(profile.age);
  const debt = health.sleepDebt;
  const napCredit =
    (health.naps ?? []).reduce((sum, n) => sum + n.asleepMin, 0) *
    SLEEP_TUNING.napCredit;
  const lastNightRaw = health.lastNight?.asleepMin ?? debt?.lastNightMin;
  const lastNight = lastNightRaw == null ? undefined : lastNightRaw + napCredit;
  const debtIndex = debt?.index ?? 0;
  const shortfall =
    lastNight == null ? 0 : Math.max(0, (needMin - lastNight) / needMin);
  let m =
    1 -
    SLEEP_TUNING.debtWeight * debtIndex -
    SLEEP_TUNING.shortfallWeight * shortfall;
  if (debt && debt.avgNightlyMin >= needMin && (lastNight ?? 0) >= needMin) {
    m += SLEEP_TUNING.wellRestedBonus;
  }
  return clamp(m, M_SLEEP_MIN, M_SLEEP_MAX);
}

/** Recovery-strain multiplier from resting HR / HRV vs own baseline. */
export function readinessMultiplier(
  health: HealthSnapshot | undefined,
  date: string,
): number {
  if (!healthAppliesOn(health, date)) return 1;
  const r = health.readiness;
  if (!r) return 1;
  const hrStrained =
    r.restingHr != null &&
    r.restingHrBaseline != null &&
    r.restingHr >= r.restingHrBaseline + RHR_STRAIN_BPM;
  const hrvStrained =
    r.hrvMs != null &&
    r.hrvBaselineMs != null &&
    r.hrvBaselineMs > 0 &&
    r.hrvMs <= HRV_STRAIN_RATIO * r.hrvBaselineMs;
  if (hrStrained && hrvStrained) return READINESS_TUNING.bothSignals;
  if (hrStrained || hrvStrained) return READINESS_TUNING.oneSignal;
  return 1;
}

/** The melatonin window `[onset − 2h, onset]`, clock minutes (mod 1440) — **may
 *  wrap midnight**, so `startMin > endMin` is normal. Onset from
 *  {@link sleepAnchors}. */
export function melatoninWindow(
  profile: OnboardingProfile,
  health?: HealthSnapshot,
  date?: string,
): { startMin: number; endMin: number } {
  const sleep =
    health && date
      ? sleepAnchors(profile, health, date).sleepMin
      : parseClock(profile.sleep);
  return {
    startMin: (((sleep - WINDDOWN_LEAD) % 1440) + 1440) % 1440,
    endMin: ((sleep % 1440) + 1440) % 1440,
  };
}

/** @deprecated Use {@link melatoninWindow} — kept as a compat alias. */
export function winddownWindow(profile: OnboardingProfile): {
  startMin: number;
  endMin: number;
} {
  return melatoninWindow(profile);
}

/** How much deeper/longer the wake dip runs, 0..1 (debt + short night). */
function dipSeverity(
  profile: OnboardingProfile,
  date: string,
  health?: HealthSnapshot,
): number {
  if (!healthAppliesOn(health, date)) return 0;
  const debtIndex = health.sleepDebt?.index ?? 0;
  const debtPart = Math.max(0, (debtIndex - 0.5) * 2);
  const asleep = health.lastNight?.asleepMin;
  const shortPart =
    asleep == null
      ? 0
      : Math.min(1, Math.max(0, (SHORT_NIGHT_MIN - asleep) / 120));
  return Math.max(debtPart, shortPart);
}

const smoothstep = (x: number) => {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
};

/**
 * Post-normalization shape pass: grogginess dip and melatonin wind-down ramp,
 * both multiplicative and over AWAKE samples only. When the anchor onset sits
 * outside the profile's waking window (a divergent night shift) the in-curve
 * ramp no-ops by design — the visible melatonin band and bedtime guidance carry
 * the truth there instead.
 */
export function shapeBaseline(
  curve: number[],
  profile: OnboardingProfile,
  date: string,
  health?: HealthSnapshot,
): number[] {
  const { wake: habitualWake, sleep } = awakeWindow(profile);
  const wake = effectiveWakeMin(profile, date, health) ?? habitualWake;
  const severity = dipSeverity(profile, date, health);
  const depth = DIP_DEPTH + (DIP_DEPTH_MAX - DIP_DEPTH) * severity;
  const tau = DIP_TAU + (DIP_TAU_MAX - DIP_TAU) * severity;
  // Unfolded into the same frame as the awake gate.
  const onsetClock = sleepAnchors(profile, health, date).sleepMin % 1440;
  const onsetU = onsetClock < wake ? onsetClock + 1440 : onsetClock;
  const rampStart = onsetU - WINDDOWN_LEAD;

  return curve.map((v, i) => {
    const t = i * SAMPLE_STEP;
    const tt = t < wake ? t + 1440 : t;
    if (tt < wake || tt >= sleep) return v; // asleep — leave the rest floor be
    let out = v * (1 - depth * Math.exp(-(tt - wake) / tau));
    if (tt >= rampStart) {
      const x = (tt - rampStart) / WINDDOWN_LEAD;
      out *= 1 - (1 - WINDDOWN_FLOOR) * smoothstep(x);
    }
    return clamp(out);
  });
}

/** A positive kernel from an observed event (anchored at its end). */
export interface WorkoutBoost {
  startMin: number;
  delta: number;
  /** Decay constant (min); defaults to the workout's 90. */
  decay?: number;
}

/** Observed-workout kernels for `date`, sized by `WORKOUT_TUNING`'s kcal/min
 *  bands (duration is the fallback when kcal is missing). */
export function workoutBoosts(
  health: HealthSnapshot | undefined,
  profile: OnboardingProfile,
  date: string,
): WorkoutBoost[] {
  if (!healthAppliesOn(health, date)) return [];
  const tz = health.tzOffsetMin;
  // The late guard is relative to the user's REAL rhythm: a night-shift
  // worker's "too close to bed" is ~04:00, not 22:00.
  const anchors = sleepAnchors(profile, health, date);
  const unfold = (m: number) => (m < anchors.wakeMin ? m + 1440 : m);
  const sleepU = unfold(anchors.sleepMin);
  const out: WorkoutBoost[] = [];
  for (const w of health.workouts ?? []) {
    if (localDateOf(w.end, tz) !== date) continue;
    const durMin = (w.durationSec || (w.end - w.start) / 1000) / 60;
    if (durMin < WORKOUT_TUNING.minSessionMin) continue; // noise
    const kcalPerMin = w.kcal != null && durMin > 0 ? w.kcal / durMin : null;
    const W = WORKOUT_TUNING;
    let delta =
      kcalPerMin == null
        ? durMin >= W.moderateFallbackMin
          ? W.deltaModerate
          : W.deltaLight
        : kcalPerMin < W.lightMaxKcalPerMin
          ? W.deltaLight
          : kcalPerMin < W.moderateMaxKcalPerMin
            ? W.deltaModerate
            : W.deltaVigorous;
    if (
      kcalPerMin != null &&
      kcalPerMin >= W.moderateMaxKcalPerMin &&
      durMin > W.longVigorousMin
    ) {
      delta /= 2;
    }
    const endMin = localMinutesOf(w.end, tz);
    if (unfold(endMin) >= sleepU - LATE_WORKOUT_GUARD) continue;
    out.push({ startMin: endMin, delta });
  }
  return out;
}

/** Apply observed-event kernels: delta · exp(−Δt/decay) from each end. */
export function applyWorkoutBoosts(
  curve: number[],
  boosts: WorkoutBoost[],
): number[] {
  if (!boosts.length) return curve;
  const out = curve.slice();
  for (const b of boosts) {
    const decay = b.decay ?? WORKOUT_DECAY;
    for (let i = 0; i < out.length; i++) {
      const t = i * SAMPLE_STEP;
      if (t < b.startMin) continue;
      out[i] = clamp(out[i] + b.delta * Math.exp(-(t - b.startMin) / decay));
    }
  }
  return out;
}

/** Observed-nap kernels, sized by `NAP_TUNING`. */
export function napBoosts(
  health: HealthSnapshot | undefined,
  profile: OnboardingProfile,
  date: string,
): WorkoutBoost[] {
  if (!healthAppliesOn(health, date)) return [];
  const tz = health.tzOffsetMin;
  const anchors = sleepAnchors(profile, health, date);
  const unfold = (m: number) => (m < anchors.wakeMin ? m + 1440 : m);
  const sleepU = unfold(anchors.sleepMin);
  const out: WorkoutBoost[] = [];
  for (const nap of health.naps ?? []) {
    if (localDateOf(nap.end, tz) !== date) continue;
    let delta = Math.min(
      NAP_TUNING.boostCap,
      NAP_TUNING.boostBase + nap.asleepMin * NAP_TUNING.boostPerMin,
    );
    if (nap.asleepMin > NAP_TUNING.longNapMin) delta /= 2; // inertia tax
    const endMin = localMinutesOf(nap.end, tz);
    if (unfold(endMin) >= sleepU - LATE_NAP_GUARD) continue;
    out.push({ startMin: endMin, delta, decay: NAP_DECAY });
  }
  return out;
}

// Post-nap sleep inertia (Brooks & Lack 2006: ≤20-min naps benefit without it;
// Hilditch 2016: 30-min naps impair for the first ~½ h).
const NAP_INERTIA_TAU = NAP_TUNING.inertiaDecayMin;
const NAP_INERTIA_THRESHOLD_MIN = NAP_TUNING.inertiaThresholdMin;

/** Negative kernels right after long naps. **They must initially OUTWEIGH
 *  {@link napBoosts}' slow-decaying lift** — the composed curve is meant to sag
 *  for ~20–30 min and only then rise. */
export function napInertiaDips(
  health: HealthSnapshot | undefined,
  profile: OnboardingProfile,
  date: string,
): WorkoutBoost[] {
  if (!healthAppliesOn(health, date)) return [];
  const tz = health.tzOffsetMin;
  const out: WorkoutBoost[] = [];
  for (const nap of health.naps ?? []) {
    if (localDateOf(nap.end, tz) !== date) continue;
    if (nap.asleepMin <= NAP_INERTIA_THRESHOLD_MIN) continue;
    const depth = Math.min(
      NAP_TUNING.inertiaCap,
      NAP_TUNING.inertiaBase +
        (nap.asleepMin - NAP_INERTIA_THRESHOLD_MIN) * NAP_TUNING.inertiaPerMin,
    );
    out.push({
      startMin: localMinutesOf(nap.end, tz),
      delta: -depth,
      decay: NAP_INERTIA_TAU,
    });
  }
  return out;
}

/**
 * The declared peak-focus window's additive deltas per 30-min sample — a
 * trapezoid-with-tail kernel (docs/ATTENTION_STYLE.md §6).
 *
 * **There is deliberately no post-window dip.** A "crash" is not a clean
 * phenomenon, so it is never assumed; the window is whatever the user says it
 * is ("my mornings", "after coffee"), and nothing here is a medical claim.
 */
export function focusWindowBoosts(fw: FocusWindow): number[] {
  const F = FOCUS_TUNING;
  const s = parseClock(fw.start);
  const d = fw.durationMin;
  let amp = F.fwAmp;
  if (d > F.fwGuardStartMin) {
    amp *= Math.max(F.fwGuardFloor, 1 - (d - F.fwGuardStartMin) / 600);
  }
  const ramp = Math.min(
    F.fwRampMaxMin,
    Math.max(F.fwRampMinMin, F.fwRampFrac * d),
  );
  const tau =
    Math.min(F.fwTaperMaxMin, Math.max(F.fwTaperMinMin, F.fwTaperFrac * d)) / 2;
  const out: number[] = new Array(SAMPLES).fill(0);
  for (let i = 0; i < SAMPLES; i++) {
    const t = i * SAMPLE_STEP;
    // Unfolded, so a window crossing midnight keeps its hold and tail.
    const tt = t < s ? t + 1440 : t;
    out[i] =
      tt <= s + ramp
        ? (amp * (tt - s)) / ramp
        : tt <= s + d
          ? amp
          : amp * Math.exp(-(tt - (s + d)) / tau);
  }
  return out;
}

/** Add the focus-window kernel to a 48-sample curve, clamped to [0,1]. No
 *  window → the same array back, untouched. */
export function applyFocusWindow(
  curve: number[],
  fw: FocusWindow | undefined,
): number[] {
  if (!fw) return curve;
  const boosts = focusWindowBoosts(fw);
  return curve.map((v, i) => clamp(v + boosts[i]));
}

/** Planned movement blocks an actual workout already covers (≥50% overlap):
 *  their EXPECTED kernel yields to the observed one so the boost never counts
 *  twice. Outcome offsets still apply. */
export function suppressedBlockIds(
  blocks: PlanBlock[],
  health: HealthSnapshot | undefined,
  date: string,
): Set<string> {
  const ids = new Set<string>();
  if (!healthAppliesOn(health, date)) return ids;
  const tz = health.tzOffsetMin;
  for (const block of blocks) {
    if (block.activityType !== "movement") continue;
    const bs = minutesOfDay(block.start);
    const be = minutesOfDay(block.end);
    if (bs == null || be == null || be <= bs) continue;
    for (const w of health.workouts ?? []) {
      if (localDateOf(w.end, tz) !== date) continue;
      const ws = localMinutesOf(w.start, tz);
      const we = localMinutesOf(w.end, tz);
      const overlap = Math.min(be, we) - Math.max(bs, ws);
      if (overlap >= (be - bs) * 0.5) {
        ids.add(block.id);
        break;
      }
    }
  }
  return ids;
}

/** The visible grogginess windows for a day — after the main sleep and after
 *  every long nap. Clock minutes; may wrap midnight. */
export function groggyWindows(
  profile: OnboardingProfile,
  health: HealthSnapshot | undefined,
  date: string,
): { startMin: number; endMin: number }[] {
  const out: { startMin: number; endMin: number }[] = [];
  const wake =
    effectiveWakeMin(profile, date, health) ??
    sleepAnchors(profile, health, date).wakeMin;
  const severity = dipSeverity(profile, date, health);
  out.push({
    startMin: wake % 1440,
    endMin:
      (wake +
        Math.round(
          DIP_TUNING.windowBaseMin + DIP_TUNING.windowStretchMin * severity,
        )) %
      1440,
  });
  if (healthAppliesOn(health, date)) {
    const tz = health.tzOffsetMin;
    for (const nap of health.naps ?? []) {
      if (localDateOf(nap.end, tz) !== date) continue;
      if (nap.asleepMin <= NAP_INERTIA_THRESHOLD_MIN) continue;
      const endMin = localMinutesOf(nap.end, tz);
      out.push({
        startMin: endMin % 1440,
        endMin: (endMin + NAP_TUNING.groggyWindowMin) % 1440,
      });
    }
  }
  return out;
}

/**
 * The circadian phase for a day (docs/ENERGY_MODEL.md §2d). A stable observed
 * pattern leads, attenuated by the entrainment λ beyond the chronotype range:
 * a night worker's clock has only PARTLY followed their schedule, so their real
 * trough still lands mid-shift. Otherwise the profile phase at base λ.
 */
export function circadianPhaseShift(
  profile: OnboardingProfile,
  health: HealthSnapshot | undefined,
  date: string,
): number {
  const pattern = healthAppliesOn(health, date) ? health.pattern : undefined;
  const lambda = entrainmentLambda(pattern);
  const mid =
    pattern?.stable && pattern.nights >= ENTRAINMENT_TUNING.minNights
      ? circularMidpoint(pattern.onsetMin, pattern.wakeMin)
      : midSleep(profile);
  return phaseShiftFrom(mid, profile.age, lambda);
}

/** Optional context for the curve pipeline. */
export interface EnergyOptions {
  weather?: WeatherSummary;
  health?: HealthSnapshot;
  /** Explicit one-off wake (clock min) the user set for this date — beats
   *  the device wake and the profile ("marathon at 5am tomorrow"). */
  wakeOverrideMin?: number;
}

/** A day's baseline, in the composition order of docs/ENERGY_MODEL.md §2b
 *  ("Full composition"). */
export function healthAdjustedBaseline(
  profile: OnboardingProfile,
  date: string,
  opts: EnergyOptions = {},
): number[] {
  const m =
    weatherMultiplier(opts.weather) *
    sleepMultiplier(opts.health, profile, date) *
    readinessMultiplier(opts.health, date);
  const wakeEff =
    opts.wakeOverrideMin ?? effectiveWakeMin(profile, date, opts.health);
  const phase = circadianPhaseShift(profile, opts.health, date);
  const raw = baselineEnergy(profile, date, wakeEff, phase).map((v) =>
    clamp(v * m),
  );
  // Composed last, so predict/expand pick the focus window up.
  return applyFocusWindow(
    shapeBaseline(raw, profile, date, opts.health),
    profile.focusStyle?.focusWindow,
  );
}

/** Predicted energy curve as EnergyPoint[] (shaped baseline + kernels). */
export function predictEnergy(
  profile: OnboardingProfile,
  date: string,
  blocks: PlanBlock[] = [],
  opts: EnergyOptions = {},
): EnergyPoint[] {
  const baseline = healthAdjustedBaseline(profile, date, opts);
  const suppressed = suppressedBlockIds(blocks, opts.health, date);
  const effective = suppressed.size
    ? blocks.map((b) =>
        suppressed.has(b.id) ? { ...b, expectedEnergyDelta: 0 } : b,
      )
    : blocks;
  const curve = applyWorkoutBoosts(applyActivityEffects(baseline, effective), [
    ...workoutBoosts(opts.health, profile, date),
    ...napBoosts(opts.health, profile, date),
    ...napInertiaDips(opts.health, profile, date),
  ]);
  return curve.map((value, i) => ({ minutes: i * SAMPLE_STEP, value }));
}

/** Sample a 48-point curve at an arbitrary minute (nearest sample). */
export function energyAt(curve: number[], minute: number): number {
  const i = clamp(Math.round(minute / SAMPLE_STEP), 0, curve.length - 1);
  return curve[i];
}
