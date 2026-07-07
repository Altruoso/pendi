import type { TrialLedgerRow } from "@pendi/data";

/** What's left of an identity's cumulative FREE-trial budget (time + tokens),
 *  computed across every incarnation of the same canonical identity. */
export interface TrialBudget {
  /** True when this identity has any prior trial history (incarnations or a
   *  legacy consumed row) — i.e. a returning user, not a first-ever trial. */
  hasHistory: boolean;
  /** Milliseconds of free-trial time already spent across all incarnations. */
  usedMs: number;
  /** Milliseconds of free-trial time still available (0 once exhausted). */
  remainingMs: number;
  /** Trial tokens still available (0 once the cumulative cap is hit). */
  remainingTokens: number;
  /** A carried refund/dispute abuse flag on this identity. */
  abuseFlag: boolean;
}

/**
 * Pure: fold a trial-ledger row into the remaining cumulative budget. Time used
 * is the sum of each incarnation's real trialing window
 * (`min(trialEnd ?? now, now) - trialStart`, clamped ≥ 0), NOT account lifetime,
 * so Free-tier time never counts against the trial. A LEGACY boolean row (a
 * `consumedAt` with no `incarnations`, written before this model) counts as the
 * FULL window used, preserving the prior one-trial-per-identity guarantee with
 * zero backfill.
 */
export function computeTrialBudget(
  row: TrialLedgerRow | null,
  opts: { totalMs: number; tokenBudget: number; nowMs: number },
): TrialBudget {
  const { totalMs, tokenBudget, nowMs } = opts;
  if (!row) {
    return {
      hasHistory: false,
      usedMs: 0,
      remainingMs: totalMs,
      remainingTokens: tokenBudget,
      abuseFlag: false,
    };
  }
  const incs = row.incarnations ?? [];
  // Legacy = a consumed row from the boolean model: no incarnations but a
  // consumedAt stamp. (New writes always set consumedAt AND an incarnation, so a
  // genuine new row is never misread as legacy.)
  const legacyConsumed = incs.length === 0 && row.consumedAt != null;
  const usedMs = legacyConsumed
    ? totalMs
    : incs.reduce((sum, i) => {
        const start = Date.parse(i.trialStart);
        if (!Number.isFinite(start)) return sum;
        const end = i.trialEnd ? Date.parse(i.trialEnd) : nowMs;
        return sum + Math.max(0, Math.min(end, nowMs) - start);
      }, 0);
  const usedTokens = row.trialTokensUsed ?? 0;
  return {
    hasHistory: legacyConsumed || incs.length > 0,
    usedMs,
    remainingMs: Math.max(0, totalMs - usedMs),
    remainingTokens: Math.max(0, tokenBudget - usedTokens),
    abuseFlag: row.abuseFlag === true,
  };
}
