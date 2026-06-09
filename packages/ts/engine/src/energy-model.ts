/**
 * Energy/alertness model — the deterministic chronobiology behind Pendi.
 * Implements docs/ENERGY_MODEL.md §1–§3. Pure functions; no I/O.
 */
import type {
  OnboardingProfile,
  PlanBlock,
  EnergyPoint,
  WeatherSummary,
} from "@pendi/types";
import { outcomeOffset } from "./activities.js";

export const SAMPLE_STEP = 30; // minutes between energy samples
export const SAMPLES = (24 * 60) / SAMPLE_STEP; // 48 points/day
const OMEGA = (2 * Math.PI) / 1440; // angular frequency, per minute (24h)

// Two-process model constants (Daan, Beersma & Borbély 1984), as tunables.
const TAU_R = 18.2; // homeostatic rise constant (h, awake)
const TAU_D = 4.2; // homeostatic decay constant (h, asleep)

// Circadian phases (minutes) — calibrated to the cognitive-performance literature
// (morning peak, post-lunch dip ~14:00, early-evening rebound). See ENERGY_MODEL §1.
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

/** The awake window [wake, sleep) in minutes; sleep may extend past 1440. */
function awakeWindow(profile: OnboardingProfile) {
  const wake = parseClock(profile.wake);
  let sleep = parseClock(profile.sleep);
  if (sleep <= wake) sleep += 1440; // sleep after midnight relative to wake
  return { wake, sleep };
}

/** Mid-sleep point (minutes, mod 1440) — the chronotype proxy. */
function midSleep(profile: OnboardingProfile): number {
  const { wake, sleep } = awakeWindow(profile);
  const sleepStart = sleep % 1440;
  const sleepEnd = wake + 1440; // wake is the next morning
  return ((((sleepStart + sleepEnd) / 2) % 1440) + 1440) % 1440;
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

/** Phase shift (minutes) from chronotype (later mid-sleep ⇒ delay) and age. */
function phaseShift(profile: OnboardingProfile): number {
  const chrono = midSleep(profile) - REF_MIDSLEEP; // owl > 0
  const age = -(profile.age - 30) * 0.5; // older ⇒ slight advance
  return chrono + age;
}

/** Amplitude scaling — circadian amplitude flattens modestly with age. */
function ageAmplitude(profile: OnboardingProfile): number {
  return clamp(1 - (profile.age - 30) * 0.002, 0.85, 1);
}

/** Menstrual-cycle load multiplier (opt-in). docs/ENERGY_MODEL §2. */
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

/** Weather energy multiplier (small). docs/ENERGY_MODEL §2. */
export function weatherMultiplier(weather?: WeatherSummary): number {
  if (!weather) return 1;
  const t = weather.tempC;
  // Comfort peak ~21°C; gentle penalty for heat/cold.
  const comfort = clamp(1 - Math.abs(t - 21) / 30, 0, 1); // 1 at 21°C, → ~0 far away
  let w = 0.96 + 0.08 * comfort; // 0.96–1.04
  if (weather.isDaylight) w += 0.01;
  return clamp(w, 0.92, 1.06);
}

/**
 * Baseline circadian/homeostatic energy curve (no activity effects), 48 samples
 * normalized to [0,1] across the waking window; ~0.05 while asleep.
 */
export function baselineEnergy(
  profile: OnboardingProfile,
  date: string,
): number[] {
  const { wake, sleep } = awakeWindow(profile);
  const sW = morningS(profile);
  const shift = phaseShift(profile);
  const amp = ageAmplitude(profile);
  const mCycle = cycleMultiplier(profile, date);

  const raw: number[] = new Array(SAMPLES);
  for (let i = 0; i < SAMPLES; i++) {
    const t = i * SAMPLE_STEP;
    // unfold time to the awake frame so the wrap is handled
    const tt = t < wake ? t + 1440 : t;
    const awake = tt >= wake && tt < sleep;
    if (!awake) {
      raw[i] = NaN; // mark; filled as rest after normalization
      continue;
    }
    const hAwake = (tt - wake) / 60;
    const S = 1 - (1 - sW) * Math.exp(-hAwake / TAU_R);
    const C = Math.cos(OMEGA * (t - (PHI_C + shift)));
    const H = Math.cos(2 * OMEGA * (t - (PHI_H + shift)));
    raw[i] = amp * (W_C * C + W_H * H) - W_S * S;
  }

  // Normalize the awake samples to [0,1].
  const vals = raw.filter((v) => !Number.isNaN(v));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = hi - lo || 1;
  return raw.map((v) =>
    Number.isNaN(v) ? 0.05 : clamp(((v - lo) / span) * mCycle),
  );
}

// ── Activity-effects layer (docs/ENERGY_MODEL §3) ────────────────────────────

const KERNEL_DECAY = 75; // minutes

/** A block perturbs energy from its start onward: delta · exp(−Δt/decay). */
function blockDelta(block: PlanBlock): number {
  const delta =
    block.expectedEnergyDelta +
    outcomeOffset(block.energyRequirement, block.value, block.outcome);
  return clamp(delta, -1, 1);
}

/** Apply planned/observed activity kernels on top of a baseline curve. */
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

/** Minutes-of-day for an ISO datetime (local components of the string). */
function minutesOfDay(iso: string): number | null {
  const m = /T(\d{2}):(\d{2})/.exec(iso);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** Predicted energy curve as EnergyPoint[] (baseline + activity effects). */
export function predictEnergy(
  profile: OnboardingProfile,
  date: string,
  blocks: PlanBlock[] = [],
): EnergyPoint[] {
  const curve = applyActivityEffects(baselineEnergy(profile, date), blocks);
  return curve.map((value, i) => ({ minutes: i * SAMPLE_STEP, value }));
}

/** Sample the curve (array of 48) at an arbitrary minute via nearest sample. */
export function energyAt(curve: number[], minute: number): number {
  const i = clamp(Math.round(minute / SAMPLE_STEP), 0, curve.length - 1);
  return curve[i];
}
