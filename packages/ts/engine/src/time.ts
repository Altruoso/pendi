/**
 * Small time helpers shared by schedule building (schedule.ts) and per-day
 * conflict resolution (resolve-day.ts). Minutes-domain throughout; a day's
 * waking frame may extend past 1440 when sleep crosses midnight.
 */
import type { EnergyLevel } from "@pendi/types";

export type Interval = [number, number];

/** Is [s, e) free of every interval in `ivs`? */
export const isFree = (ivs: Interval[], s: number, e: number): boolean =>
  !ivs.some(([a, b]) => s < b && a < e);

/** Do [s1, e1) and [s2, e2) overlap? */
export const overlaps = (
  s1: number,
  e1: number,
  s2: number,
  e2: number,
): boolean => s1 < e2 && s2 < e1;

/** Minutes (possibly ≥ 1440) → "HH:MM" wall clock. */
export const clock = (min: number): string => {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

/** ISO datetime at `min` minutes (mod 1440) on `date`. */
export const isoAt = (date: string, min: number): string =>
  `${date}T${clock(min)}:00Z`;

/** Minutes-of-day for an ISO datetime string (local components). */
export const minutesOfISO = (iso: string): number => {
  const m = /T(\d{2}):(\d{2})/.exec(iso);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
};

/** Continuous energy value → display band. */
export const bandFor = (v: number): EnergyLevel =>
  v >= 0.66 ? "high" : v >= 0.4 ? "medium" : "low";

/** "HH:MM" of a minutes value for copy ("lights out ≈ 23:45"). */
export const clockLabel = (min: number): string => clock(min);
