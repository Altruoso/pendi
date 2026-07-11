import type { TrialLedgerRow } from "@pendi/data";

/** An identity's ONE free-trial window: opened set-once at the first trial
 *  activation, valid until `startedAt + totalMs` regardless of deletes or
 *  tombstones (recoverable within it), and never reopened after. */
export interface TrialWindow {
  /** True when this identity has ANY trial history — a window stamp, a legacy
   *  incarnation, or a legacy boolean `consumedAt` row. */
  hasHistory: boolean;
  /** ISO start of the one window (absent when never trialed). */
  startedAt?: string;
  /** ISO end of the one window (`startedAt + totalMs`; absent when never trialed). */
  endsAt?: string;
  /** Milliseconds of the window still ahead of `nowMs` (the FULL `totalMs` for a
   *  first-ever identity; 0 once the window is spent). */
  remainingMs: number;
  /** A carried refund/dispute abuse flag on this identity. */
  abuseFlag: boolean;
}

/**
 * Pure: fold a trial-ledger row into the identity's one-window trial state.
 * `startedAt = row.trialStartedAt ?? row.consumedAt ?? earliest
 * incarnations[].trialStart` — legacy-safe with zero backfill: a pre-migration
 * boolean row (a bare `consumedAt`) or a cumulative-model row (incarnations)
 * anchors the window at its first recorded trial, which for any old row is
 * long past → spent. A row that EXISTS but carries only unparsable dates is
 * treated as history-with-nothing-left (fail closed — never re-mint a free
 * trial off garbage data; the user can still pay, and an admin can reset).
 */
export function trialWindow(
  row: TrialLedgerRow | null,
  opts: { totalMs: number; nowMs: number },
): TrialWindow {
  const { totalMs, nowMs } = opts;
  const abuseFlag = row?.abuseFlag === true;
  const raw =
    row &&
    (row.trialStartedAt ?? row.consumedAt ?? earliestIncarnationStart(row));
  if (!raw) return { hasHistory: false, remainingMs: totalMs, abuseFlag };
  const startMs = Date.parse(raw);
  if (!Number.isFinite(startMs)) {
    return { hasHistory: true, remainingMs: 0, abuseFlag };
  }
  const endMs = startMs + totalMs;
  return {
    hasHistory: true,
    startedAt: new Date(startMs).toISOString(),
    endsAt: new Date(endMs).toISOString(),
    remainingMs: Math.max(0, endMs - nowMs),
    abuseFlag,
  };
}

/** Earliest parsable `trialStart` across legacy incarnations, or undefined. */
function earliestIncarnationStart(row: TrialLedgerRow): string | undefined {
  let best: string | undefined;
  for (const inc of row.incarnations ?? []) {
    if (!inc?.trialStart || !Number.isFinite(Date.parse(inc.trialStart)))
      continue;
    if (!best || inc.trialStart < best) best = inc.trialStart;
  }
  return best;
}
