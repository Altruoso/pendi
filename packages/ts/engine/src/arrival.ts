/**
 * Arrival check-ins: the deterministic matcher. A signal (a GPS fix, or a
 * Phase-3 Focus toggle) meets today's place-tagged blocks and answers "which
 * block did the user just show up for?" — pure, clock-injected, no I/O.
 * The stateful orchestration (throttling, prompts, dedup) lives in app-core's
 * arrival store; this module only decides.
 *
 * Time model: blocks carry wall-clock-on-the-day times serialized with a
 * decorative Z suffix — minutes are read by slicing the ISO string, never via
 * Date instants (see today.svelte's dayView). `ArrivalNow.ms` exists only to
 * age the GPS fix itself.
 */

import type { KnownPlace, PlanBlock } from "@pendi/types";

/** A detection signal. `at` is the epoch ms of the FIX (a cached position must
 *  age out), not of the check. */
export type ArrivalSignal =
  | {
      kind: "location";
      lat: number;
      lon: number;
      accuracyM?: number;
      at: number;
    }
  | { kind: "focus"; tag: string; at: number };

export interface ArrivalMatch {
  uid: string;
  placeId: string;
  /** Meters from the place; absent for focus signals. */
  distanceM?: number;
  /** Echoed from the place so callers need no re-lookup. */
  autoConfirm: boolean;
}

/** "Now" in the plan's wall-clock time model. */
export interface ArrivalNow {
  /** Local date `YYYY-MM-DD` the blocks belong to. */
  date: string;
  /** Minutes since local midnight. */
  minOfDay: number;
  /** Epoch ms — used ONLY to age the signal's fix. */
  ms: number;
}

export interface ArrivalOpts {
  /** The window opens this many minutes before a block starts. */
  leadMin?: number;
  /** Fixes older than this verify nothing. */
  staleFixMs?: number;
  /** Fixes coarser than this verify nothing (never a match, never an
   *  auto-confirm — the caller may fall back to an unverified prompt). */
  maxAccuracyM?: number;
  /** How much of the fix's accuracy may widen the ring, capped so a coarse
   *  fix can't turn every nearby place into a match. */
  accuracySlackM?: number;
}

const DEFAULTS: Required<ArrivalOpts> = {
  leadMin: 20,
  staleFixMs: 120_000,
  maxAccuracyM: 500,
  accuracySlackM: 100,
};

const EARTH_RADIUS_M = 6_371_000;

/** Great-circle distance in meters (haversine). */
export function haversineM(
  aLat: number,
  aLon: number,
  bLat: number,
  bLon: number,
): number {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLon = (bLon - aLon) * rad;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

const minutesOf = (iso: string) => {
  const h = Number(iso.slice(11, 13));
  const m = Number(iso.slice(14, 16));
  return h * 60 + m;
};

/**
 * Which un-acted place-tagged blocks does this signal arrive for?
 *
 * A block is a candidate when its `placeId` resolves, its `outcome` is unset
 * (`"fail"` also skips — a didn't-happen is never re-litigated), it belongs to
 * `now.date`, and `now.minOfDay` sits inside `[start − leadMin, end]`
 * (boundaries inclusive). A location signal must be fresh and no coarser than
 * `maxAccuracyM`; it matches a place when the distance is within
 * `radiusM + min(accuracyM, accuracySlackM)`. A focus signal matches on exact
 * `focusTag`. Results are ordered: nearest first, then in-window before
 * lead-only, then earlier start/end, then uid — a deterministic total order.
 * Prompt-once dedup is the caller's job.
 */
export function matchArrival(
  blocks: PlanBlock[],
  places: KnownPlace[],
  signal: ArrivalSignal,
  now: ArrivalNow,
  opts: ArrivalOpts = {},
): ArrivalMatch[] {
  const o = { ...DEFAULTS, ...opts };
  if (now.ms - signal.at > o.staleFixMs) return [];
  if (
    signal.kind === "location" &&
    signal.accuracyM != null &&
    signal.accuracyM > o.maxAccuracyM
  ) {
    return [];
  }
  const placeById = new Map(places.map((p) => [p.id, p]));

  const matches: (ArrivalMatch & { startMin: number; endMin: number })[] = [];
  for (const b of blocks) {
    if (!b.placeId || b.outcome !== undefined) continue;
    if (b.start.slice(0, 10) !== now.date) continue;
    const place = placeById.get(b.placeId);
    if (!place) continue; // deleted place → dangling ref, never matches
    const startMin = minutesOf(b.start);
    const endMin = minutesOf(b.end);
    if (now.minOfDay < startMin - o.leadMin || now.minOfDay > endMin) continue;

    if (signal.kind === "location") {
      const d = haversineM(signal.lat, signal.lon, place.lat, place.lon);
      const slack = Math.min(signal.accuracyM ?? 0, o.accuracySlackM);
      if (d > place.radiusM + slack) continue;
      matches.push({
        uid: b.uid,
        placeId: place.id,
        distanceM: Math.round(d),
        autoConfirm: place.autoConfirm,
        startMin,
        endMin,
      });
    } else if (place.focusTag && place.focusTag === signal.tag) {
      matches.push({
        uid: b.uid,
        placeId: place.id,
        autoConfirm: place.autoConfirm,
        startMin,
        endMin,
      });
    }
  }

  matches.sort((a, b) => {
    const dd = (a.distanceM ?? 0) - (b.distanceM ?? 0);
    if (dd !== 0) return dd;
    const aIn = a.startMin <= now.minOfDay ? 0 : 1;
    const bIn = b.startMin <= now.minOfDay ? 0 : 1;
    if (aIn !== bIn) return aIn - bIn;
    if (a.startMin !== b.startMin) return a.startMin - b.startMin;
    if (a.endMin !== b.endMin) return a.endMin - b.endMin;
    return a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0;
  });
  return matches.map(({ startMin: _s, endMin: _e, ...m }) => m);
}
