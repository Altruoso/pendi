import {
  type BillingProviderKind,
  isSourceActive,
  type SubSource,
  type SubscriptionRecord,
  type SubStatus,
  type SubTier,
} from "@pendi/types";

/** A point-in-time, read-only summary of a subscription record — the roster
 *  and support views render THIS instead of re-deriving state ad hoc. Pure:
 *  the single source of truth for source precedence (comp > dodo > rc),
 *  shared with `EntitlementService`'s own derivations. */
export interface SubscriptionSummary {
  /** Which source currently grants access, or null when none is active. */
  activeSource: BillingProviderKind | null;
  /** The active source's status; when nothing is active, the most informative
   *  dead status (sticky refunded/disputed first), or null for a bare record. */
  displayStatus: SubStatus | null;
  /** What the stored `tier` SHOULD be right now (records go stale between
   *  reconcile crons — compare against `rec.tier` to surface drift). */
  effectiveTier: SubTier;
  /** What the stored `aiEntitled` should be right now. */
  aiEntitledNow: boolean;
}

/** Whether a PAYING (Dodo / RevenueCat) source currently GRANTS access: active
 *  AND its trial window hasn't lapsed. A `trialing` source flagged `noFreeTrial`
 *  grants nothing until the first real charge; `trialAccessUntil` — the end of
 *  the identity's ONE trial window — cuts the free window off once it lapses
 *  (a returning identity resumes the original window, never a fresh one). This
 *  is THE shared trial-aware gate — `EntitlementService` delegates to it, so
 *  the summary/tier and the real entitlement decision can never disagree (the
 *  `{tier:trial, aiEntitled:false}` contradiction the specs forbid). The gates
 *  apply to `trialing` AND `canceled`: cancelling auto-renew mid-trial rewrites
 *  the source to `canceled` with expiry = trial end, which would otherwise
 *  bypass the one-trial window entirely (repeatable free access). The flags are
 *  only ever stamped on trial-minted sources, so a paid-then-canceled source
 *  (flags absent) keeps its paid period untouched. */
export function paidSourceGrants(
  s: SubSource | undefined,
  nowMs: number,
): boolean {
  if (!s) return false;
  if (s.status === "trialing" || s.status === "canceled") {
    if ((s as { noFreeTrial?: boolean }).noFreeTrial) return false;
    const cut = (s as { trialAccessUntil?: string }).trialAccessUntil;
    if (cut && nowMs >= Date.parse(cut)) return false; // cumulative time spent
  }
  return isSourceActive(s, nowMs);
}

/** The one active source under the canonical precedence: comp (a deliberate
 *  grant) wins, then Dodo, then RevenueCat. A withheld repeat/abuse trial is
 *  skipped (it grants no access), so a user with only such a trial resolves to
 *  no active source — free, not an entitled "trial". */
export function activeSubSource(
  rec: SubscriptionRecord,
  nowMs: number,
): {
  key: BillingProviderKind;
  source: SubSource;
} | null {
  if (isSourceActive(rec.sources?.comp, nowMs) && rec.sources?.comp)
    return { key: "comp", source: rec.sources?.comp };
  if (paidSourceGrants(rec.sources?.dodo, nowMs) && rec.sources?.dodo)
    return { key: "dodo", source: rec.sources?.dodo };
  if (paidSourceGrants(rec.sources?.rc, nowMs) && rec.sources?.rc)
    return { key: "rc", source: rec.sources?.rc };
  return null;
}

export function summarizeSubscription(
  rec: SubscriptionRecord | null,
  nowMs: number,
): SubscriptionSummary {
  if (!rec) {
    return {
      activeSource: null,
      displayStatus: null,
      effectiveTier: "free",
      aiEntitledNow: false,
    };
  }
  const active = activeSubSource(rec, nowMs);
  if (active) {
    return {
      activeSource: active.key,
      displayStatus: active.source.status,
      effectiveTier:
        active.key === "comp"
          ? "comp"
          : active.source.status === "trialing"
            ? "trial"
            : "paid",
      aiEntitledNow: true,
    };
  }
  // Nothing active: prefer the sticky revocation states (they explain WHY),
  // then whatever status the record still carries.
  const statuses = [
    rec.sources?.dodo?.status,
    rec.sources?.rc?.status,
    rec.sources?.comp?.status,
  ].filter((s): s is SubStatus => !!s);
  const sticky = statuses.find((s) => s === "refunded" || s === "disputed");
  return {
    activeSource: null,
    displayStatus: sticky ?? statuses[0] ?? null,
    effectiveTier: "free",
    aiEntitledNow: false,
  };
}
