import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import DodoPayments from "dodopayments";
import { SubscriptionRepository, UserRepository } from "@pendi/data";
import type {
  BillingTimelineType,
  NormalizedSubEvent,
  SubStatus,
} from "@pendi/types";
import type {
  BillingProvider,
  BillingRef,
  CancelMode,
  PortalRef,
  RefundOpts,
} from "../billing-provider";

/** The Dodo webhook `data` fields we read — a structural subset across the
 *  payload families the handlers receive. `payload_type` is Dodo's own
 *  discriminant for WHICH object this is: only a `"Subscription"` object is a
 *  full subscription snapshot (carries the billing dates); a `"Payment"` /
 *  `"Refund"` / `"Dispute"` / `"DunningAttempt"` object is NOT (it has a flat
 *  `payment_id`/`refund_id`/`dispute_id`/`customer_id`, its own unrelated
 *  `status`, and no subscription dates). We branch on it so a non-subscription
 *  payload is never mistaken for a subscription snapshot. */
interface DodoSubscription {
  /** Dodo's object discriminant. Present on every real webhook payload; a
   *  reconcile-via-GET retrieves a Subscription, so its absence is treated as a
   *  subscription snapshot (back-compat with older payloads / test fixtures). */
  payload_type?:
    | "Subscription"
    | "Payment"
    | "Refund"
    | "Dispute"
    | "DunningAttempt"
    | string;
  subscription_id?: string | null;
  status?: string;
  cancel_at_next_billing_date?: boolean | null;
  next_billing_date?: string | null;
  previous_billing_date?: string | null;
  trial_period_days?: number | null;
  customer?: { customer_id?: string };
  /** DunningAttempt payloads: the customer id arrives FLAT, not nested. */
  customer_id?: string;
  payment_id?: string | null;
  refund_id?: string | null;
  dispute_id?: string | null;
  metadata?: Record<string, string> | null;
  /** Charge amount in MINOR units (Dodo already reports minor units, unlike RC).
   *  Timeline/observability only — never read for entitlement. */
  total_amount?: number | null;
  recurring_pre_tax_amount?: number | null;
  currency?: string | null;
}

/** A Dodo webhook envelope (Better Auth plugin hands the parsed payload to us). */
interface DodoWebhookPayload {
  type?: string;
  timestamp?: string;
  data?: DodoSubscription;
}

/** Grace/dunning window bound. Dodo exposes no explicit dunning deadline, so we
 *  bound grace to a fixed window from each dunning webhook; a definitive
 *  expired/failed webhook (or this window elapsing, via the expiry cron) closes
 *  it. Prevents an unbounded `grace` source that would grant access forever. */
const DODO_GRACE_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * The Dodo (web/desktop) provider — the first real `BillingProvider`. Structured
 * so a future `StripeBillingProvider` is a drop-in: no billing logic lives
 * outside this adapter. Checkout + portal are served by the `@dodopayments/
 * better-auth` plugin (client-side); this class owns reconcile-via-GET, the
 * webhook → `NormalizedSubEvent` mapping, cancel, and the portal link used by
 * `sendManagementLink`.
 */
export class DodoBillingProvider implements BillingProvider {
  readonly kind = "dodo" as const;
  private readonly log = new Logger(DodoBillingProvider.name);
  private readonly _client: DodoPayments | null;
  readonly productId?: string;
  readonly successUrl?: string;
  readonly webhookKey?: string;

  constructor(
    private readonly config: ConfigService,
    private readonly subs: SubscriptionRepository,
    private readonly users: UserRepository,
  ) {
    const apiKey = this.config.get<string>("DODO_PAYMENTS_API_KEY");
    this.productId = this.config.get<string>("DODO_PRODUCT_ID");
    this.webhookKey = this.config.get<string>("DODO_PAYMENTS_WEBHOOK_SECRET");
    const base =
      this.config.get<string>("PUBLIC_URL") ?? "http://localhost:5173";
    this.successUrl = `${base.replace(/\/$/, "")}/onboarding/return`;
    this._client = apiKey
      ? new DodoPayments({
          bearerToken: apiKey,
          environment:
            this.config.get<string>("DODO_ENV") === "live"
              ? "live_mode"
              : "test_mode",
          // Bound each request so a degraded Dodo can't stall a webhook handler
          // past the per-user apply lock's TTL (which would re-open the race the
          // lock closes). Calls normally return in well under a second.
          timeout: 20_000,
        })
      : null;
  }

  /** The SDK client (reused by the Better Auth plugin), or null when unconfigured. */
  get client(): DodoPayments | null {
    return this._client;
  }
  get configured(): boolean {
    return this._client !== null;
  }

  /** Reconcile-via-GET: retrieve the authoritative subscription. Throws on a
   *  transient API failure so `applyEvent` releases its claim and Dodo retries. */
  async getRemoteState(userId: string): Promise<NormalizedSubEvent | null> {
    if (!this._client) return null;
    const rec = await this.subs.get(userId);
    const subId = rec?.sources?.dodo?.subId;
    if (!subId) return null;
    const s = (await this._client.subscriptions.retrieve(
      subId,
    )) as DodoSubscription;
    // A reconcile pulls the authoritative Subscription snapshot (full state, no
    // webhook type). Timeline classification defers to the capture heuristic —
    // or, for a webhook that reconciled through here, to the class the original
    // event carried (applyEvent preserves it across the reconcile). The eventId
    // mirrors RC's per-user/per-period reconcile id (`rc-reconcile-<user>-<exp>`)
    // — never a global constant, so it can never collide across users if a
    // reconcile is ever routed through the (globally-keyed) event-claim gate.
    const period = s.next_billing_date
      ? new Date(s.next_billing_date).toISOString()
      : "na";
    return this.normalizeEvent(
      s,
      userId,
      `dodo-reconcile-${userId}-${period}`,
      "reconcile",
      {},
    );
  }

  /**
   * Map a Dodo webhook payload to a normalized event. The webhook TYPE is the
   * authoritative signal (mirroring RevenueCat's event-type-driven mapping):
   * `DODO_EVENT[type]` supplies the timeline class, the sticky-reversal flag,
   * and — for the NON-subscription payloads (`payment.*` / `refund.*` /
   * `dispute.*` / `dunning.*`), whose own `status` field is unrelated to a
   * subscription — the entitlement status itself. A `"Subscription"` payload is
   * a full snapshot: its status is read from the object and it rewrites the
   * whole source; every other payload is a PARTIAL status assertion that never
   * fabricates the subscription dates it doesn't carry. Resolves our userId from
   * the Dodo customer id (or metadata).
   */
  async buildEvent(
    payload: DodoWebhookPayload,
  ): Promise<NormalizedSubEvent | null> {
    const sub = payload.data;
    const type = payload.type;
    if (!sub || !type) return null;
    // Only mapped types carry an entitlement transition; everything else
    // (subscription.trial_ending / .upcoming_renewal, payment.processing,
    // license_key / credit / abandoned_checkout events) is informational —
    // ignore it, exactly as RC drops its unmapped types.
    const spec = DODO_EVENT[type];
    if (!spec) return null;
    // `timestamp` arrives as a Date from the better-auth transform; stringify it
    // consistently so the same event never mints two different eventIds. The id
    // anchor falls back across the payload families (subscription → payment →
    // refund → dispute), so a payment/refund/dispute event — which carries no
    // subscription_id — still gets a stable, non-colliding id.
    const ts = payload.timestamp
      ? new Date(payload.timestamp).toISOString()
      : "";
    const anchor =
      sub.subscription_id ??
      sub.payment_id ??
      sub.refund_id ??
      sub.dispute_id ??
      "na";
    const eventId = `dodo:${type}:${anchor}:${ts}`;
    const userId = await this.resolveUserId(sub);
    if (!userId) {
      // A REVOCATION we cannot attribute is money moving with no entitlement
      // change — the one failure that must NOT be quietly dropped. Throw so the
      // webhook returns non-2xx and Dodo keeps retrying (a later retry may
      // resolve once the customer mapping lands); the caller also persists a
      // billing_alert row so an admin sees it while the retries run.
      if (spec.status === "refunded" || spec.status === "disputed") {
        throw new DodoOrphanedRevocationError(
          type,
          eventId,
          `customer=${sub.customer?.customer_id ?? sub.customer_id ?? "unknown"}`,
        );
      }
      this.log.warn(`Dodo webhook ${type}: no user for customer.`);
      return null;
    }
    // First-charge decline guard: a payment.failed for a user with NO stored
    // Dodo source is checkout noise — `subscription.failed` owns that outcome.
    // Applying it would write a phantom grace source for a user who never had
    // a subscription. Once a source exists, payment.failed maps to dunning.
    if (type === "payment.failed" && !(await this.hasStoredSource(userId))) {
      this.log.debug(
        `Dodo payment.failed for ${userId} with no stored source — first-charge decline, ignored.`,
      );
      return null;
    }
    return this.normalizeEvent(sub, userId, eventId, type, spec);
  }

  /** Whether the payload is a full subscription snapshot (carries the billing
   *  dates) vs a Payment/Refund/Dispute/DunningAttempt object. `payload_type` is
   *  Dodo's own discriminant and authoritative; when it's absent (older payloads
   *  / a reconcile-retrieved subscription / a test fixture) we treat a
   *  subscription_id + a billing date as a snapshot. */
  private isSubscriptionSnapshot(s: DodoSubscription): boolean {
    if (s.payload_type) return s.payload_type === "Subscription";
    return !!s.subscription_id && s.next_billing_date != null;
  }

  /** The subscription's normalized STATUS, read from the authoritative
   *  Subscription object — trial-vs-paid and cancel-scheduled come from the
   *  payload, never a per-handler guess. Unknown/terminal statuses fail safe to
   *  `expired` (revoke), never `active`. */
  private subscriptionStatus(s: DodoSubscription): SubStatus {
    const trialDays = s.trial_period_days ?? 0;
    // Trial = has a trial period and hasn't been charged yet. Honoring the
    // payload (not a handler hint) keeps an immediate PAID activation from being
    // mislabeled a trial (which would burn the one free trial + deny a charged
    // user).
    const trialActive = trialDays > 0 && !s.previous_billing_date;
    if (s.status === "active" || s.status === "pending") {
      return s.cancel_at_next_billing_date
        ? "canceled"
        : trialActive
          ? "trialing"
          : "active";
    }
    if (s.status === "on_hold") return "grace";
    // cancelled / expired / failed (and any unknown) all end access.
    return "expired";
  }

  /**
   * Build the normalized event. A subscription snapshot writes the full source
   * (period-end, cancel, trial); a non-snapshot payload is a `partial`
   * status-only assertion — the writer merges just the status (+ the bounded
   * grace window) and never wipes the dates the payload doesn't carry, so an
   * incomplete `payment.succeeded`/`dunning.recovered` delivery can no longer
   * delete a known `expiresAt` or un-schedule a cancel.
   */
  private normalizeEvent(
    s: DodoSubscription,
    userId: string,
    eventId: string,
    type: string,
    spec: DodoEventSpec,
  ): NormalizedSubEvent {
    const isSnapshot = this.isSubscriptionSnapshot(s);
    const status: SubStatus = isSnapshot
      ? this.subscriptionStatus(s)
      : (spec.status ?? "active");

    // The billing dates live ONLY on a Subscription snapshot (a Date leaks in
    // from the better-auth transform → normalize to ISO). Partial payloads leave
    // them undefined and the writer never persists them.
    const nextBilling =
      isSnapshot && s.next_billing_date
        ? new Date(s.next_billing_date).toISOString()
        : undefined;
    const trialDays = s.trial_period_days ?? 0;
    const trialActive = isSnapshot && trialDays > 0 && !s.previous_billing_date;

    // Grace carries a bounded end so `isSourceActive` (graceUntil ?? expiresAt)
    // can't treat a dunning source with no period-end as active forever, and
    // `findExpiredGrace` (keyed on graceUntil) can close it.
    const graceUntil =
      status === "grace"
        ? new Date(Date.now() + DODO_GRACE_WINDOW_MS).toISOString()
        : undefined;

    // Timeline classification is TYPE-driven, like RC (subscription.active →
    // purchase, subscription.renewed → renewal, …). The re-affirmation
    // deliveries that ride along with one charge (`payment.succeeded`, generic
    // `subscription.updated`) assert no distinct transition — suppress their
    // timeline row so a single cycle can't split into purchase + renewal; the
    // lifecycle event owns the row.
    const chargeBearing = status === "active" || status === "trialing";
    const suppress =
      chargeBearing &&
      (type === "payment.succeeded" || type === "subscription.updated");

    // Amount rides a charge-bearing WEBHOOK event; Dodo already reports MINOR
    // units (unlike RC's major units). A reconcile-via-GET is a state sync, not a
    // charge — its snapshot's `recurring_pre_tax_amount` is the recurring PLAN
    // price, not a charge that just posted — so omit it there, matching RC's
    // getRemoteState (which carries no amount); the real charge already rode the
    // webhook, and applyEvent preserves it across the reconcile. Observability
    // only — never read for entitlement.
    const rawAmount = s.total_amount ?? s.recurring_pre_tax_amount;
    const amount =
      chargeBearing && type !== "reconcile" && typeof rawAmount === "number"
        ? rawAmount
        : undefined;

    return {
      provider: "dodo",
      userId,
      status,
      currentPeriodEnd: nextBilling,
      expiresAt: nextBilling,
      graceUntil,
      // `trialActive` (has trial days AND never charged), not the derived status:
      // cancelling auto-renew mid-trial yields `canceled`, and the
      // one-trial-window verdict in writeFromEvent must still see the uncharged
      // trial or a cancel-during-trial bypasses noFreeTrial.
      trialEndsAt: trialActive ? nextBilling : undefined,
      cancelAtPeriodEnd: isSnapshot
        ? !!s.cancel_at_next_billing_date
        : undefined,
      customerId: s.customer?.customer_id ?? s.customer_id,
      subId: s.subscription_id ?? undefined,
      eventId,
      // Dodo test/live is a server-config split, not a per-event flag; the key
      // itself is scoped to one mode, so treat every event as production.
      environment: "production",
      amount,
      currency: amount != null ? (s.currency ?? undefined) : undefined,
      timelineType: spec.timeline,
      timelineSuppress: suppress || undefined,
      // dispute won / dispute withdrawn are the ONLY signals that lift a sticky
      // disputed source and clear the abuse flag (a routine renewal never does).
      reversal: spec.reversal || undefined,
      // A non-snapshot payload is a status-only assertion — the writer must not
      // rebuild (and so wipe) the subscription dates it doesn't carry.
      partial: isSnapshot ? undefined : true,
    };
  }

  /** Whether this user already has a stored Dodo source (any status). */
  async hasStoredSource(userId: string): Promise<boolean> {
    const rec = await this.subs.get(userId);
    return !!rec?.sources?.dodo;
  }

  /** Resolve OUR userId from any webhook payload (dedicated handlers that never
   *  build a normalized event, e.g. refund.failed, still need the user). */
  async resolveWebhookUser(
    payload: DodoWebhookPayload,
  ): Promise<string | null> {
    return payload.data ? this.resolveUserId(payload.data) : null;
  }

  private async resolveUserId(sub: DodoSubscription): Promise<string | null> {
    const fromMeta = sub.metadata?.userId ?? sub.metadata?.referenceId;
    if (fromMeta) return fromMeta;
    // Subscription/Payment/Refund/Dispute payloads nest the customer;
    // DunningAttempt payloads carry a flat customer_id — read both, or the
    // dunning handlers can never resolve a user.
    const cid = sub.customer?.customer_id ?? sub.customer_id;
    return cid ? this.users.byDodoCustomerId(cid) : null;
  }

  private mapSubscription(
    s: DodoSubscription,
    userId: string,
    eventId: string,
    statusHint?: SubStatus,
    reversal = false,
    eventType?: string,
  ): NormalizedSubEvent {
    // `@dodopayments/better-auth` zod-transforms these into Date objects before
    // the handler runs, but our fields (and the stored source) are ISO strings —
    // normalize once so a Date can't leak into persistence or the eventId.
    const nextBilling = s.next_billing_date
      ? new Date(s.next_billing_date).toISOString()
      : undefined;
    const trialDays = s.trial_period_days ?? 0;
    // Trial = has a trial period and hasn't been charged yet. The payload alone
    // decides this — the onSubscriptionActive handler hardcodes a 'trialing' hint,
    // so honoring the hint here would mislabel an immediate PAID activation as a
    // trial (burning the customer's one free trial + denying a just-charged user).
    const trialActive = trialDays > 0 && !s.previous_billing_date;
    let status: SubStatus;
    if (statusHint && statusHint !== "active" && statusHint !== "trialing") {
      // Definitive hints (cancelled/expired/grace/refunded/disputed) win.
      status = statusHint;
    } else if (s.status === "active" || s.status === "pending") {
      status = s.cancel_at_next_billing_date
        ? "canceled"
        : trialActive
          ? "trialing"
          : "active";
    } else if (s.status === "on_hold") {
      status = "grace";
    } else if (s.status === "cancelled" || s.status === "expired") {
      status = "expired";
    } else if (s.status === "failed") {
      status = "expired";
    } else {
      status = statusHint ?? "active";
    }
    // Grace must carry a bounded end so `isSourceActive` (graceUntil ?? expiresAt)
    // can't treat a dunning source with no next_billing_date as active forever,
    // and so `findExpiredGrace` (keyed on graceUntil) can close it.
    const graceUntil =
      status === "grace"
        ? new Date(Date.now() + DODO_GRACE_WINDOW_MS).toISOString()
        : undefined;
    // Timeline classification (money-agnostic concept). The non-active statuses
    // read straight off `status`. For active/trialing, purchase-vs-renewal keys
    // off the WEBHOOK TYPE — like RC's INITIAL_PURCHASE vs RENEWAL — NOT
    // `previous_billing_date`: Dodo populates that even on a NEW subscription's
    // first charge, so the old heuristic mislabeled every activation (incl. a
    // rebuy after expiry) as a renewal. `subscription.active` = a subscription
    // becoming active (new sub / rebuy) = purchase; `subscription.renewed` = a
    // recurring renewal. The redundant re-affirmation deliveries that ride along
    // with one charge (`payment.succeeded`, generic `subscription.updated`) don't
    // assert either — suppress their timeline row so a single cycle can't split
    // into purchase + renewal; the lifecycle event owns the row. Reconcile-via-
    // GET (no webhook type) defers to the engine's prior-status classifier.
    const chargeBearing = status === "active" || status === "trialing";
    const isRedundantActive =
      chargeBearing &&
      (eventType === "payment.succeeded" ||
        eventType === "subscription.updated");
    let timelineType: BillingTimelineType | undefined;
    if (status === "refunded") timelineType = "refund";
    else if (status === "disputed") timelineType = "dispute";
    else if (status === "grace") timelineType = "grace";
    else if (status === "canceled") timelineType = "cancel";
    else if (status === "expired") timelineType = "expire";
    else if (chargeBearing) {
      if (reversal) timelineType = "uncancel";
      else if (eventType === "subscription.renewed") timelineType = "renewal";
      else if (eventType === "subscription.active") timelineType = "purchase";
      // payment.succeeded / subscription.updated → suppressed below; anything
      // else (reconcile) stays undefined so the engine classifies by prior state.
    }
    const rawAmount = s.total_amount ?? s.recurring_pre_tax_amount;
    // Amount rides any charge-bearing event, not the derived timelineType (which
    // may now be undefined/deferred for a rebuy the engine will call a purchase).
    const amount =
      chargeBearing && typeof rawAmount === "number" ? rawAmount : undefined;
    return {
      provider: "dodo",
      userId,
      status,
      currentPeriodEnd: nextBilling,
      expiresAt: nextBilling,
      graceUntil,
      // `trialActive` (has trial days AND never charged), not the derived
      // status: cancelling auto-renew mid-trial yields status `canceled`, and
      // the one-trial-window verdict in writeFromEvent must still see the
      // uncharged trial or a cancel-during-trial bypasses noFreeTrial.
      trialEndsAt: trialActive ? nextBilling : undefined,
      cancelAtPeriodEnd: !!s.cancel_at_next_billing_date,
      customerId: s.customer?.customer_id ?? s.customer_id,
      subId: s.subscription_id ?? undefined,
      eventId,
      // Dodo test/live is a server-config split, not a per-event flag; the key
      // itself is scoped to one mode, so treat every event as production.
      environment: "production",
      amount,
      currency: amount != null ? (s.currency ?? undefined) : undefined,
      timelineType,
      timelineSuppress: isRedundantActive || undefined,
      // Only the dispute-won handler passes reversal=true; it alone may lift a
      // sticky disputed source (a bare reconcile never sets this).
      reversal: reversal || undefined,
    };
  }

  /** Cancel a sub we control. Trial → immediate; Paid → at period end. */
  async cancel(ref: BillingRef, mode: CancelMode): Promise<void> {
    if (!this._client || !ref.subId) return;
    try {
      if (mode === "immediate") {
        await this._client.subscriptions.update(ref.subId, {
          status: "cancelled",
        });
      } else {
        await this._client.subscriptions.update(ref.subId, {
          cancel_at_next_billing_date: true,
        });
      }
    } catch (e) {
      // Idempotency WITHOUT guessing from the error string: a webhook retry (the
      // duplicate backstop re-runs applyEvent if a prior attempt cancelled but
      // failed to commit) can re-issue this cancel after the sub is already gone.
      // VERIFY the real state instead of pattern-matching the error (a 422 on a
      // state-transition rejection, or the cancel endpoint's own "cancel"-worded
      // error body, must NOT be mistaken for success — that would silently skip a
      // needed cancel and double-bill). Swallow ONLY if the sub is genuinely
      // absent or already terminal; otherwise rethrow so the provider retries.
      let alreadyDone = false;
      try {
        const s = (await this._client.subscriptions.retrieve(
          ref.subId,
        )) as DodoSubscription;
        alreadyDone =
          s.status === "cancelled" ||
          s.status === "expired" ||
          s.status === "failed";
      } catch (re) {
        // Only a definitive 404 (the sub is gone) counts as already-cancelled;
        // any other retrieve error is inconclusive → fall through to rethrow.
        if ((re as { status?: number })?.status === 404) alreadyDone = true;
      }
      if (alreadyDone) {
        this.log.warn(
          `cancel(${ref.subId}): already terminal, treating as done.`,
        );
        return;
      }
      throw e;
    }
  }

  /**
   * Refund the latest SUCCEEDED charge of this subscription — full, or partial
   * (`opts.amount`, in minor units, applied to the first refundable line item).
   * `refunds.create` has no top-level amount, so a partial refund resolves the
   * line item's `items_id` via `retrieveLineItems` and refunds against it,
   * capped to its `refundable_amount`. The `refund.succeeded` webhook does the
   * authoritative revoke + abuse flag; this only ISSUES the refund. Idempotent:
   * a fully-refunded latest charge is a no-op, and an already-refunded race is
   * verified-and-swallowed so a retry never double-refunds.
   */
  async refund(ref: BillingRef, opts?: RefundOpts): Promise<void> {
    if (!this._client) throw new Error("Dodo is not configured.");
    if (!ref.subId) throw new Error("No Dodo subscription id to refund.");
    const client = this._client;
    // Newest-first page of this subscription's charges; pick the latest succeeded.
    const page = await client.payments.list({ subscription_id: ref.subId });
    const target = (page.items ?? [])
      .filter((c) => c.status === "succeeded")
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
    if (!target) {
      throw new Error(
        `No succeeded charge to refund for subscription ${ref.subId}.`,
      );
    }
    if (target.refund_status === "full") {
      this.log.warn(
        `refund(${ref.subId}): latest charge already fully refunded — no-op.`,
      );
      return;
    }
    try {
      if (opts?.amount && opts.amount > 0) {
        const lines = await client.payments.retrieveLineItems(
          target.payment_id,
        );
        const item = (lines.items ?? []).find(
          (li) => (li.refundable_amount ?? 0) > 0,
        );
        if (!item) {
          throw new Error("No refundable line item for a partial refund.");
        }
        await client.refunds.create({
          payment_id: target.payment_id,
          reason: opts.reason ?? undefined,
          items: [
            {
              item_id: item.items_id,
              amount: Math.min(opts.amount, item.refundable_amount),
            },
          ],
        });
      } else {
        await client.refunds.create({
          payment_id: target.payment_id,
          reason: opts?.reason ?? undefined,
        });
      }
    } catch (e) {
      // A retry after a partially-committed refund could hit an already-refunded
      // charge. VERIFY the real state (never guess from the error string) and
      // swallow ONLY if the charge is now fully refunded; else rethrow to retry.
      try {
        const re = (await client.payments.retrieve(target.payment_id)) as {
          refund_status?: string | null;
        };
        if (re.refund_status === "full") {
          this.log.warn(
            `refund(${ref.subId}): charge became fully refunded concurrently — done.`,
          );
          return;
        }
      } catch {
        /* inconclusive → fall through to rethrow */
      }
      throw e;
    }
  }

  /** Dodo exposes no customer-delete; an immediate cancel already stops billing,
   *  so this is a no-op kept for interface symmetry (money-safety = the cancel). */
  async deleteCustomer(_ref: BillingRef): Promise<void> {
    return;
  }

  /** A customer-portal session URL — used by `sendManagementLink` (the iOS
   *  Dodo-sub escape hatch) and web card management. */
  async openPortal(userId: string): Promise<PortalRef> {
    if (!this._client) throw new Error("Dodo is not configured.");
    const rec = await this.subs.get(userId);
    const customerId = rec?.sources?.dodo?.customerId;
    if (!customerId) throw new Error("No Dodo customer for this user.");
    const session = (await this._client.customers.customerPortal.create(
      customerId,
    )) as { link?: string; url?: string };
    return { url: session.link ?? session.url ?? "" };
  }
}

/** A Dodo refund/dispute whose user could not be resolved: money moved with NO
 *  entitlement revoked. Thrown from `buildEvent` so the webhook returns non-2xx
 *  (Dodo retries; a later retry may resolve); the webhook plugin also persists
 *  a `billing_alert` row so an admin sees it while the retries run. */
export class DodoOrphanedRevocationError extends Error {
  constructor(
    readonly eventType: string,
    readonly eventId: string,
    readonly detail: string,
  ) {
    super(
      `Dodo ${eventType}: cannot resolve the refunded/disputed user (${detail}) — ` +
        `no entitlement was revoked. Failing non-2xx so Dodo retries; needs admin attention.`,
    );
    this.name = "DodoOrphanedRevocationError";
  }
}

/** One Dodo webhook TYPE → its normalized meaning — the single source of truth
 *  for Dodo, exactly as RC's event type drives `RC_STATUS`/`RC_TIMELINE`.
 *  `timeline` is the money-agnostic timeline class; `reversal` marks the
 *  explicit signals that lift a sticky refunded/disputed source; `status` is the
 *  entitlement status for the NON-subscription payloads (payment/refund/dispute/
 *  dunning), whose own `status` field is unrelated to a subscription.
 *  Subscription-lifecycle events omit `status` — it's read from the authoritative
 *  Subscription snapshot. A type absent from this map is informational and
 *  ignored. Adding a provider event is a new row here, not a new code branch. */
interface DodoEventSpec {
  status?: SubStatus;
  timeline?: BillingTimelineType;
  reversal?: boolean;
}
const DODO_EVENT: Record<string, DodoEventSpec> = {
  // ── Subscription lifecycle — data is a Subscription snapshot; status is read
  //    from the object, the TYPE only classifies the timeline. ──
  "subscription.active": { timeline: "purchase" },
  "subscription.renewed": { timeline: "renewal" },
  "subscription.plan_changed": { timeline: "product_change" },
  // A generic re-affirmation; status comes from the snapshot, and its row is
  // suppressed when it lands active/trialing (the lifecycle event owns it).
  "subscription.updated": {},
  "subscription.on_hold": { timeline: "grace" },
  "subscription.cancellation_scheduled": { timeline: "cancel" },
  "subscription.cancelled": { timeline: "expire" },
  "subscription.expired": { timeline: "expire" },
  "subscription.failed": { timeline: "expire" },
  // ── Charge / dunning — data is a Payment / DunningAttempt (NOT a subscription
  //    snapshot), so the entitlement status comes from the TYPE. ──
  "payment.succeeded": { status: "active" }, // redundant charge → row suppressed
  "payment.failed": { status: "grace", timeline: "grace" },
  "dunning.started": { status: "grace", timeline: "grace" },
  "dunning.recovered": { status: "active", timeline: "renewal" },
  // ── Refund / dispute — data is a Refund / Dispute: payment-level revocations
  //    the subscription snapshot does not reflect. ──
  "refund.succeeded": { status: "refunded", timeline: "refund" },
  "dispute.opened": { status: "disputed", timeline: "dispute" },
  // The only signals that lift a sticky disputed source + clear the abuse flag:
  // the merchant WON, or the customer WITHDREW the dispute.
  "dispute.won": { status: "active", timeline: "uncancel", reversal: true },
  "dispute.cancelled": {
    status: "active",
    timeline: "uncancel",
    reversal: true,
  },
  "dispute.lost": { status: "expired", timeline: "expire" },
  "dispute.accepted": { status: "expired", timeline: "expire" },
  "dispute.expired": { status: "expired", timeline: "expire" },
};
