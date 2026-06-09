/**
 * Interest cadence — what to recommend *how often*. Recency-weighted selection
 * toward each interest's target weekly cadence, with variety/anti-adaptation so
 * the same thing isn't over-recommended (Sheldon & Lyubomirsky HAP model).
 * docs/ENERGY_MODEL.md §4. Pure: takes recent history as input.
 */
import type { Interest, PlanHistoryEntry } from "@pendi/types";

const DAY = 86400000;

function daysSinceLast(
  label: string,
  date: string,
  history: PlanHistoryEntry[],
): number {
  const day = Date.parse(date + "T00:00:00Z");
  let best = Infinity;
  for (const h of history) {
    if (h.interest !== label) continue;
    const d = Date.parse(h.date + "T00:00:00Z");
    if (Number.isNaN(d)) continue;
    const gap = Math.round((day - d) / DAY);
    if (gap >= 0 && gap < best) best = gap;
  }
  return best; // Infinity if never seen
}

function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++)
    h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return h;
}

/**
 * Deterministic per-day jitter for a label. Used only to break score ties, so
 * two equal-cadence interests take turns in the prominent slot across days
 * (rather than the same one always winning by list order). The label hash is
 * mixed with the day number through an integer avalanche, so a one-day change
 * fully reshuffles the order — giving each tied interest a roughly even share
 * of the prominent slot, while staying deterministic per (label, date).
 */
function tiebreak(label: string, date: string): number {
  const day = Math.floor(Date.parse(date + "T00:00:00Z") / DAY);
  let x = (hashStr(label) ^ Math.imul(day, 0x9e3779b1)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}

/**
 * Pick up to `count` interests to feature on `date`, most "due" first.
 *
 * Score = (days since last + 1) × cadencePerWeek. Weighting by cadence is what
 * makes a *daily* interest (7/wk) outrank a *weekly* one (1/wk): a daily
 * interest is due every day, so even shown yesterday its score (2 × 7 = 14)
 * still beats a weekly one neglected a full week (8 × 1 = 8). A lower-cadence
 * interest still surfaces eventually as its "since" climbs, which keeps variety.
 * A never-seen interest counts as a week overdue — due enough to appear soon,
 * but not so dominant that it bumps an established daily interest off the day.
 */
const NEVER_SEEN_DAYS = 7;

export function chooseInterests(
  interests: Interest[],
  date: string,
  history: PlanHistoryEntry[] = [],
  count = 2,
): Interest[] {
  const scored = interests
    .filter((i) => i.cadencePerWeek > 0)
    .map((interest) => {
      const since = daysSinceLast(interest.label, date, history);
      const effSince = since === Infinity ? NEVER_SEEN_DAYS : since;
      return {
        interest,
        score: (effSince + 1) * interest.cadencePerWeek,
        tb: tiebreak(interest.label, date),
      };
    })
    // Most due first; ties rotate by the per-day jitter so equal-cadence
    // interests trade off the prominent slot day to day.
    .sort((a, b) => b.score - a.score || b.tb - a.tb);

  return scored.slice(0, count).map((s) => s.interest);
}
