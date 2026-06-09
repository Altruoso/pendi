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
      return { interest, score: (effSince + 1) * interest.cadencePerWeek };
    })
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, count).map((s) => s.interest);
}
