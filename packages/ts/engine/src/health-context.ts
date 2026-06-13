import type { HealthSnapshot } from '@pendi/types';

/**
 * The compact, prompt-ready view of a HealthSnapshot — what Claude (copy
 * refinement and chat) is allowed to see. Derived numbers only, device-local
 * clocks, no raw samples. Stable across same-day refreshes, so it doubles as
 * a cache-key ingredient.
 */
export interface HealthContext {
  sleepDebt?: { hours: number; trend: string };
  lastNight?: { sleptH: number; efficiency: number; wokeAt: string };
  naps: { min: number; endedAt: string }[];
  workouts: { type: string; min: number; endedAt: string; kcal?: number }[];
  readiness?: 'strained' | 'ok';
  /** Observed rhythm — when stable, "night" means THEIR night, not the
   *  wall clock's (shift workers). */
  pattern?: { sleepsAt: string; wakesAt: string; stable: boolean };
}

const clockOf = (epochMs: number, tzOffsetMin: number): string =>
  new Date(epochMs + tzOffsetMin * 60_000).toISOString().slice(11, 16);

/** "HH:MM" from clock minutes (mod 1440). */
export const hhmmOfMin = (m: number): string =>
  `${String(Math.floor((((m % 1440) + 1440) % 1440) / 60)).padStart(2, '0')}:${String((((m % 1440) + 1440) % 1440) % 60).padStart(2, '0')}`;

export function healthContextFor(
  health?: HealthSnapshot,
): HealthContext | null {
  if (!health) return null;
  const tz = health.tzOffsetMin;
  const r = health.readiness;
  const strained =
    (r?.restingHr != null &&
      r.restingHrBaseline != null &&
      r.restingHr >= r.restingHrBaseline + 4) ||
    (r?.hrvMs != null &&
      r.hrvBaselineMs != null &&
      r.hrvBaselineMs > 0 &&
      r.hrvMs <= 0.8 * r.hrvBaselineMs);
  return {
    sleepDebt: health.sleepDebt
      ? {
          hours: Math.round(health.sleepDebt.hours * 10) / 10,
          trend: health.sleepDebt.trend,
        }
      : undefined,
    lastNight: health.lastNight
      ? {
          sleptH: Math.round((health.lastNight.asleepMin / 60) * 10) / 10,
          efficiency: Math.round(health.lastNight.efficiency * 100) / 100,
          wokeAt: health.lastNight.wakeClock,
        }
      : undefined,
    naps: (health.naps ?? []).map((n) => ({
      min: n.asleepMin,
      endedAt: clockOf(n.end, tz),
    })),
    workouts: (health.workouts ?? []).map((w) => ({
      type: w.activityType,
      min: Math.round(w.durationSec / 60),
      endedAt: clockOf(w.end, tz),
      ...(w.kcal != null ? { kcal: Math.round(w.kcal) } : {}),
    })),
    readiness: r ? (strained ? 'strained' : 'ok') : undefined,
    pattern: health.pattern
      ? {
          sleepsAt: hhmmOfMin(health.pattern.onsetMin),
          wakesAt: hhmmOfMin(health.pattern.wakeMin),
          stable: health.pattern.stable,
        }
      : undefined,
  };
}
