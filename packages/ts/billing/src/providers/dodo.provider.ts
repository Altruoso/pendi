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

/** A structural subset across the payload families the handlers receive. Only a
 *  `"Subscription"` object is a full snapshot carrying the billing dates; every
 *  other family has a flat id, its own unrelated `status`, and no dates — hence
 *  the branch on `payload_type`. */
interface DodoSubscription {
  /** Present on every real webhook payload. ABSENT is treated as a subscription
   *  snapshot, which is what a reconcile-via-GET retrieves. */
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
  /** On a DunningAttempt the customer id arrives FLAT, not nested. */
  customer_id?: string;
  payment_id?: string | null;
  refund_id?: string | null;
  dispute_id?: string | null;
  metadata?: Record<string, string> | null;
  /** MINOR units. Timeline and observability only — NEVER read for entitlement. */
  total_amount?: number | null;
  recurring_pre_tax_amount?: number | null;
  currency?: string | null;
}

interface DodoWebhookPayload {
  type?: string;
  timestamp?: string;
  data?: DodoSubscription;
}

/** The provider exposes no explicit dunning deadline, so grace is bounded to a
 *  fixed window from each dunning webhook — without one, a `grace` source
 *  grants access forever. */
const DODO_GRACE_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * The web/desktop provider. No billing LOGIC lives outside an adapter, so a
 * second web provider is a drop-in. Checkout and the portal are served by the
 * vendor's own client-side plugin; this owns reconcile-via-GET, the webhook →
 * `NormalizedSubEvent` mapping, cancel, and the portal link.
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
          // A degraded provider must not stall a webhook handler past the
          // per-user apply lock's TTL, which would re-open the race it closes.
          timeout: 20_000,
        })
      : null;
  }

  /** Null when unconfigured. */
  get client(): DodoPayments | null {
    return this._client;
  }
  get configured(): boolean {
    return this._client !== null;
  }

  /** THROWS on a transient failure, so `applyEvent` releases its claim and the
   *  provider retries. */
  async getRemoteState(userId: string): Promise<NormalizedSubEvent | null> {
    if (!this._client) return null;
    const rec = await this.subs.get(userId);
    const subId = rec?.sources?.dodo?.subId;
    if (!subId) return null;
    const s = (await this._client.subscriptions.retrieve(
      subId,
    )) as DodoSubscription;
    // Full state, but no webhook type, so timeline classification defers to the
    // heuristic or to the class the original event carried. The eventId is
    // per-user and per-period, never a global constant, so it cannot collide
    // across users if a reconcile is ever routed through the event-claim gate.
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
   * **The webhook TYPE is the authoritative signal.** `DODO_EVENT[type]` gives
   * the timeline class, the sticky-reversal flag, and — for the NON-subscription
   * payloads, whose own `status` is unrelated to a subscription — the
   * entitlement status itself. A `"Subscription"` payload is a full snapshot and
   * rewrites the whole source; every other is a PARTIAL status assertion that
   * never fabricates dates it does not carry.
   */
  async buildEvent(
    payload: DodoWebhookPayload,
  ): Promise<NormalizedSubEvent | null> {
    const sub = payload.data;
    const type = payload.type;
    if (!sub || !type) return null;
    // Only mapped types carry an entitlement transition; everything else is
    // informational and ignored.
    const spec = DODO_EVENT[type];
    if (!spec) return null;
    // `timestamp` arrives as a Date from the plugin's transform; stringify it
    // consistently or one event mints two different eventIds. The id anchor
    // falls back across the payload families, so an event carrying no
    // subscription id still gets a stable, non-colliding one.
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
      // A REVOCATION nobody can attribute is money moving with no entitlement
      // change — the one failure that must NOT be quietly dropped. Throwing
      // returns non-2xx so the provider keeps retrying, and the caller persists
      // a `billing_alert` row for an admin to see meanwhile.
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
    // A failed FIRST charge is checkout noise — `subscription.failed` owns that
    // outcome — and applying it writes a phantom grace source for somebody who
    // never had a subscription. Once a source exists it maps to dunning.
    if (type === "payment.failed" && !(await this.hasStoredSource(userId))) {
      this.log.debug(
        `Dodo payment.failed for ${userId} with no stored source — first-charge decline, ignored.`,
      );
      return null;
    }
    return this.normalizeEvent(sub, userId, eventId, type, spec);
  }

  /** `payload_type` is authoritative. When it is absent, a subscription id plus
   *  a billing date counts as a snapshot. */
  private isSubscriptionSnapshot(s: DodoSubscription): boolean {
    if (s.payload_type) return s.payload_type === "Subscription";
    return !!s.subscription_id && s.next_billing_date != null;
  }

  /** Read from the authoritative Subscription object: trial-vs-paid and
   *  cancel-scheduled come from the PAYLOAD, never a per-handler guess. An
   *  unknown or terminal status fails safe to `expired`, never `active`. */
  private subscriptionStatus(s: DodoSubscription): SubStatus {
    const trialDays = s.trial_period_days ?? 0;
    // Trial = has trial days AND has never been charged. Honouring the payload
    // rather than a handler hint is what stops an immediate PAID activation
    // being mislabelled a trial, which burns the one free window.
    const trialActive = trialDays > 0 && !s.previous_billing_date;
    if (s.status === "active" || s.status === "pending") {
      return s.cancel_at_next_billing_date
        ? "canceled"
        : trialActive
          ? "trialing"
          : "active";
    }
    if (s.status === "on_hold") return "grace";
    return "expired";
  }

  /**
   * A snapshot writes the full source; a non-snapshot payload is a `partial`
   * status-only assertion, so the writer merges just the status and the bounded
   * grace window and never wipes dates the payload does not carry.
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

    // ONLY on a snapshot, and normalized to ISO because the plugin's transform
    // leaks a `Date` in. Partial payloads leave them undefined.
    const nextBilling =
      isSnapshot && s.next_billing_date
        ? new Date(s.next_billing_date).toISOString()
        : undefined;
    const trialDays = s.trial_period_days ?? 0;
    const trialActive = isSnapshot && trialDays > 0 && !s.previous_billing_date;

    // A bounded end, or `isSourceActive` reads a dunning source with no
    // period-end as active forever and `findExpiredGrace` can never close it.
    const graceUntil =
      status === "grace"
        ? new Date(Date.now() + DODO_GRACE_WINDOW_MS).toISOString()
        : undefined;

    // TYPE-driven. The re-affirmation deliveries riding along with one charge
    // assert no distinct transition, so their row is suppressed and a single
    // cycle cannot split into purchase + renewal.
    const chargeBearing = status === "active" || status === "trialing";
    const suppress =
      chargeBearing &&
      (type === "payment.succeeded" || type === "subscription.updated");

    // Only on a charge-bearing WEBHOOK, in MINOR units. A reconcile-via-GET is
    // a state sync rather than a charge — its `recurring_pre_tax_amount` is the
    // PLAN price, not a charge that posted — so it carries none, and the real
    // charge already rode the webhook.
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
      // `trialActive`, not the derived status: cancelling auto-renew mid-trial
      // yields `canceled`, and the one-window verdict must still see the
      // uncharged trial or a cancel-during-trial bypasses `noFreeTrial`.
      trialEndsAt: trialActive ? nextBilling : undefined,
      cancelAtPeriodEnd: isSnapshot
        ? !!s.cancel_at_next_billing_date
        : undefined,
      customerId: s.customer?.customer_id ?? s.customer_id,
      subId: s.subscription_id ?? undefined,
      eventId,
      // Test-vs-live is a server-config split here rather than a per-event
      // flag — the key is scoped to one mode — so every event is production.
      environment: "production",
      amount,
      currency: amount != null ? (s.currency ?? undefined) : undefined,
      timelineType: spec.timeline,
      timelineSuppress: suppress || undefined,
      // dispute won / dispute withdrawn are the ONLY signals that lift a sticky
      // disputed source and clear the abuse flag (a routine renewal never does).
      reversal: spec.reversal || undefined,
      // A status-only assertion: the writer must not rebuild, and so wipe, the
      // dates it does not carry.
      partial: isSnapshot ? undefined : true,
    };
  }

  async hasStoredSource(userId: string): Promise<boolean> {
    const rec = await this.subs.get(userId);
    return !!rec?.sources?.dodo;
  }

  /** Handlers that never build a normalized event still need the user. */
  async resolveWebhookUser(
    payload: DodoWebhookPayload,
  ): Promise<string | null> {
    return payload.data ? this.resolveUserId(payload.data) : null;
  }

  private async resolveUserId(sub: DodoSubscription): Promise<string | null> {
    const fromMeta = sub.metadata?.userId ?? sub.metadata?.referenceId;
    if (fromMeta) return fromMeta;
    // Most families nest the customer; DunningAttempt carries a flat id. Read
    // BOTH, or the dunning handlers can never resolve a user.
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
    // The plugin zod-transforms these into `Date`s before the handler runs, and
    // the stored source is ISO strings — normalize once, or a Date leaks into
    // persistence and into the eventId.
    const nextBilling = s.next_billing_date
      ? new Date(s.next_billing_date).toISOString()
      : undefined;
    const trialDays = s.trial_period_days ?? 0;
    // The PAYLOAD alone decides this: the active handler hardcodes a `trialing`
    // hint, so honouring it mislabels an immediate PAID activation as a trial.
    const trialActive = trialDays > 0 && !s.previous_billing_date;
    let status: SubStatus;
    if (statusHint && statusHint !== "active" && statusHint !== "trialing") {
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
    // Bounded, for the reason `normalizeEvent` gives.
    const graceUntil =
      status === "grace"
        ? new Date(Date.now() + DODO_GRACE_WINDOW_MS).toISOString()
        : undefined;
    // The non-active statuses read straight off `status`. For active/trialing,
    // purchase-vs-renewal keys off the WEBHOOK TYPE and **never**
    // `previous_billing_date`, which the provider populates even on a new
    // subscription's first charge — so that heuristic calls every activation, a
    // rebuy included, a renewal. Re-affirmation deliveries assert neither and
    // have their row suppressed, so one cycle cannot split in two.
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
      // Anything else — a reconcile — stays undefined, so the engine classifies
      // by prior state.
    }
    const rawAmount = s.total_amount ?? s.recurring_pre_tax_amount;
    // Keyed on charge-bearing, NOT on the derived `timelineType`, which is
    // deferred for a rebuy the engine will call a purchase.
    const amount =
      chargeBearing && typeof rawAmount === "number" ? rawAmount : undefined;
    return {
      provider: "dodo",
      userId,
      status,
      currentPeriodEnd: nextBilling,
      expiresAt: nextBilling,
      graceUntil,
      // `trialActive`, for the reason `normalizeEvent` gives.
      trialEndsAt: trialActive ? nextBilling : undefined,
      cancelAtPeriodEnd: !!s.cancel_at_next_billing_date,
      customerId: s.customer?.customer_id ?? s.customer_id,
      subId: s.subscription_id ?? undefined,
      eventId,
      // A server-config split, for the reason `normalizeEvent` gives.
      environment: "production",
      amount,
      currency: amount != null ? (s.currency ?? undefined) : undefined,
      timelineType,
      timelineSuppress: isRedundantActive || undefined,
      // Only the dispute-won handler passes this; a bare reconcile never does.
      reversal: reversal || undefined,
    };
  }

  /** Trial cancels immediately; paid cancels at period end. */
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
      // Idempotency WITHOUT guessing from the error string. A retry can re-issue
      // this after the sub is gone, so VERIFY the real state: a 422 on a
      // state-transition rejection, or a "cancel"-worded error body, must not be
      // read as success — that skips a needed cancel and double-bills. Swallow
      // only a genuinely absent or terminal sub; otherwise rethrow to retry.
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
        // Only a definitive 404 counts as already-cancelled; anything else is
        // inconclusive, so fall through and rethrow.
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
   * The latest SUCCEEDED charge, in full or by `opts.amount` in MINOR units.
   * `refunds.create` takes no top-level amount, so a partial refund resolves the
   * first refundable line item and caps to its `refundable_amount`.
   *
   * This only ISSUES the refund — the webhook does the authoritative revoke.
   * Idempotent: a fully-refunded charge is a no-op, and an already-refunded race
   * is verified and swallowed, so a retry never double-refunds.
   */
  async refund(ref: BillingRef, opts?: RefundOpts): Promise<void> {
    if (!this._client) throw new Error("Dodo is not configured.");
    if (!ref.subId) throw new Error("No Dodo subscription id to refund.");
    const client = this._client;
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
      // VERIFY, never guess from the error string: swallow ONLY if the charge is
      // now fully refunded, else rethrow to retry.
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

  /** The provider exposes no customer-delete, and an immediate cancel already
   *  stops billing — so this is a no-op kept for interface symmetry. */
  async deleteCustomer(_ref: BillingRef): Promise<void> {
    return;
  }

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

/** Money moved with NO entitlement revoked. Thrown so the webhook returns
 *  non-2xx and the provider retries; a `billing_alert` row is persisted too, so
 *  an admin sees it meanwhile. */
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

/** One webhook TYPE → its normalized meaning, and the single source of truth
 *  for this provider. `reversal` marks the explicit signals that lift a sticky
 *  refunded/disputed source. `status` is the entitlement status for the
 *  NON-subscription payloads only — a lifecycle event omits it, because the
 *  snapshot is authoritative. A type absent from this map is informational and
 *  ignored, so **adding a provider event is a new ROW here, never a new
 *  branch.** */
interface DodoEventSpec {
  status?: SubStatus;
  timeline?: BillingTimelineType;
  reversal?: boolean;
}
const DODO_EVENT: Record<string, DodoEventSpec> = {
  // Lifecycle: the data is a snapshot, so the TYPE only classifies the timeline.
  "subscription.active": { timeline: "purchase" },
  "subscription.renewed": { timeline: "renewal" },
  "subscription.plan_changed": { timeline: "product_change" },
  // A generic re-affirmation; its row is suppressed when it lands
  // active/trialing, because the lifecycle event owns it.
  "subscription.updated": {},
  "subscription.on_hold": { timeline: "grace" },
  "subscription.cancellation_scheduled": { timeline: "cancel" },
  "subscription.cancelled": { timeline: "expire" },
  "subscription.expired": { timeline: "expire" },
  "subscription.failed": { timeline: "expire" },
  // Charge and dunning: NOT a snapshot, so the status comes from the TYPE.
  "payment.succeeded": { status: "active" }, // redundant charge → row suppressed
  "payment.failed": { status: "grace", timeline: "grace" },
  "dunning.started": { status: "grace", timeline: "grace" },
  "dunning.recovered": { status: "active", timeline: "renewal" },
  // Payment-level revocations the subscription snapshot does not reflect.
  "refund.succeeded": { status: "refunded", timeline: "refund" },
  "dispute.opened": { status: "disputed", timeline: "dispute" },
  // The merchant WON, or the customer WITHDREW — the only two that lift a
  // sticky disputed source and clear the abuse flag.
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
