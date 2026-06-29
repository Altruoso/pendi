/**
 * Task urgency — how soon a to-do or reminder should be done, fusing its PRIORITY
 * with how close its DEADLINE is. The model (Taskwarrior's urgency / WSJF "cost of
 * delay") is: urgency RISES as the deadline nears, scaled by a priority weight.
 *
 *   score = priorityMultiplier(priority) × deadlineUrgency(deadline, reference)
 *
 * Lower priority NUMBER = more important = higher multiplier (P0 ×4 … P3 ×1), so a
 * P0 always outranks the same-deadline P3. Deadline urgency is 1.0 when due/overdue
 * and decays hyperbolically with days remaining; an item with no deadline gets a
 * small floor so priority still orders it, below anything dated.
 *
 * Pure + deterministic: callers pass the reference instant (the viewed day), never
 * `Date.now()`, so the same inputs always score the same.
 */
import { DEFAULT_PRIORITY } from "@pendi/types";

const DAY_MS = 86_400_000;

/** Priority (P0–P3, 0 = most important) → urgency multiplier. */
export function priorityMultiplier(priority?: number): number {
  const p = Math.max(0, Math.min(3, priority ?? DEFAULT_PRIORITY));
  return 4 - p; // P0 → 4, P1 → 3, P2 → 2, P3 → 1
}

/**
 * Deadline proximity → urgency in (0, 1]. Due now / overdue ≈ 1.0; it decays
 * hyperbolically (half its value every `halfLifeDays`); no deadline → 0.15 floor.
 */
export function deadlineUrgency(
  deadlineMs: number | null | undefined,
  referenceMs: number,
  halfLifeDays = 3,
): number {
  if (deadlineMs == null || Number.isNaN(deadlineMs)) return 0.15;
  const daysLeft = (deadlineMs - referenceMs) / DAY_MS;
  if (daysLeft <= 0) return 1;
  return 1 / (1 + daysLeft / halfLifeDays);
}

/** Combined urgency score (≈ 0.15 … 4). Higher = do sooner. */
export function urgencyScore(opts: {
  priority?: number;
  deadlineMs?: number | null;
  referenceMs: number;
  halfLifeDays?: number;
}): number {
  return (
    priorityMultiplier(opts.priority) *
    deadlineUrgency(opts.deadlineMs, opts.referenceMs, opts.halfLifeDays)
  );
}

/** A to-do's deadline (a date) in ms, or null. Treated at the START of that day so
 *  "due today" reads as due now (urgency 1), not a day away. */
export function todoDeadlineMs(deadline?: string): number | null {
  if (!deadline) return null;
  const ms = Date.parse(`${deadline}T00:00:00`);
  return Number.isNaN(ms) ? null : ms;
}

/** The reference instant for scoring a viewed day: the start of that date. */
export function dayReferenceMs(date: string): number {
  const ms = Date.parse(`${date}T00:00:00`);
  return Number.isNaN(ms) ? 0 : ms;
}
