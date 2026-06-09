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
 * Score ≈ (days since last) / (target gap); recently-used interests are
 * down-weighted to keep variety.
 */
export function chooseInterests(
  interests: Interest[],
  date: string,
  history: PlanHistoryEntry[] = [],
  count = 2,
): Interest[] {
  const scored = interests
    .filter((i) => i.cadencePerWeek > 0)
    .map((interest) => {
      const targetGap = 7 / interest.cadencePerWeek; // days between occurrences
      const since = daysSinceLast(interest.label, date, history);
      // Never-seen ⇒ very due; otherwise ratio to target gap.
      let score = since === Infinity ? 99 : since / targetGap;
      // Anti-adaptation: strong penalty for same-day repeats unless ~daily.
      if (since === 0 && interest.cadencePerWeek < 7) score -= 5;
      return { interest, score };
    })
    .sort((a, b) => b.score - a.score);

  return scored
    .filter((s) => s.score > 0)
    .slice(0, count)
    .map((s) => s.interest);
}
