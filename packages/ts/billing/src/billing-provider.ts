import type { BillingProviderKind, NormalizedSubEvent } from "@pendi/types";

export type CancelMode = "immediate" | "period_end";

export interface RefundOpts {
  /** Partial-refund amount in the charge's MINOR units (e.g. cents). Omit for a
   *  full refund of the latest succeeded charge. */
  amount?: number;
  /** Free-text reason recorded with the refund (support/audit). */
  reason?: string;
}

export interface CheckoutOpts {
  /** Region code for regional pricing resolution (falls back to default). */
  region?: string;
  /** A `percent_off` access code to apply at checkout. */
  discountCode?: string;
  email?: string;
  successUrl?: string;
}

export interface CheckoutRef {
  /** Hosted checkout URL (web/desktop). */
  url?: string;
  sessionId?: string;
}

export interface PortalRef {
  url: string;
}

/**
 * A reference used to cancel / delete a customer. Carries the userId AND the
 * captured provider ids — the deletion RETRY cron runs AFTER the user row is
 * erased, so it can no longer resolve `customerId` from `userId`; it passes the
 * ids the tombstone captured before erasure.
 */
export interface BillingRef {
  userId: string;
  customerId?: string;
  subId?: string;
}

/**
 * The swappable seam. Dodo (web/desktop), RevenueCat (mobile store), the
 * comp-code provider, and a future Stripe all implement this and normalize
 * their events into a `NormalizedSubEvent` that `EntitlementService.applyEvent`
 * consumes. Only the reconcile (`getRemoteState`) is mandatory; checkout /
 * portal / cancel are web-only affordances and are absent on store/comp
 * providers.
 */
export interface BillingProvider {
  readonly kind: BillingProviderKind;

  /**
   * Whether this provider has real credentials wired up. Drives the self-hosted
   * "payments unconfigured" detection: when NO payment provider is configured,
   * the whole paywall goes inert (everyone entitled, no limits). Comp is not a
   * payment channel, so it reports `false` — a comp-only deploy is still
   * "payments unconfigured".
   */
  readonly configured?: boolean;

  /**
   * Reconcile the authoritative remote state for a user (reconcile-via-GET).
   * `null` when there is no remote subscription (comp has none → returns null).
   * MUST throw on a transient failure so `applyEvent` releases its idempotency
   * claim and the provider retries (never apply a possibly-stale event).
   */
  getRemoteState(userId: string): Promise<NormalizedSubEvent | null>;

  /** Web/desktop: create a hosted checkout with the 7-day trial. */
  startCheckout?(userId: string, opts: CheckoutOpts): Promise<CheckoutRef>;

  /** Web/desktop: open the self-serve management portal (card / cancel). */
  openPortal?(userId: string): Promise<PortalRef>;

  /** Cancel a subscription we control (Dodo). Store subs cancel only in-store. */
  cancel?(ref: BillingRef, mode: CancelMode): Promise<void>;

  /**
   * Refund the latest succeeded charge of a subscription we control (Dodo),
   * full or partial (`opts.amount`). Store providers (RevenueCat) MUST throw —
   * store refunds only happen in the App Store / Google Play. Tolerant of an
   * already-refunded charge (idempotent, like `cancel`).
   */
  refund?(ref: BillingRef, opts?: RefundOpts): Promise<void>;

  /** Delete/deactivate the customer during account deletion (GDPR + stop re-grant). */
  deleteCustomer?(ref: BillingRef): Promise<void>;

  /** Parse a raw provider webhook payload into normalized event(s). */
  parseWebhook?(
    payload: unknown,
  ): NormalizedSubEvent | NormalizedSubEvent[] | null;
}

/** The assembled registry: kind → provider (only configured ones present). */
export type BillingProviderMap = Partial<
  Record<BillingProviderKind, BillingProvider>
>;
