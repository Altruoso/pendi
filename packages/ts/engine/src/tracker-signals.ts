// Pure helpers for the ambient-tracker signal system, shared by the server
// derivation service AND the native on-device derivation so both bucket and fold
// IDENTICALLY. No DB access here — callers pass already-fetched rows/timestamps.
//
// Day keys are LOCAL `YYYY-MM-DD` (a user's activity belongs to their calendar
// day). Tables that store a precomputed `day` are already local; rows that carry
// only a UTC timestamp are converted with the caller's `tzOffsetMin` (the
// `Date.prototype.getTimezoneOffset()` convention: minutes UTC is ahead of local,
// e.g. -330 for UTC+5:30). Never slice a timestamp in SQL — bucket here.
import type { BalanceDay, TrackerAggregate } from "@pendi/types";

export type LocalDay = string; // 'YYYY-MM-DD'

/** The LOCAL calendar day of a UTC ISO timestamp, given the viewer's tz offset. */
export function localDayOf(isoTs: string, tzOffsetMin: number): LocalDay {
  const ms = Date.parse(isoTs);
  if (Number.isNaN(ms)) return isoTs.slice(0, 10);
  return new Date(ms - tzOffsetMin * 60_000).toISOString().slice(0, 10);
}

/** Sum entries into per-day buckets (value defaults to 1 = "one occurrence"). */
export function bucketByDay(
  entries: Array<{ at: string; value?: number }>,
  tzOffsetMin: number,
): Record<LocalDay, number> {
  const out: Record<LocalDay, number> = {};
  for (const e of entries) {
    const day = localDayOf(e.at, tzOffsetMin);
    out[day] = (out[day] ?? 0) + (e.value ?? 1);
  }
  return out;
}

/** Count DISTINCT keys per day (e.g. distinct conversations = "people talked to"). */
export function bucketDistinctByDay(
  entries: Array<{ at: string; key: string }>,
  tzOffsetMin: number,
): Record<LocalDay, number> {
  const sets = new Map<LocalDay, Set<string>>();
  for (const e of entries) {
    const day = localDayOf(e.at, tzOffsetMin);
    let s = sets.get(day);
    if (!s) sets.set(day, (s = new Set()));
    s.add(e.key);
  }
  const out: Record<LocalDay, number> = {};
  for (const [day, s] of sets) out[day] = s.size;
  return out;
}

/** Fold many source sub-series into one per-day series by the tracker's operator.
 *  Keeps the result sparse (drops 0s) — matches the deletion-safe blob convention.
 *  `distinct` needs the per-source split, so this must run on the raw sub-series
 *  (never pre-summed). */
export function foldSeries(
  series: Array<Record<LocalDay, number>>,
  aggregate: TrackerAggregate,
): Record<LocalDay, number> {
  if (series.length === 1 && aggregate === "sum") {
    // Fast path: a single source under `sum` is just itself (sans zeros).
    const out: Record<LocalDay, number> = {};
    for (const [d, v] of Object.entries(series[0])) if (v) out[d] = v;
    return out;
  }
  const days = new Set<LocalDay>();
  for (const s of series) for (const d of Object.keys(s)) days.add(d);
  const out: Record<LocalDay, number> = {};
  for (const day of days) {
    const vals = series.map((s) => s[day] ?? 0);
    let v: number;
    switch (aggregate) {
      case "any":
        v = vals.some((x) => x > 0) ? 1 : 0;
        break;
      case "distinct":
        v = vals.filter((x) => x > 0).length;
        break;
      case "max":
        v = Math.max(0, ...vals);
        break;
      default:
        v = vals.reduce((a, b) => a + b, 0);
    }
    if (v > 0) out[day] = v;
  }
  return out;
}

/** The per-day metrics a `plan`-system signal can mirror off the balance history. */
export interface PlanMetricDef {
  key: string;
  label: string;
  unit: string;
}
export const PLAN_METRICS: PlanMetricDef[] = [
  { key: "personalMin", label: "You-time", unit: "min" },
  { key: "movementMin", label: "Movement", unit: "min" },
  { key: "focusMin", label: "Focus", unit: "min" },
  { key: "projectMin", label: "Project time", unit: "min" },
  { key: "connectionMin", label: "Connection", unit: "min" },
  { key: "leisureMin", label: "Leisure", unit: "min" },
  { key: "adherence", label: "Plan adherence", unit: "pts" },
];

/** Map a day-plan balance window to a `{date: value}` series for a chosen metric.
 *  Minute buckets round; `adherence` counts quotas in an ok/high state. (Moved from
 *  the widget so the server + native derive it identically.) */
export function balanceToCounts(
  days: BalanceDay[],
  metric: string,
): Record<LocalDay, number> {
  const out: Record<LocalDay, number> = {};
  for (const d of days) {
    if (metric === "adherence") {
      const q = d.quota as Record<string, { state?: string }> | undefined;
      if (!q) continue;
      let score = 0;
      for (const k of ["sleep", "youTime", "social", "movement"] as const) {
        const s = q[k]?.state;
        if (s === "ok" || s === "high") score++;
      }
      if (score > 0) out[d.date] = score;
    } else {
      const bal = d.balance as unknown as Record<string, number | undefined>;
      const v = bal?.[metric];
      if (typeof v === "number" && v > 0) out[d.date] = Math.round(v);
    }
  }
  return out;
}
