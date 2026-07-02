import type { Pursuit,
  TaskAppeal,
} from "@pendi/types";
import {
  goalDistanceOf,
  isComfortGame,
  paceNeededMinPerWeek,
  pursuitRemainingMin,
  recentPaceMinPerWeek,
} from "./pursuits.js";

/**
 * The compact, prompt-ready view of the user's pursuits — what Claude (copy
 * refinement and chat) sees. Mirrors `HealthContext`: derived numbers only,
 * stable for a given day, so it doubles as a cache-key ingredient. Pace lines
 * give the model Locke & Latham-style feedback material ("at ~2 h/week you'd
 * finish in 5 weeks; the target date wants ~3 h/week").
 */
export interface PursuitContextEntry {
  id: string;
  title: string;
  kind: Pursuit["kind"];
  /** personal | social | obligation — which time budget its sessions use. */
  nature: Pursuit["nature"];
  unit: Pursuit["progress"]["unit"];
  current: number;
  total?: number;
  /** Proportional distance to done, 2dp — finish-push eligibility ≤ ~0.25. */
  distance?: number;
  remainingMin?: number;
  targetDate?: string;
  /** Observed pace from the last 14 days of logs (min/week). */
  paceMinPerWeek: number;
  /** Pace the target date asks for (min/week), when one is set. */
  paceNeededMinPerWeek?: number;
  /** Played well past the estimate without finishing — likely a comfort
   *  game now; speak to it warmly, never push it. */
  comfort?: boolean;  /** How it sits with them, when they've said (docs/ATTENTION_STYLE.md). */
  appeal?: TaskAppeal;
}

export function pursuitContextFor(
  pursuits: Pursuit[],
  date: string,
): PursuitContextEntry[] | null {
  const active = pursuits.filter((p) => p.status === "active");
  if (active.length === 0) return null;
  const entries = active
    .map((p): PursuitContextEntry => {
      const d = goalDistanceOf(p);
      const remaining = pursuitRemainingMin(p);
      const needed = paceNeededMinPerWeek(p, date);
      return {
        id: p.id,
        title: p.title,
        ...(p.appeal ? { appeal: p.appeal } : {}),
        kind: p.kind,
        nature: p.nature,
        unit: p.progress.unit,
        current: p.progress.current,
        ...(p.progress.total != null ? { total: p.progress.total } : {}),
        ...(d != null ? { distance: Math.round(d * 100) / 100 } : {}),
        ...(remaining != null ? { remainingMin: remaining } : {}),
        ...(p.targetDate ? { targetDate: p.targetDate } : {}),
        paceMinPerWeek: recentPaceMinPerWeek(p, date),
        ...(needed != null ? { paceNeededMinPerWeek: needed } : {}),
        ...(isComfortGame(p) ? { comfort: true } : {}),
      };
    })
    // Closest to the finish line first; unmeasured pursuits sink.
    .sort((a, b) => (a.distance ?? 2) - (b.distance ?? 2))
    .slice(0, 8);
  return entries;
}
