import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type {
  BillingTimelineType,
  NormalizedSubEvent,
  SubStatus,
} from "@pendi/types";
import type {
  BillingProvider,
  BillingRef,
  RefundOpts,
} from "../billing-provider";

/**
 * Canonicalize RC's `store` to the lowercase form the rest of the system keys
 * on (management routing, timeline store chips). RC reports it UPPERCASE in
 * webhooks (`APP_STORE` / `PLAY_STORE` / `MAC_APP_STORE`) but lowercase in the
 * REST subscriber API, so without this a source reads differently depending on
 * whether a webhook or a reconcile last wrote it — the bug where a store
 * subscriber was told to use the emailed link instead of their store's own
 * manage sheet. Normalize once, at this adapter edge (where the brand lives).
 */
const normalizeStore = (store: string | undefined): string | undefined =>
  store?.toLowerCase();

/**
 * The single RevenueCat adapter for BOTH stores (iOS + Android). Store
 * attribution comes from the RC event's own `store` field, so there is nothing
 * platform-specific here — the mobile issues (#99/#100) own only their client.
 *
 * Reconcile-via-GET hits `GET /v1/subscribers/{app_user_id}` (app_user_id ===
 * our userId). Webhooks are parsed by `parseWebhook`; the public webhook
 * controller verifies the shared secret and hands events to `applyEvent`.
 */
export class RevenueCatBillingProvider implements BillingProvider {
  readonly kind = "rc" as const;
  private readonly log = new Logger(RevenueCatBillingProvider.name);
  private readonly apiKey?: string;
  private readonly appstorePublicKey?: string;
  private readonly playstorePublicKey?: string;
  private readonly entitlementId: string;

  constructor(private readonly config: ConfigService) {
    this.apiKey = this.config.get<string>("REVENUECAT_API_KEY");
    // Per-platform PUBLIC (SDK) keys: RC's POST /v1/receipts identifies the
    // store app by the public key and REJECTS secret keys (403 code 7243,
    // "Secret API keys should not be used in your app"). The secret key stays
    // for the subscriber read/delete endpoints below.
    this.appstorePublicKey = this.config.get<string>(
      "REVENUECAT_APPSTORE_PUBLIC_KEY",
    );
    this.playstorePublicKey = this.config.get<string>(
      "REVENUECAT_PLAYSTORE_PUBLIC_KEY",
    );
    this.entitlementId =
      this.config.get<string>("REVENUECAT_ENTITLEMENT_ID") ?? "pendi_ai";
  }

  /** Configured once an RC API key is present (mobile store validation live). */
  get configured(): boolean {
    return !!this.apiKey;
  }

  /**
   * The platform PUBLIC (SDK) key env names required by `POST /v1/receipts`
   * that are NOT set (empty counts as unset). Empty list when RC is
   * unconfigured or both keys are present. A store purchase on a platform
   * whose key is missing can NEVER grant: {@link submitReceipt} throws, and
   * `validate` falls through to a reconcile RC cannot answer (it never learned
   * the token → user mapping), leaving the buyer Expired forever. Surfaced
   * loudly at boot so this ops gap screams instead of hiding in a per-request
   * warn.
   */
  get missingReceiptKeys(): string[] {
    if (!this.apiKey) return [];
    const missing: string[] = [];
    if (!this.appstorePublicKey) missing.push("REVENUECAT_APPSTORE_PUBLIC_KEY");
    if (!this.playstorePublicKey)
      missing.push("REVENUECAT_PLAYSTORE_PUBLIC_KEY");
    return missing;
  }

  /**
   * Register a store receipt with RevenueCat (`POST /v1/receipts`). There is no
   * client RC SDK — the Tauri plugin talks StoreKit/Play directly — so this is
   * the ONE place RC learns a purchase exists; after it, RC tracks the
   * subscription against the store itself (renewals/refunds arrive as webhooks).
   * `fetchToken` is the StoreKit 2 JWS on Apple, the purchase token on Play
   * (where `productId` is also required by RC).
   *
   * Throws `RcReceiptRejectedError` when RC deems the receipt itself invalid
   * (4xx — the caller should surface a 400, not retry) and a plain Error on
   * transient failures (5xx/network — safe to retry).
   */
  async submitReceipt(
    userId: string,
    opts: {
      fetchToken: string;
      platform: "ios" | "android" | "macos";
      productId?: string;
    },
  ): Promise<void> {
    if (!this.apiKey) return; // unconfigured → reconcile alone decides
    // The receipts endpoint requires the PLATFORM app's public SDK key — the
    // secret key is rejected. A missing platform key is an ops misconfig, not
    // a bad receipt: throw the transient (retryable) error shape so the
    // client's buffer/retry keeps the purchase alive until the env is fixed.
    const publicKey =
      opts.platform === "android"
        ? this.playstorePublicKey
        : this.appstorePublicKey;
    if (!publicKey) {
      this.log.error(
        `Cannot submit a ${opts.platform} receipt: ` +
          `${opts.platform === "android" ? "REVENUECAT_PLAYSTORE_PUBLIC_KEY" : "REVENUECAT_APPSTORE_PUBLIC_KEY"} ` +
          `is not set (RC rejects secret keys on POST /v1/receipts). ` +
          `Copy the app's public SDK key from the RC dashboard (API keys → SDK API keys).`,
      );
      throw new Error("RevenueCat receipts: platform public key missing");
    }
    const res = await fetch("https://api.revenuecat.com/v1/receipts", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${publicKey}`,
        "Content-Type": "application/json",
        // RC keys receipt parsing off this header; macOS receipts are App
        // Store receipts, so they validate through the ios pipeline.
        "X-Platform": opts.platform === "android" ? "android" : "ios",
      },
      body: JSON.stringify({
        app_user_id: userId,
        fetch_token: opts.fetchToken,
        ...(opts.productId ? { product_id: opts.productId } : {}),
      }),
    });
    if (res.ok) return;
    const detail = await res.text().catch(() => "");
    if (res.status >= 400 && res.status < 500) {
      this.log.warn(
        `RC rejected a ${opts.platform} receipt for ${userId}: ${res.status} ${detail}`,
      );
      throw new RcReceiptRejectedError(res.status);
    }
    throw new Error(`RevenueCat POST receipts ${res.status}`);
  }

  /** Authoritative remote state for a user. Null when RC is unconfigured or the
   *  subscriber has no relevant entitlement. Throws on a transient API failure
   *  so `applyEvent` releases its claim and RC retries. */
  async getRemoteState(userId: string): Promise<NormalizedSubEvent | null> {
    if (!this.apiKey) return null;
    const res = await fetch(
      `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(userId)}`,
      { headers: { Authorization: `Bearer ${this.apiKey}` } },
    );
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`RevenueCat GET subscriber ${res.status}`);
    }
    const body = (await res.json()) as RcSubscriberResponse;
    const now = Date.now();
    const subsMap = body.subscriber?.subscriptions ?? {};
    // Live subs on the WHOLE subscriber (any product): feeds the multiStore
    // duplicate-billing flag below, and — when the entitlement itself grants
    // nothing — detects the silent killer where a store keeps charging a user
    // whose product was never attached to the entitlement (unmappedLiveSub).
    const liveSubs = Object.values(subsMap).filter(
      (s) => !!s?.expires_date && Date.parse(s.expires_date) > now,
    ).length;
    const ent = body.subscriber?.entitlements?.[this.entitlementId];
    if (!ent) {
      // A live sub with NO entitlement at all is the same unmapped misconfig
      // (or a wrong REVENUECAT_ENTITLEMENT_ID) — never let it stay a silent
      // `expired`: the store is charging a user we grant nothing.
      if (liveSubs > 0) this.warnUnmapped(userId, "no entitlement", subsMap);
      return {
        provider: "rc",
        userId,
        status: "expired",
        eventId: `rc-reconcile-${userId}-none`,
        environment: "production",
        unmappedLiveSub: liveSubs > 0 || undefined,
      };
    }
    // Environment isolation: a sandbox / TestFlight receipt validated through
    // the IAP path must NOT grant production entitlement. RC reports sandbox-ness
    // on the SUBSCRIPTION (or the non-subscription transaction for a one-time
    // grant), not the entitlement, so resolve it via the entitlement's linked
    // product across both maps. Only genuinely-absent backing data falls back to
    // 'production' (so a real prod sub is never dropped). The webhook path
    // already reads the real environment from the event.
    // Resolve the entitlement's BACKING subscription. RC v1 reports the Play
    // base plan SEPARATELY (`product_identifier` = bare subscription id,
    // `product_plan_identifier` = base plan) while the `subscriptions` map keys
    // Play subs `subscriptionId:basePlanId` — and an iOS product often shares
    // the bare id, sitting at the UN-suffixed key. A bare-id lookup therefore
    // missed the Play sub entirely (losing trial/grace/sandbox signals) or —
    // worse — read the OTHER store's subscription (the cross-store chimera:
    // a Play entitlement stamped with the Apple sub's flags). Prefer the
    // suffixed key when a plan id is present; fall back to the bare id for
    // Apple and legacy (pre-base-plan) Play products.
    const productId = ent.product_identifier;
    const planKey =
      productId && ent.product_plan_identifier
        ? `${productId}:${ent.product_plan_identifier}`
        : undefined;
    const subKey =
      planKey && subsMap[planKey] !== undefined ? planKey : productId;
    const sub = subKey ? subsMap[subKey] : undefined;
    const nonSubs = productId
      ? body.subscriber?.non_subscriptions?.[productId]
      : undefined;
    const isSandbox =
      sub?.is_sandbox === true ||
      (Array.isArray(nonSubs) && nonSubs.some((t) => t?.is_sandbox === true));
    const env: NormalizedSubEvent["environment"] = isSandbox
      ? "sandbox"
      : "production";
    // Full subscriber-state fidelity: derive the SAME lifecycle statuses the
    // webhook path produces from the subscription object backing the
    // entitlement, so a reconcile can never flatten trialing/grace/canceled/
    // refunded down to a bare active/expired (which would erase graceUntil,
    // mislabel a trial as paid, or resurrect a store refund). Ladder (most
    // decisive first): refunded → grace (billing issue + a still-open grace
    // window) → lapsed → canceled (auto-renew off; access until expiry) →
    // trialing → active.
    const expiresAt = ent.expires_date ?? sub?.expires_date ?? undefined;
    const graceUntil = sub?.grace_period_expires_date ?? undefined;
    const inGrace =
      !!sub?.billing_issues_detected_at &&
      !!graceUntil &&
      Date.parse(graceUntil) > now;
    const lapsed = !!expiresAt && Date.parse(expiresAt) <= now;
    let status: SubStatus;
    if (sub?.refunded_at) status = "refunded";
    else if (inGrace) status = "grace";
    // A Play pause takes effect at period end, so DURING the pause the sub
    // reads lapsed + auto_resume_date. Detect it BEFORE the lapsed→expired
    // mapping, or the first reconcile during a pause flattens the stored
    // 'paused' to 'expired' and blinds every single-biller gate (the pause
    // later auto-RESUMES billing — exactly the double-billing hazard).
    else if (lapsed && sub?.auto_resume_date) status = "paused";
    else if (lapsed) status = "expired";
    else if (sub?.unsubscribe_detected_at) status = "canceled";
    else if (sub?.period_type === "trial") status = "trialing";
    else status = "active";
    // The entitlement resolved to NO ACCESS while a LIVE subscription exists
    // elsewhere on the subscriber: the store is charging the user for a
    // product that grants nothing — a product never attached to the
    // entitlement in the RC dashboard. Refreshed every reconcile (clears once
    // the dangling sub ends or the attachment is fixed).
    const unmapped = status === "expired" && liveSubs > 0;
    if (unmapped) this.warnUnmapped(userId, `entitlement expired`, subsMap);
    return {
      provider: "rc",
      userId,
      status,
      expiresAt,
      graceUntil: status === "grace" ? graceUntil : undefined,
      // Keyed on the PERIOD TYPE, not the derived status: an auto-renew-off
      // trial reconciles to `canceled`, and writeFromEvent needs the trial
      // signal on that event too or the one-trial-window verdict never runs
      // (cancel-during-trial would bypass noFreeTrial/trialAccessUntil).
      trialEndsAt: sub?.period_type === "trial" ? expiresAt : undefined,
      store: normalizeStore(ent.store ?? sub?.store),
      // The RESOLVED subscription key (`subscriptionId:basePlanId` for Play),
      // matching the `product_id` RC webhooks carry — a bare id here made
      // every Play webhook after a reconcile look like a DIFFERENT (new)
      // subscription to applyEvent's one-sub-per-user guard.
      subId: subKey ?? ent.product_identifier,
      eventId: `rc-reconcile-${userId}-${expiresAt ?? "na"}`,
      environment: env,
      // Duplicate-store detection: more than one LIVE subscription on the
      // subscriber (family sharing, cross-store races) means the user is being
      // billed twice for one entitlement. Surfaced as `multiStore` so persist()
      // can raise the duplicate-billing admin alert; refreshed every reconcile,
      // so it clears on its own once one sub ends.
      multiStore: liveSubs > 1 || undefined,
      unmappedLiveSub: unmapped || undefined,
    };
  }

  /** A live store sub the entitlement does not reflect — the buyer keeps being
   *  charged while reconcile writes `expired`. Ops misconfig (product not
   *  attached to the entitlement / wrong REVENUECAT_ENTITLEMENT_ID), so scream
   *  with the exact ids an operator needs to fix the RC dashboard. */
  private warnUnmapped(
    userId: string,
    why: string,
    subsMap: Record<string, RcSubscription | undefined>,
  ): void {
    const live = Object.entries(subsMap)
      .filter(
        ([, s]) => !!s?.expires_date && Date.parse(s.expires_date) > Date.now(),
      )
      .map(([k]) => k);
    this.log.error(
      `RevenueCat subscriber ${userId} has LIVE subscription(s) [${live.join(", ")}] ` +
        `but the '${this.entitlementId}' entitlement grants nothing (${why}): ` +
        `the store keeps charging while we grant no access. Attach the product(s) ` +
        `to the entitlement in the RC dashboard (Product catalog → Entitlements) ` +
        `or fix REVENUECAT_ENTITLEMENT_ID, then Resync.`,
    );
  }

  /**
   * Delete the RC subscriber (GDPR erase + stop any re-grant). Keyed by
   * app_user_id === our userId, so the deletion retry cron can still call this
   * with the tombstone's userId after the account row is gone. A store sub may
   * still bill until the user cancels in the store — we can only stop OUR
   * re-grant, hence the warning surfaced elsewhere.
   */
  async deleteCustomer(ref: BillingRef): Promise<void> {
    if (!this.apiKey) return;
    const res = await fetch(
      `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(ref.userId)}`,
      { method: "DELETE", headers: { Authorization: `Bearer ${this.apiKey}` } },
    );
    if (!res.ok && res.status !== 404) {
      throw new Error(`RevenueCat DELETE subscriber ${res.status}`);
    }
  }

  /** Store refunds happen ONLY in the App Store / Google Play — we cannot issue
   *  them server-side. Throw so the admin action surfaces a clear message rather
   *  than silently appearing to succeed. */
  async refund(_ref: BillingRef, _opts?: RefundOpts): Promise<void> {
    throw new Error(
      "Store refunds must be issued in the App Store or Google Play — Pendi cannot refund a store subscription.",
    );
  }

  /** Map an RC webhook body to normalized event(s). TRANSFER fans out to one
   *  event per affected user; everything else stays a single event. */
  parseWebhook(
    payload: unknown,
  ): NormalizedSubEvent | NormalizedSubEvent[] | null {
    const evt = (payload as { event?: RcWebhookEvent })?.event;
    if (!evt?.type) return null;
    // A TRANSFER moves a store subscription between app_user_ids (restore on a
    // device signed into another account). It carries user ARRAYS instead of an
    // app_user_id, so handle it BEFORE the single-user guard: every
    // transferred_from user loses the source, every transferred_to user gains
    // it. Deliberately date-/subId-free — applyEvent's reconcile-via-GET pulls
    // each user's enriched authoritative state, so the events only need to name
    // who moved. Anonymous RC ids are not Pendi users → filtered.
    if (evt.type === "TRANSFER") {
      const base = evt.id ?? `TRANSFER-${evt.event_timestamp_ms ?? ""}`;
      const environment: NormalizedSubEvent["environment"] =
        evt.environment === "SANDBOX" ? "sandbox" : "production";
      const real = (ids?: string[]): string[] =>
        (ids ?? []).filter((u) => !!u && !u.startsWith("$RCAnonymousID:"));
      const events: NormalizedSubEvent[] = [
        ...real(evt.transferred_from).map(
          (uid): NormalizedSubEvent => ({
            provider: "rc",
            userId: uid,
            status: "expired",
            store: normalizeStore(evt.store),
            eventId: `${base}:from:${uid}`,
            environment,
            timelineType: "transfer",
          }),
        ),
        ...real(evt.transferred_to).map(
          (uid): NormalizedSubEvent => ({
            provider: "rc",
            userId: uid,
            status: "active",
            store: normalizeStore(evt.store),
            eventId: `${base}:to:${uid}`,
            environment,
            timelineType: "transfer",
            // A TRANSFER-to moves a LIVE store sub onto this account — proof of
            // real store billing, so it may lift a sticky refunded/disputed
            // source (see NormalizedSubEvent.freshPurchase).
            freshPurchase: true,
          }),
        ),
      ];
      return events.length ? events : null;
    }
    if (!evt.app_user_id) return null;
    // A store refund surfaces as a CANCELLATION whose cancel_reason is
    // CUSTOMER_SUPPORT (Apple / Google / RevenueCat refunded the customer). Map
    // THAT to an immediate-revoke `refunded` (not the graceful cancel-at-period-end
    // a plain UNSUBSCRIBE gets) so access ends now and abuse is flagged. RC does
    // not send an `expiration_reason` of REFUND, but keep it as a defensive
    // fallback. Validate against live RC payloads when the mobile clients ship
    // (#99/#100).
    const refunded =
      (evt.type === "CANCELLATION" &&
        evt.cancel_reason === "CUSTOMER_SUPPORT") ||
      (evt.type === "EXPIRATION" && evt.expiration_reason === "REFUND");
    const status = refunded ? "refunded" : RC_STATUS[evt.type];
    if (!status) return null; // informational events (e.g. TEST) → ignore
    const expiresAt = evt.expiration_at_ms
      ? new Date(evt.expiration_at_ms).toISOString()
      : undefined;
    const graceUntil = evt.grace_period_expiration_at_ms
      ? new Date(evt.grace_period_expiration_at_ms).toISOString()
      : undefined;
    const trialing = evt.period_type === "TRIAL";
    // Amount/currency ride a CHARGE-bearing event only, so the timeline logs the
    // SAME normalized shape as Dodo (dodo.provider.ts normalizeEvent): a
    // cancel/expire/refund/grace row carries no amount, and a currency never
    // appears without a figure. RC reports price in MAJOR units (e.g. 9.99) ->
    // normalize to minor units (correct for 2-decimal currencies; a known limit
    // for zero-decimal ones like JPY). Observability only — never read for
    // entitlement.
    const chargeBearing = status === "active" || status === "trialing";
    const rawPrice = evt.price_in_purchased_currency ?? evt.price;
    const amount =
      chargeBearing && typeof rawPrice === "number"
        ? Math.round(rawPrice * 100)
        : undefined;
    return {
      provider: "rc",
      userId: evt.app_user_id,
      status: trialing && status === "active" ? "trialing" : status,
      expiresAt,
      graceUntil,
      // Keep the trial signal on NON-active statuses too: a CANCELLATION mid-
      // trial maps to `canceled`, and the one-trial-window verdict only runs
      // when the event still says "this is an uncharged trial period".
      trialEndsAt: trialing ? expiresAt : undefined,
      store: normalizeStore(evt.store),
      subId: evt.product_id,
      eventId:
        evt.id ??
        `${evt.type}-${evt.app_user_id}-${evt.event_timestamp_ms ?? ""}`,
      environment: evt.environment === "SANDBOX" ? "sandbox" : "production",
      amount,
      // Coupled to `amount` (like Dodo) — a currency describes a figure, so it
      // never rides a row that carries no amount.
      currency: amount != null ? evt.currency : undefined,
      // The adapter's faithful timeline class; a CUSTOMER_SUPPORT cancellation is
      // a refund, not a plain cancel. Absent types defer to the capture heuristic.
      timelineType: refunded ? "refund" : RC_TIMELINE[evt.type],
      // REFUND_REVERSED is the explicit reversal that may lift a sticky
      // refunded/disputed source + clear the abuse flag (a routine RENEWAL never
      // does, even though both map to `active`).
      reversal: evt.type === "REFUND_REVERSED" || undefined,
      // INITIAL_PURCHASE proves the store took a genuinely NEW charge. RC's
      // subId is the product id — the same string for every purchase this user
      // ever makes — so without this flag a support-refunded user who later
      // legitimately re-subscribes in the store would be stuck behind the
      // sticky-revocation guard: charged by Apple/Google with no access,
      // forever. Never set on RENEWAL/UNCANCELLATION (those continue the SAME
      // sub the refund revoked) and never clears the abuse flag.
      freshPurchase: evt.type === "INITIAL_PURCHASE" || undefined,
    };
  }
}

/** RC answered 4xx to a receipt: the receipt is bad (spoofed/garbled/expired),
 *  not a transient failure — the client gets a 400, the provider won't retry. */
export class RcReceiptRejectedError extends Error {
  constructor(readonly status: number) {
    super(`RevenueCat rejected the receipt (${status})`);
    this.name = "RcReceiptRejectedError";
  }
}

/** RC status mapping — event type → normalized status. */
const RC_STATUS: Record<string, SubStatus | undefined> = {
  INITIAL_PURCHASE: "active",
  RENEWAL: "active",
  UNCANCELLATION: "active",
  PRODUCT_CHANGE: "active",
  SUBSCRIPTION_EXTENDED: "active",
  NON_RENEWING_PURCHASE: "active",
  CANCELLATION: "canceled", // auto-renew off; access kept until expiration
  EXPIRATION: "expired",
  BILLING_ISSUE: "grace",
  SUBSCRIPTION_PAUSED: "paused",
  REFUND_REVERSED: "active",
  // RC grants these during store outages / support remediation; the event
  // carries expiration_at_ms, so the grant is TIME-BOUNDED via expiresAt —
  // never an unexpiring freebie. Dropping it (the old behavior) revoked users
  // RC had explicitly granted.
  TEMPORARY_ENTITLEMENT_GRANT: "active",
};

interface RcEntitlement {
  expires_date?: string | null;
  /** The BARE subscription id — for Play, WITHOUT the base plan suffix the
   *  `subscriptions` map keys carry (that lives in `product_plan_identifier`). */
  product_identifier?: string;
  /** Play only: the base plan id (`subscriptions` key = `product_identifier:this`). */
  product_plan_identifier?: string;
  store?: string;
}
/** The slice of RC's `GET /v1/subscribers` subscription object we read — the
 *  lifecycle signals that let reconcile mirror the webhook statuses. */
interface RcSubscription {
  is_sandbox?: boolean;
  expires_date?: string | null;
  /** `normal` | `trial` | `intro`. */
  period_type?: string;
  /** Set once the user turned auto-renew OFF (cancellation scheduled). */
  unsubscribe_detected_at?: string | null;
  /** Set while the store is retrying a failed renewal charge. */
  billing_issues_detected_at?: string | null;
  /** End of the store's billing-retry grace window, when one is granted. */
  grace_period_expires_date?: string | null;
  /** Play pause: when the store will auto-resume billing. Present (with a
   *  lapsed expiry) exactly while a pause is in effect. */
  auto_resume_date?: string | null;
  /** Set when the store refunded the purchase (immediate revoke). */
  refunded_at?: string | null;
  store?: string;
}
interface RcSubscriberResponse {
  subscriber?: {
    entitlements?: Record<string, RcEntitlement>;
    subscriptions?: Record<string, RcSubscription>;
    /** One-time / non-renewing purchases: product id → transactions. */
    non_subscriptions?: Record<string, RcSubscription[]>;
  };
}
interface RcWebhookEvent {
  id?: string;
  type: string;
  app_user_id?: string;
  /** TRANSFER only: every app_user_id that LOST / GAINED the subscription. */
  transferred_from?: string[];
  transferred_to?: string[];
  store?: string;
  product_id?: string;
  period_type?: string;
  environment?: string;
  expiration_reason?: string;
  /** On a CANCELLATION: UNSUBSCRIBE | BILLING_ERROR | DEVELOPER_INITIATED |
   *  PRICE_INCREASE | CUSTOMER_SUPPORT | SUBSCRIPTION_PAUSED | UNKNOWN. A
   *  CUSTOMER_SUPPORT cancellation is a refund (immediate revoke). RevenueCat
   *  sends this as `cancel_reason` (NOT `cancellation_reason`). */
  cancel_reason?: string;
  expiration_at_ms?: number;
  grace_period_expiration_at_ms?: number;
  event_timestamp_ms?: number;
  /** Charge amount in the store's purchased currency (MAJOR units, e.g. 9.99);
   *  RC also sends `price` in USD. Timeline/observability only. */
  price?: number;
  price_in_purchased_currency?: number;
  currency?: string;
}

/** RC event type -> timeline classification (money-agnostic concept). Absent
 *  types fall back to the capture hook's status-transition heuristic. */
const RC_TIMELINE: Record<string, BillingTimelineType | undefined> = {
  INITIAL_PURCHASE: "purchase",
  RENEWAL: "renewal",
  UNCANCELLATION: "uncancel",
  PRODUCT_CHANGE: "product_change",
  SUBSCRIPTION_EXTENDED: "renewal",
  NON_RENEWING_PURCHASE: "purchase",
  CANCELLATION: "cancel",
  EXPIRATION: "expire",
  BILLING_ISSUE: "grace",
  SUBSCRIPTION_PAUSED: "grace",
  REFUND_REVERSED: "uncancel",
};
