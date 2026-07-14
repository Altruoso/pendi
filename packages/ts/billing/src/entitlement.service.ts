import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Logger,
  type OnApplicationBootstrap,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  AccessCodeRepository,
  AiUsageRepository,
  BillingConfigRepository,
  BillingEventRepository,
  BillingTimelineRepository,
  BillingTombstoneRepository,
  SubscriptionRepository,
  TrialLedgerRepository,
  UserRepository,
} from "@pendi/data";
import {
  type BillingProviderKind,
  BillingConfig,
  type BillingTimelineOrigin,
  type BillingTimelineType,
  type EntitlementDTO,
  isSourceActive,
  LimitsConfig,
  type ManagementPlatform,
  type NormalizedSubEvent,
  type PublicBillingConfig,
  type SubSource,
  type SubStatus,
  type SubTier,
  type SubscriptionRecord,
  type TierLimits,
  type UsageSummary,
} from "@pendi/types";
import {
  AI_QUOTA_EXCEEDED,
  ENTITLEMENT_EPOCH_TTL_SEC,
  ENTITLEMENT_TTL_SEC,
  entitlementCacheKey,
  entitlementEpochKey,
  utcDay,
} from "./billing.constants";
import type {
  BillingProviderMap,
  CancelMode,
  RefundOpts,
} from "./billing-provider";
import type { BillingCache, BillingRealtime } from "./ports";
import {
  activeSubSource,
  paidSourceGrants,
  summarizeSubscription,
} from "./subscription-summary";
import { trialWindow } from "./trial-budget";

type SourceKey = BillingProviderKind;

/**
 * The ENFORCEMENT defaults for token/burst limits, applied whenever
 * `config:limits` is unset or partial. Exported so the admin console's Limits
 * editor prefills from (and falls back to) the exact same numbers the product
 * API enforces — otherwise a fresh deploy's no-edit Save would persist permissive
 * nulls (unlimited) and silently disable the quota gate for everyone.
 */
export const DEFAULT_LIMITS: LimitsConfig = {
  free: { tokenBudget: 0, periodDays: 30, burstPerMinute: 0 },
  trial: { tokenBudget: 2_000_000, periodDays: 30, burstPerMinute: 30 },
  paid: { tokenBudget: 10_000_000, periodDays: 30, burstPerMinute: 60 },
  comp: { tokenBudget: null, periodDays: 30, burstPerMinute: 60 },
};

const DEFAULT_BILLING: BillingConfig = {
  plan: "personal",
  trialDays: 7,
  default: { amount: 1000, currency: "USD", interval: "month" },
  regions: {},
  providerRefs: {},
  storeRefs: {},
  enabled: true,
  sandboxUserIds: [],
};

/**
 * TTL for the per-user apply lock. Comfortably exceeds one event's in-lock work
 * (a couple of Dodo calls, each bounded to 20s by the client timeout, plus the
 * DB write) so a slow-but-alive handler can't have its lock expire mid-flight and
 * let a concurrent retry re-open the race — yet short enough that a CRASHED
 * handler frees the user quickly. The eventId claim is the per-event dedupe; this
 * lock is the per-USER critical section on top of it.
 */
const APPLY_LOCK_TTL_SEC = 90;

/** Short TTL for the global `config:limits` cache. The limits are one shared
 *  singleton read on every gated request, so caching them briefly removes a DB
 *  round trip per request; a short window bounds how long an admin edit takes to
 *  take effect. */
const LIMITS_CACHE_TTL_SEC = 30;
const LIMITS_CACHE_KEY = "billing:limits";

/**
 * The SINGLE source of truth for entitlement. Owns the `subscription:<userId>`
 * record, the canonical entitlement-update path, and the fail-closed read every
 * AI gate uses. Providers only feed it `NormalizedSubEvent`s; it is the only
 * writer.
 */
export class EntitlementService implements OnApplicationBootstrap {
  private readonly log = new Logger(EntitlementService.name);
  private readonly isProd: boolean;
  private readonly sandboxUserIds: Set<string>;
  /**
   * Self-hosted "payments unconfigured" flag: true once ANY payment provider
   * (Dodo / RevenueCat, never comp) has credentials. When FALSE the whole paywall
   * goes inert — every user is entitled, no token/burst limits are enforced, and
   * the checkout UI is hidden — so a self-hoster (or anyone verifying the app)
   * runs the full product with the billing layer switched off.
   */
  private readonly paymentsConfigured: boolean;
  /**
   * Dev-only escape hatch: when true, a repeat/exhausted trial is granted the
   * FULL window again and NOT recorded in the ledger, so local delete→re-signup
   * testing of onboarding/checkout keeps working. HARD-guarded to non-prod — a
   * prod env typo must never disable the trial-abuse gate for real users.
   */
  private readonly trialReuseAllowed: boolean;
  /**
   * Env-seeded product-id defaults, keyed by the axis each consumer queries:
   * `dodo` for the web checkout, `ios`/`android` for the store IAP (from
   * DODO_PRODUCT_ID / APPSTORE_PRODUCT_ID / PLAYSTORE_PRODUCT_ID). The admin
   * config (`providerRefs.dodo` / `storeRefs`) OVERRIDES these; an empty admin
   * field falls back here, and the admin "reset" restores them. One source of
   * truth so env-default-then-override stays coherent across all three platforms.
   */
  private readonly envProductIds: {
    dodo?: string;
    ios?: string;
    android?: string;
  };

  constructor(
    private readonly subs: SubscriptionRepository,
    private readonly events: BillingEventRepository,
    private readonly tombstones: BillingTombstoneRepository,
    private readonly ledger: TrialLedgerRepository,
    private readonly usage: AiUsageRepository,
    private readonly codes: AccessCodeRepository,
    private readonly billingCfg: BillingConfigRepository,
    private readonly users: UserRepository,
    private readonly cache: BillingCache,
    private readonly realtime: BillingRealtime,
    private readonly config: ConfigService,
    private readonly providers: BillingProviderMap,
    // #131: append-only per-user event history. Injected LAST — every
    // construction site (the shared nest-providers factory + the spec build())
    // must pass it in this position; a transposed list type-checks but breaks
    // money paths at runtime.
    private readonly timeline: BillingTimelineRepository,
  ) {
    this.isProd = (this.config.get<string>("NODE_ENV") ?? "") === "production";
    this.trialReuseAllowed =
      !this.isProd &&
      (
        this.config.get<string>("BILLING_ALLOW_TRIAL_REUSE") ?? ""
      ).toLowerCase() === "true";
    this.sandboxUserIds = new Set(
      (this.config.get<string>("BILLING_SANDBOX_USER_IDS") ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    );
    // Providers are constructed before this service (it injects the registry),
    // so their `configured` flags are settled here. Comp reports false, so a
    // comp-only deploy is still treated as "payments unconfigured".
    this.paymentsConfigured = Object.values(this.providers).some(
      (p) => p?.configured === true,
    );
    const envId = (k: string): string | undefined =>
      this.config.get<string>(k)?.trim() || undefined;
    this.envProductIds = {
      dodo: envId("DODO_PRODUCT_ID"),
      ios: envId("APPSTORE_PRODUCT_ID"),
      android: envId("PLAYSTORE_PRODUCT_ID"),
    };
  }

  /** Env-seeded product-id defaults (read-only) for the admin pricing editor:
   *  it shows these as the fallback and the per-field "reset" restores them. The
   *  live values are resolved as `admin override || this default` at the point
   *  each is consumed ({@link publicBillingConfig}, {@link resolveDodoProductId}). */
  productIdEnvDefaults(): { dodo?: string; ios?: string; android?: string } {
    return { ...this.envProductIds };
  }

  /** The effective Dodo checkout product id: the admin override
   *  (`providerRefs.dodo.productId`) wins, else the DODO_PRODUCT_ID env seed.
   *  Resolved at checkout time so an admin change takes effect without a redeploy. */
  async resolveDodoProductId(): Promise<string | undefined> {
    const cfg = await this.resolvedBilling();
    return cfg.providerRefs?.dodo?.productId?.trim() || this.envProductIds.dodo;
  }

  /** Whether the subscription paywall is live (a payment provider is configured).
   *  False on a self-hosted deploy with no billing keys → open-access mode. */
  get billingActive(): boolean {
    return this.paymentsConfigured;
  }

  /** Warn loudly, once, when running with the paywall switched off. */
  onApplicationBootstrap(): void {
    if (!this.paymentsConfigured) {
      this.log.warn(
        "Payments are NOT configured (no Dodo or RevenueCat credentials). " +
          "Running in OPEN-ACCESS mode: every user has full Pendi AI and NO usage " +
          "limits are enforced. Set DODO_PAYMENTS_* or REVENUECAT_* to turn on the " +
          "subscription paywall.",
      );
    }
  }

  /** The entitlement view served while payments are unconfigured — everyone is
   *  fully entitled, with nothing to manage or meter. */
  private openAccessEntitlement(): EntitlementDTO {
    return {
      aiEntitled: true,
      tier: "comp",
      status: "active",
      managementPlatform: "none",
      manageOn: "none",
    };
  }

  // ── The canonical entitlement-update path ──────────────────────────────────

  /**
   * The ONE path every provider event travels: env-isolate → deny-list →
   * two-phase CLAIM → reconcile-via-GET → write source + recompute + DB commit
   * → bust cache → COMMIT → SSE. On any mid-path failure the claim is released
   * and the error rethrown so the controller returns 5xx and the provider
   * retries (never gate-first).
   */
  async applyEvent(evt: NormalizedSubEvent): Promise<void> {
    // Environment isolation — prod grants only from production events (or an
    // allowlisted QA user), blocking spoofed/replayed sandbox receipts.
    if (!(await this.sandboxAllowed(evt))) {
      this.log.warn(
        `Dropping ${evt.environment} event ${evt.eventId} for ${evt.userId} (prod isolation).`,
      );
      return;
    }
    // Anti-resurrection: a tombstone (deleted user) denies any entitlement write.
    if (await this.tombstones.isDenied(evt.userId)) {
      this.log.warn(
        `Deny-list drop: ${evt.eventId} for deleted ${evt.userId}.`,
      );
      return;
    }

    const claim = await this.events.claim(evt.eventId);
    if (!claim.claimed) {
      if (claim.duplicate)
        this.log.debug(`Duplicate event ${evt.eventId} — no-op.`);
      return;
    }

    // Per-user serialization. The "one subscription per user" backstop reads the
    // prior source, decides, then writes — a read-modify-write. Two events for the
    // SAME user racing (e.g. two first-purchase activations from a double checkout)
    // would BOTH read an empty prior, both see newSubscription=false, and both
    // write — orphaning one live sub. A short Valkey lock forces them one at a
    // time; the loser releases its claim and 5xx-retries, and by then sees the
    // first's stored subId so the duplicate backstop fires. (eventId claim = the
    // per-event dedupe; this = the per-user critical section on top.)
    const lockKey = `billing:apply:${evt.userId}`;
    let locked = false;

    try {
      // Acquire the per-user lock INSIDE the try so a Valkey blip during
      // acquisition still releases the eventId claim in the catch (never orphan a
      // claimed-but-unprocessed event, which a later retry would drop as a dup).
      const lock = await this.cache.tryAcquireLock(lockKey, APPLY_LOCK_TTL_SEC);
      if (lock === "held") {
        // Another event for this user is mid-flight — throw so the provider
        // retries; by then the in-flight write has landed and we see its subId.
        throw new Error(
          `Billing event ${evt.eventId} for ${evt.userId} contended; retry.`,
        );
      }
      // 'unavailable' (Valkey outage) → process WITHOUT the lock: fail OPEN,
      // matching enforceRateLimit, so an outage can't strand billing events until
      // the provider gives up retrying. The eventId claim still dedupes per-event;
      // only the rare per-user race guard is lost for the outage's duration.
      locked = lock === "acquired";
      if (lock === "unavailable") {
        this.log.warn(
          `Apply lock unavailable for ${evt.userId}; processing lock-free.`,
        );
      }

      // Reconcile-via-GET: the authoritative remote state normally wins over a
      // possibly stale/out-of-order webhook. A transient reconcile failure THROWS
      // → outer catch releases the claim → 5xx → provider retries. TWO carve-outs
      // protect a revocation from being silently undone:
      //  1. A refund/dispute is a PAYMENT-level revocation the subscription-state
      //     GET does NOT reflect (the sub can still read `active`), so the event
      //     itself is authoritative — never reconcile it back to active.
      //  2. Once a source is STORED as refunded/disputed it is STICKY: a routine
      //     webhook or a bare reconcile-GET for the SAME subscription must not
      //     resurrect it. Only an explicit provider reversal (dispute won / refund
      //     reversed), a genuinely NEW subscription (different subId), or a fresh
      //     revocation moves it off that state.
      const paymentRevocation =
        evt.status === "refunded" || evt.status === "disputed";
      const priorSource = (await this.subs.get(evt.userId))?.sources?.[
        this.sourceKeyFor(evt)
      ];
      const priorStatus = priorSource?.status;
      const priorSubId = (priorSource as { subId?: string } | undefined)?.subId;
      const wasRevoked =
        priorStatus === "refunded" || priorStatus === "disputed";
      const isReversal = evt.reversal === true;
      const newSubscription =
        !!evt.subId && !!priorSubId && evt.subId !== priorSubId;
      const keepRevoked = !this.mayWriteOverRevocation(priorSource, evt);

      if (keepRevoked) {
        // Ignore the resurrecting signal; leave the revoked source untouched, and
        // mark the event processed so the provider's retries don't reprocess it.
        this.log.warn(
          `Sticky revocation: ignoring ${evt.status} event ${evt.eventId} for ${evt.userId} (source is ${priorStatus}).`,
        );
        // A LIVE store event dropped here means the store may still be CHARGING
        // a user we keep revoked (e.g. an RC RENEWAL after a partial refund) —
        // the store cannot be cancelled server-side, so an operator must see it
        // and unstick the account, not just a log line.
        if (
          evt.provider === "rc" &&
          (evt.status === "active" ||
            evt.status === "trialing" ||
            evt.status === "grace")
        ) {
          this.realtime.emitToAdmins?.({
            type: "billing.alert",
            kind: "store_sub_kept_revoked",
            userId: evt.userId,
            message:
              "A live store-subscription event was dropped by sticky revocation — the store may still be charging this user while their access stays revoked. Review and unstick the account.",
          });
        }
        await this.events.commit(evt.eventId);
        return;
      }

      const provider = this.providers[evt.provider];

      // ── One subscription per user (money-safety) ──────────────────────────
      // The record anchors on ONE canonical subId, and a `newSubscription` event
      // (a DIFFERENT subId than the stored one) skips reconcile and writes
      // straight through — which needs care in two ways:
      //   1. A TERMINAL event (expired/cancelled/failed/refunded/disputed) for a
      //      sub that ISN'T the current one is about an OLD, superseded
      //      subscription. Writing it would clobber the live sub and wrongly
      //      revoke the user (exactly the trap a late cancel-of-the-old-sub sets
      //      once a customer has two). Ignore it.
      //   2. An active/trialing NEW sub while the CURRENT sub is still healthy is
      //      a DUPLICATE (racing checkouts, a stale tab). Confirm the current sub
      //      is really still active on the provider, then cancel THIS new one so
      //      the customer is never billed twice, and keep the established sub.
      const alive = (s?: SubStatus): boolean =>
        s === "active" || s === "trialing" || s === "grace";
      const healthy = (s?: SubStatus): boolean =>
        s === "active" || s === "trialing";
      if (newSubscription) {
        if (!alive(evt.status)) {
          this.log.warn(
            `Ignoring ${evt.status} event ${evt.eventId} for superseded sub ${evt.subId} (current sub is ${priorSubId}).`,
          );
          await this.events.commit(evt.eventId);
          return;
        }
        if (
          healthy(priorStatus) &&
          provider?.cancel &&
          provider?.getRemoteState
        ) {
          // getRemoteState pulls the STORED (current) subId, so a stale "active"
          // in our record can't make us cancel a genuine re-subscription: only a
          // provider-confirmed live current sub counts as a real duplicate.
          const currentRemote = await provider.getRemoteState(evt.userId);
          if (
            currentRemote &&
            currentRemote.subId === priorSubId &&
            healthy(currentRemote.status)
          ) {
            this.log.warn(
              `Duplicate subscription for ${evt.userId}: cancelling new ${evt.subId}, keeping ${priorSubId}.`,
            );
            await provider.cancel(
              {
                userId: evt.userId,
                customerId: evt.customerId,
                subId: evt.subId,
              },
              "immediate",
            );
            await this.events.commit(evt.eventId);
            return;
          }
          // Current sub isn't really alive → a legitimate re-subscription; fall
          // through and let this become the new canonical sub.
        } else if (
          priorStatus === "grace" &&
          healthy(evt.status) &&
          priorSubId &&
          provider?.cancel
        ) {
          // The current sub is DUNNING (grace) and a fresh working sub arrived.
          // Adopt the new one (below), but cancel the OLD failing sub now — a
          // later dunning RECOVERY of it would otherwise settle a charge and
          // double-bill the customer. (Opposite direction to the healthy case:
          // there we keep the established sub and cancel the newcomer; here the
          // established one is failing, so we keep the newcomer and cancel it.)
          this.log.warn(
            `Adopting new sub ${evt.subId} for ${evt.userId}; cancelling dunning-recoverable old sub ${priorSubId}.`,
          );
          await provider.cancel(
            {
              userId: evt.userId,
              customerId: evt.customerId,
              subId: priorSubId,
            },
            "immediate",
          );
        }
      }

      let authoritative = evt;
      // Skip reconcile-via-GET for a NEW subscription: getRemoteState pulls the
      // STORED subId (the OLD sub), so reconciling a re-subscription's event
      // would retrieve the prior (often expired/cancelled) sub and clobber the
      // new activation with it. The event is authoritative for the new sub;
      // once its subId is stored, later same-sub events reconcile normally.
      if (!paymentRevocation && !newSubscription && provider?.getRemoteState) {
        const remote = await provider.getRemoteState(evt.userId);
        if (remote) {
          // The reconcile-GET is authoritative for STATE, but it carries no
          // webhook type, so on its own it can't classify the timeline
          // (renewal-vs-purchase) or the charge amount — it would silently fall
          // back to the status heuristic and drop the amount. When the reconciled
          // state MATCHES the transition the webhook reported, preserve the
          // event's own faithful classification, amount, and redundant-delivery
          // suppression, so a Dodo/RC renewal records ONE correctly-typed row
          // whether or not reconcile ran (and a rebuy's trailing re-affirmation
          // stays suppressed instead of adding a spurious renewal row). A state
          // MISMATCH (the user changed something between webhook and GET) drops
          // the now-stale class and lets the heuristic re-derive from `remote`.
          const sameTransition = remote.status === evt.status;
          // Remote-lag carve-out: a CANCELLATION webhook can beat the
          // provider's own subscriber GET (RC emits the event the instant
          // auto-renew flips, but its GET can read the sub as active/trialing
          // for a few seconds more). The reconcile-wins rule exists to defeat
          // STALE webhooks, yet here the EVENT is the fresher fact — deferring
          // to the lagging GET swallowed real cancels: the sub stayed
          // trialing, no cancel row logged, and the 200 means the provider
          // never retries. Scope: same (or unknown) sub, remote still healthy,
          // event says canceled → take the cancel, keep the GET's richer
          // dates. A mistakenly-honored late cancel self-heals (canceled keeps
          // access until period end; an uncancel/renewal event or any
          // reconcile restores active) — a swallowed one is invisible until
          // expiry.
          const remoteLagCancel =
            evt.status === "canceled" &&
            (remote.status === "active" || remote.status === "trialing") &&
            (!evt.subId || !remote.subId || evt.subId === remote.subId);
          authoritative = remoteLagCancel
            ? {
                ...remote,
                status: "canceled",
                eventId: evt.eventId,
                environment: evt.environment,
                timelineType: evt.timelineType ?? "cancel",
                // Keep the trial signal (webhook OR remote) so writeFromEvent
                // still runs the one-trial-window verdict on a mid-trial cancel.
                trialEndsAt: evt.trialEndsAt ?? remote.trialEndsAt,
                cancelAtPeriodEnd: true,
              }
            : {
                ...remote,
                eventId: evt.eventId,
                environment: evt.environment,
                timelineType: sameTransition
                  ? (evt.timelineType ?? remote.timelineType)
                  : remote.timelineType,
                timelineSuppress: sameTransition
                  ? evt.timelineSuppress
                  : undefined,
                amount: sameTransition
                  ? (evt.amount ?? remote.amount)
                  : remote.amount,
                currency: sameTransition
                  ? (evt.currency ?? remote.currency)
                  : remote.currency,
              };
        }
      }

      await this.writeFromEvent(evt.userId, authoritative);

      // A CHARGEBACK (dispute) is a hostile, bank-mediated reversal correlated
      // with fraud → flag abuse in the deletion-surviving, email-keyed ledger so
      // `delete → re-signup` with the same identity stays flagged. A plain REFUND
      // is NOT abuse — support/admin refunds are routine — so it revokes access
      // (the sticky revocation above) but NEVER flags; flagging is an EXPLICIT
      // admin decision (adminBlock). An explicit reversal (dispute won) clears the
      // flag; a routine active/renewal never does.
      if (authoritative.status === "disputed") {
        const email = await this.users.emailById(evt.userId);
        if (email) await this.ledger.flagAbuse(email);
      } else if (isReversal && wasRevoked) {
        const email = await this.users.emailById(evt.userId);
        if (email) await this.ledger.unflagAbuse(email);
      }

      // A refund/dispute revokes access; also STOP future billing so a sticky-
      // revoked sub can't keep charging a customer who has no service (e.g. a
      // refund issued from the Dodo dashboard, not through adminRefund). Best-
      // effort + idempotent (cancel verifies real state); the later
      // cancelled/expired webhook for this now-revoked sub is dropped by the
      // sticky-revocation guard above, so there is no loop.
      // A dashboard/webhook refund or dispute frequently carries NO subId (Dodo's
      // refund.succeeded / dispute.opened reference a payment, not a subscription),
      // so fall back to the stored canonical subId — otherwise the still-live sub
      // is never cancelled and keeps billing a revoked user.
      const revokeSubId = evt.subId ?? priorSubId;
      if (paymentRevocation && revokeSubId && provider?.cancel) {
        await provider
          .cancel(
            {
              userId: evt.userId,
              customerId: evt.customerId,
              subId: revokeSubId,
            },
            "immediate",
          )
          .catch((e) =>
            this.log.warn(
              `revocation cancel failed for ${evt.userId}: ${String(e)}`,
            ),
          );
      }

      // DB is committed above; bust cache AFTER (guards the DEL→GET stale race).
      await this.bustEntitlement(evt.userId);
      await this.events.commit(evt.eventId);
      this.realtime.emitToUser(evt.userId, { type: "subscription.changed" });
    } catch (e) {
      await this.events.release(evt.eventId).catch(() => undefined);
      throw e;
    } finally {
      if (locked) await this.cache.del(lockKey).catch(() => undefined);
    }
  }

  /** Apply an array of events (some webhooks batch). */
  async applyEvents(
    events: NormalizedSubEvent | NormalizedSubEvent[] | null,
  ): Promise<void> {
    if (!events) return;
    for (const e of Array.isArray(events) ? events : [events]) {
      await this.applyEvent(e);
    }
  }

  private async sandboxAllowed(evt: NormalizedSubEvent): Promise<boolean> {
    if (evt.environment === "production") return true;
    if (!this.isProd) return true; // dev/staging accept sandbox freely
    if (this.sandboxUserIds.has(evt.userId)) return true; // env seed
    // Admin-managed runtime allowlist (config:billing.sandboxUserIds) — lets
    // QA allow a tester WITHOUT an env change + redeploy. Read at event time:
    // billing events are rare, and staleness here would defeat the point.
    const cfg = await this.resolvedBilling().catch(() => null);
    return !!cfg?.sandboxUserIds?.includes(evt.userId);
  }

  // ── Reads (fail-closed) ────────────────────────────────────────────────────

  /**
   * The hot path — runs on every hosted-AI request, through a short-TTL cache.
   * Recomputes from the source(s) against NOW (so a silently-expired trial
   * flips false without a webhook). No record ⇒ Free ⇒ false (fail-closed).
   */
  async isAiEntitled(userId: string): Promise<boolean> {
    // Open-access: no payment provider configured → everyone is entitled.
    if (!this.paymentsConfigured) return true;
    const key = entitlementCacheKey(userId);
    const cached = await this.cache.get(key);
    if (cached != null) return cached === "1";
    // Read-populate guarded by the epoch: a revocation landing between our DB
    // read and the cache SET bumps the epoch (see bustEntitlement), so we skip
    // the populate rather than persist a now-stale grant for the full TTL.
    const epochKey = entitlementEpochKey(userId);
    const before = await this.cache.get(epochKey).catch(() => null);
    const rec = await this.subs.get(userId);
    const entitled = rec ? this.recEntitled(rec, Date.now()) : false;
    const after = await this.cache.get(epochKey).catch(() => before);
    if (after === before) {
      await this.cache.set(key, entitled ? "1" : "0", ENTITLEMENT_TTL_SEC);
    }
    return entitled;
  }

  /** The client's authoritative entitlement view (`GET /subscription`). */
  async getEntitlement(userId: string): Promise<EntitlementDTO> {
    // Open-access: hand the client a fully-entitled view so no upsell/paywall
    // ever renders while payments are switched off.
    if (!this.paymentsConfigured) return this.openAccessEntitlement();
    const rec = await this.subs.get(userId);
    const now = Date.now();
    const tier: SubTier = rec ? this.deriveTier(rec, now) : "free";
    const active = rec ? this.activeSource(rec, now) : null;
    // A PAUSED store sub past its period end grants no access (isSourceActive
    // fails closed) but still OWNS billing — surface it through the DTO so the
    // client-side exclusivity gate (entitlementHasActivePaidSource's paused
    // branch) can refuse a second billing method, without granting aiEntitled.
    const pausedRc =
      !active && rec?.sources?.rc?.status === "paused" ? rec.sources?.rc : null;
    const mgmt: ManagementPlatform = rec ? this.deriveMgmt(rec, now) : "none";
    const usage = await this.usageSummary(userId, tier);
    // Trial eligibility only matters while the user could still start (or
    // resume) a trial — i.e. Free. One trial window per identity: eligible when
    // never trialed OR still inside the one window the first activation opened
    // (a returning delete→re-signup identity resumes the ORIGINAL window, whose
    // end is surfaced as `trialEndsAt` so the client can say "until {date}").
    let trialEligible: boolean | undefined;
    let freeWindowEndsAt: string | undefined;
    if (tier === "free") {
      const email = await this.users.emailById(userId);
      if (email) {
        const totalMs =
          ((await this.resolvedBilling()).trialDays ?? 7) * 86_400_000;
        const w = trialWindow(await this.ledger.read(email), {
          totalMs,
          nowMs: now,
        });
        trialEligible = !w.abuseFlag && (!w.hasHistory || w.remainingMs > 0);
        if (w.hasHistory && w.remainingMs > 0) freeWindowEndsAt = w.endsAt;
      } else {
        trialEligible = true;
      }
    }
    return {
      aiEntitled: rec ? this.recEntitled(rec, now) : false,
      tier,
      status: active?.source.status ?? pausedRc?.status,
      source: active?.key ?? (pausedRc ? "rc" : undefined),
      managementPlatform: mgmt,
      manageOn: mgmt,
      expiresAt: active?.source.expiresAt ?? pausedRc?.expiresAt,
      // Read the trial/cancel dates from the source ACTUALLY granting access, not
      // a stale `rec.sources?.dodo` — else a lapsed old Dodo trial leaks its date while a
      // newer comp/rc source is live. Provider-agnostic: a currently-trialing
      // source (dodo OR rc) surfaces the earlier of the provider's own end
      // (trialEndsAt ?? expiresAt) and the server-owned one-window cutoff
      // (trialAccessUntil); a Free user still inside their one trial window
      // sees that window's ORIGINAL end instead.
      trialEndsAt: active
        ? active.source.status === "trialing"
          ? earliestIso(
              (active.source as { trialEndsAt?: string }).trialEndsAt ??
                active.source.expiresAt,
              (active.source as { trialAccessUntil?: string }).trialAccessUntil,
            )
          : undefined
        : freeWindowEndsAt,
      // "Set to end at period close" is a lifecycle fact, not a Dodo-ism: any
      // provider's `canceled` status means it, and Dodo additionally carries an
      // explicit flag while the status still reads active/trialing.
      cancelAtPeriodEnd:
        active?.source.status === "canceled" ||
        (active?.source as { cancelAtPeriodEnd?: boolean } | undefined)
          ?.cancelAtPeriodEnd === true ||
        undefined,
      trialEligible,
      billingWarning: this.billingWarning(rec, now),
      duplicateBilling: this.isDuplicate(rec, now),
      usage,
    };
  }

  /**
   * Pull-and-apply the authoritative remote state for a provider (IAP validate,
   * onboarding return). A pull is naturally idempotent, so it skips the webhook
   * event-id gate, but still honors env-isolation + the deletion deny-list.
   */
  async reconcile(
    userId: string,
    providerKind: BillingProviderKind,
  ): Promise<EntitlementDTO> {
    const provider = this.providers[providerKind];
    const remote = provider?.getRemoteState
      ? await provider.getRemoteState(userId)
      : null;
    if (
      remote &&
      (await this.sandboxAllowed(remote)) &&
      !(await this.tombstones.isDenied(userId))
    ) {
      // The prior-read → decide → write is a read-modify-write on the same source
      // a refund webhook can touch, so run it UNDER the per-user apply lock (the
      // same one applyEvent holds) — otherwise a concurrent refund can be clobbered
      // back to active. `held` → a webhook is mid-flight and authoritative; skip
      // this idempotent pull. `unavailable` (Valkey outage) → proceed lock-free.
      const lockKey = `billing:apply:${userId}`;
      let locked = false;
      try {
        const lock = await this.cache.tryAcquireLock(
          lockKey,
          APPLY_LOCK_TTL_SEC,
        );
        if (lock !== "held") {
          locked = lock === "acquired";
          // Sticky revocation (shared with applyEvent/expireGraceSource): a bare
          // reconcile-GET can NEVER lift a stored refunded/disputed source (the sub
          // GET still reads active) — only an explicit reversal or a genuinely NEW
          // subscription (different subId) may.
          const prior = (await this.subs.get(userId))?.sources?.[
            this.sourceKeyFor(remote)
          ] as { status?: SubStatus; subId?: string } | undefined;
          if (this.mayWriteOverRevocation(prior, remote)) {
            await this.writeFromEvent(userId, remote, "reconcile");
            // Chargebacks flag abuse; plain refunds revoke without flagging (see applyEvent).
            if (remote.status === "disputed") {
              const email = await this.users.emailById(userId);
              if (email) await this.ledger.flagAbuse(email);
            }
            await this.bustEntitlement(userId);
            this.realtime.emitToUser(userId, { type: "subscription.changed" });
          }
        }
      } finally {
        if (locked) await this.cache.del(lockKey).catch(() => undefined);
      }
    }
    return this.getEntitlement(userId);
  }

  // ── Comp / access codes ─────────────────────────────────────────────────────

  /** Redeem an access code → grant a `comp` entitlement source (no card). */
  async redeemCode(userId: string, rawCode: string): Promise<EntitlementDTO> {
    const code = rawCode.trim();
    const ac = await this.codes.getByCode(code);
    if (!ac || ac.revoked) throw new BadRequestException("Invalid code.");
    if (ac.expiresAt && Date.parse(ac.expiresAt) < Date.now())
      throw new BadRequestException("This code has expired.");
    if (ac.kind === "percent_off")
      throw new BadRequestException(
        "This is a checkout discount, not a free-access code.",
      );

    // Atomically CLAIM a redemption slot BEFORE granting — a single conditional
    // UPDATE, so two concurrent redeems of a single-use code can't both pass a
    // non-atomic read-check-write and over-redeem it.
    if (ac.id && !(await this.codes.tryClaimRedemption(ac.id)))
      throw new BadRequestException("This code has been fully redeemed.");

    const expiresAt =
      ac.kind === "free_days" && ac.value
        ? new Date(Date.now() + ac.value * 86_400_000).toISOString()
        : undefined;
    await this.grantComp(userId, {
      code: ac.code,
      kind: ac.kind === "free_days" ? "free_days" : "free_forever",
      expiresAt,
    });
    // grantComp already fired `billing.changed`; this is the finer cue the Codes
    // page needs (a redemption count moved). Emit AFTER the claim so the admin's
    // refetch sees the committed count, not the pre-redeem value.
    this.realtime.emitToAdmins?.({
      type: "code.redeemed",
      code: ac.code,
      userId,
    });
    return this.getEntitlement(userId);
  }

  /** Grant a comp source (code redemption + admin grant). */
  async grantComp(
    userId: string,
    opts: {
      code: string;
      kind: "free_forever" | "free_days" | "percent_off";
      expiresAt?: string;
    },
  ): Promise<void> {
    if (await this.tombstones.isDenied(userId))
      throw new BadRequestException("This account is unavailable.");
    const source: SubSource = {
      status: "active",
      code: opts.code,
      kind: opts.kind,
      expiresAt: opts.expiresAt,
      updatedAt: new Date().toISOString(),
    };
    const rec = await this.subs.get(userId);
    const merged = {
      ...(rec ?? { tier: "free", aiEntitled: false }),
      sources: { ...rec?.sources, comp: source },
    };
    await this.persist(
      userId,
      { sources: { comp: source } },
      merged as SubscriptionRecord,
    );
  }

  /** Admin revoke of a comp source → downgrade live. */
  async revokeComp(userId: string): Promise<void> {
    await this.subs.unsetSource(userId, "comp");
    await this.recompute(userId);
  }

  // ── Admin actions (support + abuse prevention) ──────────────────────────────
  // Invoked IN-PROCESS by the admin API through this shared package. Every method
  // composes the SAME money-safe primitives the webhook path uses (expireSource →
  // cache-bust + SSE via `persist`; provider.cancel/refund verified-and-tolerant),
  // so the admin API is never a second, divergent writer. Each returns the fresh
  // entitlement view for the dashboard to render.

  /**
   * Put the user into the no-AI state IMMEDIATELY by expiring every entitlement
   * source (the server gate flips on the next request via the cache bust, and
   * the live client via SSE). Does NOT touch the provider — billing continues,
   * so this is reversible by a reconcile; use {@link adminCancel} to also stop
   * future charges.
   */
  async adminDisableAi(userId: string): Promise<EntitlementDTO> {
    const rec = await this.subs.get(userId);
    if (rec) {
      for (const key of Object.keys(rec.sources ?? {}) as SourceKey[]) {
        await this.expireSource(userId, key);
      }
    }
    return this.getEntitlement(userId);
  }

  /**
   * Cancel the user's paying subscription(s) at the provider. `immediate` also
   * expires the local source (no-AI now); `period_end` leaves access until the
   * period closes (the provider's cancel webhook expires it then). Mirrors
   * `BillingDeletionService.runCancel` but without deleting the customer.
   *
   * STORE subs (rc) cannot be cancelled server-side — only the user can, in
   * the App Store / Google Play. Two honest outcomes:
   *  - a TRUE DUPLICATE (web sub cancelled here + a live store sub remains):
   *    PARTIAL SUCCESS, not an error — the provider mutation must reach the
   *    admin caller's audit log, so this RETURNS normally and surfaces the
   *    store residue as a `store_sub_remains` admin alert (the adminBlock
   *    pattern). Throwing after mutating Dodo skipped the audit record and
   *    told the operator the OPPOSITE of the duplicate resolution.
   *  - a STORE-ONLY sub (nothing was provider-cancelable): `immediate` still
   *    cuts LOCAL access now (reversible by reconcile), then BOTH modes throw
   *    the adminRefund-style message with a machine-readable
   *    `STORE_CANCEL_UNAVAILABLE` code so the admin UI can tell this apart
   *    from a real failure — billing continues until the user cancels there.
   */
  async adminCancel(userId: string, mode: CancelMode): Promise<EntitlementDTO> {
    const rec = await this.subs.get(userId);
    let dodoCancelled = false;
    if (rec?.sources?.dodo?.subId && this.providers.dodo?.cancel) {
      await this.providers.dodo.cancel(
        {
          userId,
          customerId: rec.sources?.dodo.customerId,
          subId: rec.sources?.dodo.subId,
        },
        mode,
      );
      dodoCancelled = true;
      if (mode === "immediate") await this.expireSource(userId, "dodo");
    }
    if (rec?.sources?.rc && isSourceActive(rec.sources?.rc, Date.now())) {
      if (mode === "immediate") await this.expireSource(userId, "rc");
      if (dodoCancelled) {
        this.log.warn(
          `adminCancel(${userId}): web sub cancelled (${mode}), but a LIVE store subscription remains — only the user can cancel it in the store.`,
        );
        this.realtime.emitToAdmins?.({
          type: "billing.alert",
          kind: "store_sub_remains",
          userId,
          message:
            "The web subscription was cancelled, but the store subscription remains live — only the user can cancel it in the App Store / Google Play.",
        });
      } else {
        throw new BadRequestException({
          message:
            mode === "immediate"
              ? "Pendi AI access was disabled, but store subscriptions cancel only in the App Store / Google Play — the user keeps being billed until they cancel it there."
              : "Store subscriptions cancel only in the App Store / Google Play — Pendi cannot schedule a store cancellation. Ask the user to cancel it there.",
          code: "STORE_CANCEL_UNAVAILABLE",
        });
      }
    }
    return this.getEntitlement(userId);
  }

  /**
   * Refund the user's latest Dodo charge (full, or partial `amount` in minor
   * units) and optimistically expire the local Dodo source. The authoritative
   * revoke lands when Dodo's `refund.succeeded` webhook arrives; this only issues
   * the refund + makes no-AI immediate, and is idempotent with that path. A
   * refund NEVER flags abuse — that is the separate explicit adminBlock action.
   * RevenueCat (store) refunds are not possible server-side and throw.
   */
  async adminRefund(
    userId: string,
    opts?: RefundOpts,
  ): Promise<EntitlementDTO> {
    const rec = await this.subs.get(userId);
    if (!rec?.sources?.dodo?.subId) {
      throw new BadRequestException(
        "No Dodo subscription to refund for this user.",
      );
    }
    const provider = this.providers.dodo;
    if (!provider?.refund) {
      throw new BadRequestException(
        "Refunds are not available for this provider.",
      );
    }
    await provider.refund(
      {
        userId,
        customerId: rec.sources?.dodo.customerId,
        subId: rec.sources?.dodo.subId,
      },
      opts,
    );
    // A refund gives the money back AND must stop future billing: a sticky-
    // revoked sub left running would keep charging a customer who now has no
    // access — the opposite of fair. Cancel immediately at the provider (the
    // refund.succeeded webhook does the authoritative sticky revoke). Best-
    // effort + idempotent so a cancel hiccup never fails the refund that already
    // succeeded, and a later cancelled/expired webhook for this now-refunded sub
    // is ignored by the sticky-revocation guard (no loop).
    if (provider.cancel) {
      await provider
        .cancel(
          {
            userId,
            customerId: rec.sources?.dodo.customerId,
            subId: rec.sources?.dodo.subId,
          },
          "immediate",
        )
        .catch((e) =>
          this.log.warn(`refund: cancel failed for ${userId}: ${String(e)}`),
        );
    }
    // Optimistic local revoke — the refund.succeeded webhook does the
    // authoritative sticky revoke; expiring here just makes no-AI immediate
    // (idempotent). A refund does NOT flag abuse (that is the explicit
    // adminBlock action) — refunding a user must never brand them an abuser.
    await this.expireSource(userId, "dodo");
    return this.getEntitlement(userId);
  }

  /**
   * Abuse block: cancel + expire every source (no-AI now), then write the
   * deletion-surviving deny-list tombstone and flag the email in the trial
   * ledger — so a resurrecting webhook, a reconcile, OR a delete→re-signup with
   * the same identity can't re-grant. The account SIGN-IN ban (when requested)
   * is applied separately by the admin API (`UsersService.setBanned`); this owns
   * only the billing/entitlement side. Reverse with {@link adminUnblock}.
   */
  async adminBlock(
    userId: string,
    _opts?: { reason?: string },
  ): Promise<EntitlementDTO> {
    const rec = await this.subs.get(userId);
    // A LIVE store sub cannot be cancelled by us: the block cuts access below,
    // but the STORE KEEPS CHARGING the user until they cancel it themselves —
    // a paying-but-blocked customer. Flag it loudly (log + admin alert) so an
    // operator follows up (store refund / user contact) instead of silently
    // pocketing the money.
    if (rec?.sources?.rc && isSourceActive(rec.sources?.rc, Date.now())) {
      this.log.error(
        `adminBlock(${userId}): LIVE store subscription (${rec.sources?.rc.store ?? "store"}) ` +
          `cannot be cancelled server-side — the user keeps being CHARGED while blocked. ` +
          `They must cancel in the store; consider a store refund.`,
      );
      this.realtime.emitToAdmins?.({
        type: "billing.alert",
        kind: "store_sub_blocked",
        userId,
        message:
          "User was blocked while their store subscription is still live — the store keeps charging them until they cancel it there.",
      });
    }
    // Stop billing on anything we control (never let a failed cancel abort the
    // block — the deny-list + expire below still cut off access).
    if (rec?.sources?.dodo?.subId && this.providers.dodo?.cancel) {
      await this.providers.dodo
        .cancel(
          {
            userId,
            customerId: rec.sources?.dodo.customerId,
            subId: rec.sources?.dodo.subId,
          },
          "immediate",
        )
        .catch((e) =>
          this.log.warn(
            `block: dodo cancel failed for ${userId}: ${String(e)}`,
          ),
        );
    }
    // Expire all local sources → no-AI immediately.
    if (rec) {
      for (const key of Object.keys(rec.sources ?? {}) as SourceKey[]) {
        await this.expireSource(userId, key);
      }
    }
    // Deny-list (survives deletion): blocks any future entitlement write + re-grant.
    await this.tombstones.write(userId, {
      status: "cancelled",
      abuseFlag: true,
      provider: rec?.sources?.dodo
        ? "dodo"
        : rec?.sources?.rc
          ? "rc"
          : undefined,
      customerId: rec?.sources?.dodo?.customerId,
      subId: rec?.sources?.dodo?.subId ?? rec?.sources?.rc?.subId,
    });
    // Bar re-trial by email identity.
    const email = await this.users.emailById(userId).catch(() => null);
    if (email) await this.ledger.flagAbuse(email);
    await this.bustEntitlement(userId);
    this.realtime.emitToUser(userId, { type: "subscription.changed" });
    return this.getEntitlement(userId);
  }

  /**
   * Reverse an abuse block: clear the deny-list tombstone + abuse flag, then
   * reconcile so a still-live provider sub re-grants access. Does NOT lift an
   * account sign-in ban (the admin API does that separately).
   */
  async adminUnblock(userId: string): Promise<EntitlementDTO> {
    await this.tombstones.clear(userId);
    const email = await this.users.emailById(userId).catch(() => null);
    if (email) await this.ledger.unflagAbuse(email);
    await this.bustEntitlement(userId);
    // Re-grant EVERY source the block expired, not just dodo: reconcile each
    // provider sub (idempotent — a still-live sub re-grants, a dead one stays
    // dead), and restore a comp grant locally (comp has no remote to reconcile,
    // so a comp-only user would otherwise stay revoked forever).
    for (const k of ["dodo", "rc"] as const) {
      await this.reconcile(userId, k).catch(() => undefined);
    }
    await this.restoreComp(userId).catch(() => undefined);
    return this.getEntitlement(userId);
  }

  /**
   * Re-activate a comp source that {@link adminBlock}/{@link adminDisableAi}
   * force-expired. Comp has no provider to reconcile, so recompute its status
   * from the grant itself: a `free_forever` code is active again; a `free_days`
   * code only while its `expiresAt` is still in the future (a lapsed one stays
   * expired). Never grants a comp the user never held.
   */
  private async restoreComp(userId: string): Promise<void> {
    const rec = await this.subs.get(userId);
    const comp = rec?.sources?.comp;
    if (!rec || !comp || comp.status !== "expired") return;
    const stillValid =
      !comp.expiresAt || Date.parse(comp.expiresAt) > Date.now();
    if (!stillValid) return;
    const restored: SubSource = { ...comp, status: "active" };
    await this.persist(userId, { sources: { comp: restored } }, {
      ...rec,
      sources: { ...rec.sources, comp: restored },
    } as SubscriptionRecord);
  }

  // ── Cron helpers (grace / comp expiry reconcile) ────────────────────────────

  /**
   * Close a LAPSED grace window — but reconcile-via-GET FIRST, so a lost
   * recovery webhook can't false-revoke a recovered payer: if the remote is
   * genuinely active again (renewal succeeded, the recovery webhook was dropped),
   * write that and keep access; otherwise the window truly lapsed → revoke.
   */
  async expireGraceSource(userId: string, key: SourceKey): Promise<void> {
    const provider = this.providers[key];
    // Run the whole reconcile-or-expire under the per-user apply lock so a refund
    // webhook flipping the source to refunded mid-window can't be clobbered back to
    // active. `held` → a webhook is mid-flight; leave the source and retry next
    // tick. `unavailable` → proceed lock-free (fail open, like applyEvent).
    const lockKey = `billing:apply:${userId}`;
    let locked = false;
    try {
      const lock = await this.cache.tryAcquireLock(lockKey, APPLY_LOCK_TTL_SEC);
      if (lock === "held") return;
      locked = lock === "acquired";

      // Distinguish "provider said dead" (null → expire) from "provider
      // UNREACHABLE" (throw → leave the source and retry next tick): a
      // transient GET hiccup must not force-expire a still-paying user — the
      // expired row would drop out of the self-heal scan set for good, turning
      // one blip into a revocation that only the next renewal webhook heals.
      let remote: NormalizedSubEvent | null = null;
      if (provider?.getRemoteState) {
        try {
          remote = await provider.getRemoteState(userId);
        } catch (e) {
          this.log.warn(
            `expireGraceSource: ${key} unreachable for ${userId}; leaving the source for the next tick (${String(e)}).`,
          );
          return;
        }
      }
      const prior = (await this.subs.get(userId))?.sources?.[key] as
        | { status?: SubStatus; subId?: string; graceUntil?: string }
        | undefined;
      // `paused` counts as recoverable state to WRITE (isSourceActive grants it
      // only until its bound and fails closed on a boundless pause), so an
      // Android pause observed at reconcile isn't force-expired prematurely.
      // A remote GRACE with a still-open window is written honestly too — the
      // store is granting billing-retry access, so we must not cut it early.
      // Guarded on the prior NOT already being grace: Dodo mints a fresh
      // now+window graceUntil on every GET, so writing grace over grace from
      // the lapsed-grace cron would re-select the row hourly forever.
      if (
        remote &&
        (remote.status === "active" ||
          remote.status === "trialing" ||
          remote.status === "canceled" ||
          remote.status === "paused" ||
          (remote.status === "grace" &&
            !!remote.graceUntil &&
            Date.parse(remote.graceUntil) > Date.now() &&
            prior?.status !== "grace"))
      ) {
        // Same guards as applyEvent/reconcile (shared helper): a bare reconcile-GET
        // must NEVER resurrect a stored refunded/disputed source, write past a
        // deletion tombstone, or grant from a SANDBOX remote in production
        // (same env isolation as every other write path).
        const denied = await this.tombstones.isDenied(userId);
        if (
          !denied &&
          (await this.sandboxAllowed(remote)) &&
          this.mayWriteOverRevocation(prior, remote)
        ) {
          await this.writeFromEvent(userId, remote, "cron");
          await this.bustEntitlement(userId);
          this.realtime.emitToUser(userId, { type: "subscription.changed" });
          return;
        }
      }
      await this.expireSource(userId, key);
    } finally {
      if (locked) await this.cache.del(lockKey).catch(() => undefined);
    }
  }

  /** Force a source to `expired` + recompute (grace/comp-expiry crons). */
  async expireSource(userId: string, key: SourceKey): Promise<void> {
    const rec = await this.subs.get(userId);
    const src = rec?.sources?.[key];
    if (!rec || !src) return;
    const expired = { ...src, status: "expired" as SubStatus };
    const merged = { ...rec, sources: { ...rec.sources, [key]: expired } };
    await this.persist(
      userId,
      { sources: { [key]: expired } },
      merged as SubscriptionRecord,
    );
  }

  /** Re-derive + persist + bust + SSE from the current record (no source change). */
  async recompute(userId: string): Promise<void> {
    const rec = await this.subs.get(userId);
    if (!rec) return;
    await this.persist(userId, {}, rec);
  }

  // ── Token metering + quota (the SECOND gate, not a paywall) ──────────────────

  async recordTokens(userId: string, tokens: number): Promise<void> {
    // Open-access: no limits, so nothing to meter.
    if (!this.paymentsConfigured || tokens <= 0) return;
    // The userId-keyed rolling window is the ONLY token accounting — the trial
    // is bounded purely by its one 7-day window (time, not tokens), so there is
    // no identity-keyed cumulative counter to accrue anymore.
    await this.usage.increment(userId, utcDay(Date.now()), tokens);
  }

  /**
   * A start-of-turn snapshot of the user's rolling token budget, for the chat
   * loop's mid-turn stop. Null = open-access or an unlimited tier (no cap → the
   * loop never stops early). The request-start gate only sees usage BEFORE the
   * turn, so a long multi-call turn could overshoot within that one turn; the
   * loop accumulates this turn's tokens against `used` and halts once it would
   * cross `budget`.
   */
  async budgetSnapshot(
    userId: string,
  ): Promise<{ used: number; budget: number } | null> {
    if (!this.paymentsConfigured) return null;
    const rec = await this.subs.get(userId);
    const tier: SubTier = rec ? this.deriveTier(rec, Date.now()) : "free";
    const s = await this.usageSummary(userId, tier);
    if (s.tokenBudget == null) return null;
    return { used: s.tokensUsed, budget: s.tokenBudget };
  }

  /**
   * Enforce the per-minute burst cap + the rolling token budget for the user's
   * tier. Throws 429 `AI_QUOTA_EXCEEDED` when over — a warm "limit reached"
   * signal the client shows as a resets-in-N notice, never an upsell paywall.
   * BYOK/on-device never reach this (they don't hit the hosted controllers).
   */
  async enforceRateLimit(userId: string): Promise<void> {
    // Open-access: no burst cap, no token budget.
    if (!this.paymentsConfigured) return;
    const rec = await this.subs.get(userId);
    const now = Date.now();
    const tier: SubTier = rec ? this.deriveTier(rec, now) : "free";
    const limits = await this.cachedLimits();

    const burst = this.tierBurstLimit(tier, limits);
    if (burst > 0) {
      const minute = Math.floor(now / 60_000);
      // Fail OPEN on a cache outage: the burst cap is a courtesy throttle, never
      // a correctness gate, so a Valkey blip must not 500 a paid user's request.
      let n = 0;
      try {
        n = await this.cache.incr(`airate:${userId}:${minute}`, 65);
      } catch {
        n = 0;
      }
      if (n > burst) {
        throw new HttpException(
          {
            code: AI_QUOTA_EXCEEDED,
            message:
              "You are sending requests a little too fast — give it a moment.",
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    const summary = await this.usageSummary(userId, tier, limits);

    if (summary.exhausted) {
      throw new HttpException(
        {
          code: AI_QUOTA_EXCEEDED,
          message: "You have reached your Pendi AI limit for now.",
          usage: summary,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async usageSummary(
    userId: string,
    tier: SubTier,
    limits?: LimitsConfig,
  ): Promise<UsageSummary> {
    // `enforceRateLimit` passes the limits it already read; other callers fetch
    // them (cached) — either way this no longer double-reads `config:limits`.
    const lim = limits ?? (await this.cachedLimits());
    const tl: TierLimits = lim[tier] ?? lim.paid;
    const periodDays = tl.periodDays || 30;
    const sinceDay = utcDay(Date.now() - periodDays * 86_400_000);
    const used = await this.usage.usageSince(userId, sinceDay);
    const budget = tl.tokenBudget;
    // No `resetsAt`: this is a rolling window, not a dated reset. The client
    // renders the window length (`periodDays`) instead of a misleading date.
    return {
      tokensUsed: used,
      tokenBudget: budget,
      periodDays,
      exhausted: budget != null && used >= budget,
    };
  }

  tierBurstLimit(tier: SubTier, limits: LimitsConfig): number {
    return (limits[tier] ?? limits.paid).burstPerMinute || 0;
  }

  // ── Config (billing / limits) ────────────────────────────────────────────────

  async resolvedBilling(): Promise<BillingConfig> {
    const raw = await this.billingCfg.getBilling();
    if (!raw) return DEFAULT_BILLING;
    const parsed = BillingConfig.safeParse({ ...DEFAULT_BILLING, ...raw });
    return parsed.success ? parsed.data : DEFAULT_BILLING;
  }

  async resolvedLimits(): Promise<LimitsConfig> {
    const raw = await this.billingCfg.getLimits();
    if (!raw) return DEFAULT_LIMITS;
    const parsed = LimitsConfig.safeParse({ ...DEFAULT_LIMITS, ...raw });
    return parsed.success ? parsed.data : DEFAULT_LIMITS;
  }

  /** `resolvedLimits` through a brief Valkey cache — the limits are a global
   *  singleton hit on every gated request, so this removes the per-request DB
   *  read (best-effort: a cache miss/outage just reads the DB). */
  private async cachedLimits(): Promise<LimitsConfig> {
    try {
      const raw = await this.cache.get(LIMITS_CACHE_KEY);
      if (raw) return JSON.parse(raw) as LimitsConfig;
    } catch {
      // Miss / parse error / outage → fall through to the authoritative DB read.
    }
    const limits = await this.resolvedLimits();
    await this.cache
      .set(LIMITS_CACHE_KEY, JSON.stringify(limits), LIMITS_CACHE_TTL_SEC)
      .catch(() => undefined);
    return limits;
  }

  /** Public price slice for the checkout UI (region resolution is future). */
  async publicBillingConfig(region?: string): Promise<PublicBillingConfig> {
    const cfg = await this.resolvedBilling();
    const price = (region && cfg.regions[region]) || cfg.default;
    // Store product ids keyed by platform so a mobile client (IAP bridge
    // present) can query StoreKit / Play for the real product by its own
    // platform, instead of hardcoding the id or branching on the store brand.
    // The admin override wins; an unset platform falls back to its env seed.
    const iosProductId =
      cfg.storeRefs.ios?.productId?.trim() || this.envProductIds.ios;
    const androidProductId =
      cfg.storeRefs.android?.productId?.trim() || this.envProductIds.android;
    // `enabled` gates the client checkout UI — off unless a provider is live.
    return {
      trialDays: cfg.trialDays,
      price,
      enabled: this.paymentsConfigured && cfg.enabled,
      storeProductIds: {
        ...(iosProductId ? { ios: iosProductId } : {}),
        ...(androidProductId ? { android: androidProductId } : {}),
      },
    };
  }

  /** Refund/dispute abuse flag (checkout / grant gate). */
  hasAbuse(email: string): Promise<boolean> {
    return this.ledger.hasAbuse(email);
  }

  // ── Internals ────────────────────────────────────────────────────────────────

  /** Map a normalized event onto its per-provider source shape. */
  private eventToSource(evt: NormalizedSubEvent): SubSource {
    const nowIso = new Date().toISOString();
    const expiresAt =
      evt.expiresAt ??
      evt.currentPeriodEnd ??
      (evt.status === "trialing" ? evt.trialEndsAt : undefined);
    // A PARTIAL event (a Dodo payment/refund/dispute/dunning payload — NOT a
    // subscription snapshot) asserts only a status. Build a minimal source so
    // the deep MERGE folds it in WITHOUT the explicit-undefined delete markers a
    // full source carries — it can never wipe the period-end / cancel / trial
    // fields the payload didn't include (the confirmed corruption where a
    // `payment.succeeded` deleted a live `expiresAt` and left the sub granting
    // forever). A later subscription snapshot or a reconcile-via-GET restates the
    // full source. The grace window is the one date it manages: set it (bounded)
    // on grace, and CLEAR any stale one otherwise — a `dunning.recovered` → active
    // must not inherit a past graceUntil, which `isSourceActive` (graceUntil ??
    // expiresAt) would then treat as already lapsed.
    if (evt.partial) {
      return {
        status: evt.status,
        graceUntil: evt.status === "grace" ? evt.graceUntil : undefined,
        // Merge a corrected subId/customerId when present (helps a later
        // reconcile find the sub); OMIT when absent so MERGE keeps the stored ids.
        ...(evt.subId ? { subId: evt.subId } : {}),
        ...(evt.customerId ? { customerId: evt.customerId } : {}),
        updatedAt: nowIso,
      };
    }
    if (evt.provider === "rc") {
      return {
        status: evt.status,
        subId: evt.subId,
        store: evt.store,
        expiresAt,
        graceUntil: evt.graceUntil,
        // Reconcile-detected duplicate store billing (refreshed every pull).
        multiStore: evt.multiStore,
        // ALWAYS enumerate the trial-verdict keys: persistence is a deep MERGE,
        // so an omitted key survives forever — a stale noFreeTrial would keep
        // denying a re-trial even after an admin trial reset. Explicit
        // undefined encodes as NONE and deletes the stale key; the verdict
        // block in writeFromEvent overwrites these whenever it runs.
        noFreeTrial: undefined,
        trialAccessUntil: undefined,
        updatedAt: nowIso,
      };
    }
    if (evt.provider === "comp") {
      return {
        status: evt.status,
        code: evt.subId ?? "comp",
        kind: "free_forever",
        expiresAt,
        updatedAt: nowIso,
      };
    }
    // dodo (and stripe → dodo-shaped) source
    return {
      status: evt.status,
      customerId: evt.customerId,
      subId: evt.subId,
      trialEndsAt: evt.trialEndsAt,
      currentPeriodEnd: evt.currentPeriodEnd,
      cancelAtPeriodEnd: evt.cancelAtPeriodEnd,
      expiresAt,
      graceUntil: evt.graceUntil,
      // Enumerated so MERGE persistence can't keep a stale verdict (see the
      // rc literal above); the writeFromEvent verdict overwrites when it runs.
      noFreeTrial: undefined,
      trialAccessUntil: undefined,
      updatedAt: nowIso,
    };
  }

  private sourceKeyFor(evt: NormalizedSubEvent): SourceKey {
    // Each provider owns its own source slot in the `sources` map — a new
    // provider is a new key, never shoehorned into another's slot.
    return evt.provider;
  }

  /**
   * The ONE sticky-revocation decision, shared by `applyEvent`, `reconcile`, and
   * `expireGraceSource` so the carve-outs can never drift apart again. A stored
   * refunded/disputed source is STICKY: only an explicit provider reversal
   * (dispute won / refund reversed), a fresh payment-level revocation, a
   * genuinely NEW subscription (a different subId), or a `freshPurchase` event
   * (RC INITIAL_PURCHASE / TRANSFER-to — the store took a new charge or moved a
   * live sub, but RC's subId is the product id so it can never differ) may
   * write over it. Anything else — a routine active/renewal webhook, or a bare
   * reconcile-GET that still reads `active` after a payment-level revocation —
   * leaves the source revoked.
   */
  private mayWriteOverRevocation(
    prior: { status?: SubStatus; subId?: string } | undefined,
    evt: {
      status: SubStatus;
      subId?: string;
      reversal?: boolean;
      freshPurchase?: boolean;
    },
  ): boolean {
    const wasRevoked =
      prior?.status === "refunded" || prior?.status === "disputed";
    if (!wasRevoked) return true;
    const isReversal = evt.reversal === true;
    const paymentRevocation =
      evt.status === "refunded" || evt.status === "disputed";
    const newSubscription =
      !!evt.subId && !!prior?.subId && evt.subId !== prior.subId;
    // A fresh store purchase re-grants (never strand a charged user) but —
    // unlike `reversal` — does NOT clear the abuse flag in applyEvent.
    const freshPurchase =
      evt.freshPurchase === true &&
      (evt.status === "active" || evt.status === "trialing");
    return isReversal || paymentRevocation || newSubscription || freshPurchase;
  }

  private async writeFromEvent(
    userId: string,
    evt: NormalizedSubEvent,
    origin: BillingTimelineOrigin = "webhook",
  ): Promise<void> {
    const key = this.sourceKeyFor(evt);
    const source = this.eventToSource(evt);
    const now = Date.now();
    const rec = (await this.subs.get(userId)) ?? {
      tier: "free" as SubTier,
      aiEntitled: false,
    };
    // Anchor the grace window to grace ENTRY: if the source is ALREADY in grace
    // with a deadline, keep it so repeated dunning observations can't roll the
    // 14-day bound forward indefinitely (a genuine grace→active recovery, or a
    // fresh grace entry from a non-grace status, still gets a new window).
    const prior = (rec as SubscriptionRecord).sources?.[key] as
      | {
          status?: SubStatus;
          subId?: string;
          graceUntil?: string;
          noFreeTrial?: boolean;
          trialAccessUntil?: string;
        }
      | undefined;
    if (
      source.status === "grace" &&
      prior?.status === "grace" &&
      prior.graceUntil
    ) {
      (source as { graceUntil?: string }).graceUntil = prior.graceUntil;
    }

    // Carry the trial-window verdict across a same-sub status rewrite (like the
    // grace anchor above): eventToSource rebuilds the source from the event
    // alone, so a trialing→canceled rewrite (auto-renew turned off mid-trial)
    // would drop noFreeTrial/trialAccessUntil and hand a spent identity free
    // access until the trial's end. Explicit — never rely on the DB's MERGE
    // semantics to keep the flags. Scoped to trial-context statuses on BOTH
    // sides so a PAID sub's cancel can never inherit a stale withholding flag;
    // the verdict block below re-derives (and overwrites) whenever it runs.
    const trialCtx = (s?: SubStatus): boolean =>
      s === "trialing" || s === "canceled";
    if (
      trialCtx(source.status) &&
      trialCtx(prior?.status) &&
      !!prior?.subId &&
      prior.subId === (source as { subId?: string }).subId
    ) {
      if (prior.noFreeTrial !== undefined) {
        (source as { noFreeTrial?: boolean }).noFreeTrial = prior.noFreeTrial;
      }
      if (prior.trialAccessUntil !== undefined) {
        (source as { trialAccessUntil?: string }).trialAccessUntil =
          prior.trialAccessUntil;
      }
    }

    // One 7-day trial window per canonical identity — decided BEFORE persist so
    // the source carries the verdict. The FIRST trial activation stamps the
    // window set-once; it is valid until `trialStartedAt + trialDays` regardless
    // of deletes/tombstones (a returning identity within the window resumes the
    // ORIGINAL end — never a fresh 7 days); after the window, no free trial
    // ever (the user can still pay — `noFreeTrial` withholds only the freebie).
    // Runs for `trialing` AND for a `canceled` event still inside an uncharged
    // trial (evt.trialEndsAt set): cancelling auto-renew mid-trial must not
    // skip the verdict, or the withheld/one-window state is lost and the
    // identity's window is never even stamped.
    if (
      evt.status === "trialing" ||
      (evt.status === "canceled" && evt.trialEndsAt)
    ) {
      const email = await this.users.emailById(userId);
      if (!email && !this.trialReuseAllowed) {
        // Fail CLOSED: without the identity we cannot check the one-window
        // ledger, so we must not hand out an unverifiable free trial. Withhold
        // (the user can still pay). Self-heals — a later webhook that resolves the
        // email re-grants the trial if the identity is genuinely eligible.
        (source as { noFreeTrial?: boolean }).noFreeTrial = true;
        (source as { trialAccessUntil?: string }).trialAccessUntil = undefined;
        this.log.warn(
          `Trialing event for ${userId} with UNRESOLVED email: withholding free trial (cannot verify the trial window).`,
        );
      } else if (email) {
        const totalMs =
          ((await this.resolvedBilling()).trialDays ?? 7) * 86_400_000;
        const w = trialWindow(await this.ledger.read(email), {
          totalMs,
          nowMs: now,
        });
        const spent = w.hasHistory && w.remainingMs <= 0;
        if ((w.abuseFlag || spent) && !this.trialReuseAllowed) {
          (source as { noFreeTrial?: boolean }).noFreeTrial = true;
          (source as { trialAccessUntil?: string }).trialAccessUntil =
            undefined;
          this.log.warn(
            `Repeat/exhausted trial for ${userId}: free-trial access withheld until first charge.`,
          );
        } else {
          // The server-owned FREE-access cutoff (a tighter bound than the
          // provider's own trialEndsAt, which is also honored via `expiresAt`):
          // a returning identity resumes its ORIGINAL window end; a first-ever
          // activation opens a fresh full window and stamps it set-once. Under
          // the dev reuse flag, grant the full window and record nothing.
          // Eligible ⇒ explicitly CLEAR any carried/stale withholding flag —
          // the verdict owns both keys whenever it runs (e.g. after an admin
          // trial reset, the old noFreeTrial must not deny the fresh window).
          const until =
            w.hasHistory && w.endsAt && !this.trialReuseAllowed
              ? w.endsAt
              : new Date(now + totalMs).toISOString();
          (source as { trialAccessUntil?: string }).trialAccessUntil = until;
          (source as { noFreeTrial?: boolean }).noFreeTrial = undefined;
          if (!w.hasHistory && !this.trialReuseAllowed) {
            await this.ledger.markTrialStarted({
              identity: email,
              userId,
              customerId: evt.customerId,
              startedAt: new Date(now).toISOString(),
            });
          }
        }
      }
    }

    const merged = {
      ...rec,
      sources: { ...(rec as SubscriptionRecord).sources, [key]: source },
    } as SubscriptionRecord;
    await this.persist(userId, { sources: { [key]: source } }, merged);
    // #131: record the transition AFTER a successful persist, so a failed write
    // never logs a phantom event (a provider retry re-runs writeFromEvent and
    // the composite id dedupes). Strictly best-effort — a timeline write must
    // never break, block, or fail the money path.
    await this.captureTimeline(userId, evt, prior?.status, origin).catch((e) =>
      this.log.warn(
        `timeline capture failed for ${userId} ${evt.eventId}: ${String(e)}`,
      ),
    );
    // A live store sub the entitlement does not reflect (product never attached
    // to the RC entitlement / wrong entitlement id): the store keeps charging a
    // user we just wrote as granting nothing. Only an operator can fix a
    // dashboard misconfig — alert (deduped), never just a provider log line.
    if (evt.unmappedLiveSub) {
      await this.emitUnmappedAlert(userId).catch(() => undefined);
    }
  }

  /** Emit the store_unmapped_sub admin alert, deduped to one per user per 24h
   *  (reconciles re-detect it on every pull; the alert must not fire hourly). */
  private async emitUnmappedAlert(userId: string): Promise<void> {
    const lock = await this.cache
      .tryAcquireLock(`billing:unmappedalert:${userId}`, 24 * 3600)
      .catch(() => "unavailable" as const);
    if (lock !== "acquired") return;
    this.realtime.emitToAdmins?.({
      type: "billing.alert",
      kind: "store_unmapped_sub",
      userId,
      message:
        "This user has a live store subscription that grants NO entitlement — the product is not attached to the entitlement in the RevenueCat dashboard (or the entitlement id is wrong). The store keeps charging them while access stays off. Fix the attachment, then Resync.",
    });
  }

  /**
   * Invalidate the entitlement cache AND bump the epoch generation. Every
   * revocation/grant path goes through here so a concurrent read-populate in
   * `isAiEntitled` can detect it moved and refuse to cache a stale value.
   */
  private async bustEntitlement(userId: string): Promise<void> {
    await this.cache.del(entitlementCacheKey(userId));
    await this.cache
      .incr(entitlementEpochKey(userId), ENTITLEMENT_EPOCH_TTL_SEC)
      .catch(() => undefined);
  }

  /** Recompute derived fields from `merged`, persist the patch, bust, SSE. */
  private async persist(
    userId: string,
    patch: Partial<SubscriptionRecord>,
    merged: SubscriptionRecord,
  ): Promise<void> {
    const now = Date.now();
    await this.subs.upsert(userId, {
      ...patch,
      aiEntitled: this.recEntitled(merged, now),
      tier: this.deriveTier(merged, now),
      managementPlatform: this.deriveMgmt(merged, now),
    });
    await this.bustEntitlement(userId);
    // The user's own client refetches its entitlement…
    this.realtime.emitToUser(userId, { type: "subscription.changed" });
    // …and the admin dashboard refreshes its Subscribers view. persist() is the
    // one choke-point every entitlement change funnels through, so this covers
    // charges, refunds, disputes, comp grants, grace, cancels — all of it.
    this.realtime.emitToAdmins?.({ type: "billing.changed", userId });
    // Duplicate billing (a Dodo web sub AND a store sub live at once, or a
    // multi-store rc source): the server ACCEPTS the state — never strand a
    // charged user — and resolves it automatically where it safely can. A
    // web→store switch is the common auto-resolvable shape, but ONLY once the
    // store sub is a CONFIRMED charging sub (status 'active'): a store sub that
    // is trialing (may not convert), in grace (dunning), canceled (ending),
    // paused, or a withheld repeat-identity trial (grants nothing) must NEVER
    // justify cancelling a paying web sub — that would strand the paying
    // customer. When the store sub is genuinely active, we retire OUR redundant
    // web (Dodo) sub at period end — we control Dodo, and cancelling our own web
    // billing is compliant (we never touch the Apple/Google sub, which we cannot
    // cancel server-side anyway). Access stays continuous via the UNION of
    // sources; the Dodo cancel webhook converges the local source.
    if (this.isDuplicate(merged, now)) {
      const dodo = merged.sources?.dodo as SubSource | undefined;
      // A CONFIRMED, granting store sub — not a trial that may not convert, a
      // dunning/ending/paused sub, or a withheld repeat trial.
      const storeGranting =
        isSourceActive(merged.sources?.rc, now) &&
        merged.sources?.rc?.status === "active";
      if (
        isSourceActive(merged.sources?.dodo, now) &&
        storeGranting &&
        dodo?.subId &&
        !dodo.cancelAtPeriodEnd &&
        this.providers.dodo?.cancel
      ) {
        // Short lock: the period-end cancel is idempotent, deduped so a burst of
        // persists can't hammer Dodo — but 1h, not 24h, so a transient failure
        // retries on the next change rather than being stranded for a day.
        const lock = await this.cache
          .tryAcquireLock(`billing:dupcancel:${userId}`, 3600)
          .catch(() => "unavailable" as const);
        if (lock === "acquired") {
          // A sandbox-allowlisted TESTER's live store sub may be a TEST purchase.
          // In prod, sandbox events are dropped for everyone NOT allowlisted, so
          // a non-tester's live rc source is always a real production grant.
          // Never retire a tester's real web sub off a test store purchase.
          const isTester =
            this.sandboxUserIds.has(userId) ||
            !!(
              await this.resolvedBilling().catch(() => null)
            )?.sandboxUserIds?.includes(userId);
          if (!isTester) {
            try {
              await this.providers.dodo.cancel(
                { userId, customerId: dodo.customerId, subId: dodo.subId },
                "period_end",
              );
              this.log.warn(
                `web→store switch for ${userId}: auto-cancelled the redundant web (Dodo) sub at period end; the store sub now bills.`,
              );
            } catch (e) {
              this.log.error(
                `web→store auto-cancel failed for ${userId} (retries on the next change): ${String(e)}`,
              );
              await this.emitDupAlert(
                userId,
                "A store subscription is active but auto-cancelling this user's redundant web (Dodo) subscription failed. Cancel the web sub at period end to stop the double charge.",
              );
            }
          }
        }
      }
      // Two live STORE subs (family sharing / cross-store race): uncancellable by
      // us — only the user can cancel a store sub — so it ALWAYS needs a human,
      // independent of any web auto-cancel above (never masked by it).
      if (
        isSourceActive(merged.sources?.rc, now) &&
        merged.sources?.rc?.multiStore === true
      ) {
        await this.emitDupAlert(
          userId,
          "This user has two live store subscriptions at once (e.g. family sharing / cross-store). Only the user can cancel a store subscription, in the App Store / Google Play.",
        );
      }
    }
  }

  /**
   * LOCAL drift heal (#131): re-derive tier/aiEntitled from the record's OWN
   * sources and persist ONLY when they disagree with what's stored — the local
   * staleness the roster surfaces between reconcile crons (a lapsed grace
   * window, an expired source whose cached flags were never recomputed), NOT a
   * provider mismatch. Never calls a provider.
   *
   * Money-safe by construction: `summarizeSubscription` treats
   * refunded/disputed/expired/lapsed as inactive, so this can only move stored
   * flags TOWARD the safe derived value — never resurrect a revoked user or
   * re-grant over a sticky revocation (that stays the province of `reconcile` +
   * `mayWriteOverRevocation`).
   *
   * Loop-proof: `persist` writes exactly `deriveTier`/`recEntitled`, which are
   * the SAME derivation `summarizeSubscription` uses here (deriveTier ===
   * summary.effectiveTier; recEntitled === summary.aiEntitledNow), so once
   * healed the next call finds no drift → no write → no SSE. Runs under the same
   * per-user apply lock as a webhook, so a mid-flight event is never clobbered.
   * Returns true when it corrected drift. Best-effort; never throws.
   */
  async reconcileLocal(
    userId: string,
    origin: BillingTimelineOrigin = "reconcile",
  ): Promise<boolean> {
    const lockKey = `billing:apply:${userId}`;
    // Acquire FIRST so the read-modify-write is atomic vs a concurrent webhook.
    // 'held' → an event is mid-flight and authoritative, skip. 'unavailable'
    // (Valkey down) → proceed lock-free; the write is convergent and idempotent.
    const lock = await this.cache
      .tryAcquireLock(lockKey, APPLY_LOCK_TTL_SEC)
      .catch(() => "unavailable" as const);
    if (lock === "held") return false;
    try {
      const rec = await this.subs.get(userId);
      if (!rec) return false;
      const now = Date.now();
      const s = summarizeSubscription(rec, now);
      const drifted =
        s.aiEntitledNow !== rec.aiEntitled ||
        s.effectiveTier !== (rec.tier ?? "free");
      if (!drifted) return false; // the loop-breaker: no write, no SSE
      await this.persist(userId, {}, rec); // re-derives tier/aiEntitled/mgmt, busts, SSE
      const prov: BillingProviderKind =
        s.activeSource ??
        (Object.keys(rec.sources ?? {})[0] as
          | BillingProviderKind
          | undefined) ??
        "comp";
      await this.timeline
        .append({
          id: `local:${userId}:${now}`,
          userId,
          at: new Date(now).toISOString(),
          provider: prov,
          type: "reconciled",
          status: s.displayStatus ?? "expired",
          environment: "production",
          origin,
          note: `local recompute: ${rec.tier ?? "free"}/${rec.aiEntitled} -> ${s.effectiveTier}/${s.aiEntitledNow}`,
        })
        .catch(() => undefined);
      return true;
    } finally {
      if (lock === "acquired")
        await this.cache.del(lockKey).catch(() => undefined);
    }
  }

  /** Append one normalized timeline row for a just-applied transition (#131).
   *  Best-effort, idempotent via the composite id — never throws into the
   *  caller (the write already landed; the log is observability only). */
  private async captureTimeline(
    userId: string,
    evt: NormalizedSubEvent,
    fromStatus: SubStatus | undefined,
    origin: BillingTimelineOrigin,
  ): Promise<void> {
    // A redundant delivery (Dodo's payment.succeeded / generic
    // subscription.updated re-affirming an activation the lifecycle event
    // already recorded) applies to entitlement but must not add a timeline row.
    // EXCEPT a genuine un-cancel: Dodo signals "auto-renew re-enabled"
    // (cancel_at_next_billing_date true→false) as a suppress-flagged
    // subscription.updated with an active snapshot, yet it IS a real transition
    // (canceled → active) that RC logs explicitly (UNCANCELLATION → uncancel).
    // Let that one through so both providers log the un-cancel row; only a true
    // re-affirmation (prior already active/trialing) stays suppressed.
    const isUncancel = evt.status === "active" && fromStatus === "canceled";
    if (evt.timelineSuppress && !isUncancel) return;
    const type = this.timelineTypeFor(evt, fromStatus);
    await this.timeline.append({
      id: this.timelineId(userId, evt, type),
      userId,
      at: new Date().toISOString(),
      provider: evt.provider,
      store: evt.store,
      type,
      status: evt.status,
      fromStatus,
      environment: evt.environment,
      amount: evt.amount,
      currency: evt.currency,
      origin,
    });
  }

  /** The timeline idempotency key. Keyed on the TRANSITION — provider + concept
   *  + status + which subscription + billing period — NOT the per-webhook
   *  eventId. One provider event (a Dodo renewal) fans out into several webhook
   *  deliveries (`subscription.renewed` / `.updated` / `.active` /
   *  `payment.succeeded`), each a distinct globally-unique eventId but all the
   *  SAME normalized transition; keying on eventId logged one renewal three
   *  times. The billing period (`expiresAt` = next_billing_date) is identical
   *  across a cycle's events, so this collapses them into one row, while
   *  DISTINCT cycles (new period), a new sub (`subId`), or a different concept
   *  (renewal vs cancel) each still get their own. Being eventId-independent, a
   *  reconcile of an already-recorded state dedupes against the webhook's row
   *  instead of duplicating — no matter what reconcile eventId the adapter used. */
  private timelineId(
    userId: string,
    evt: NormalizedSubEvent,
    type: BillingTimelineType,
  ): string {
    return `${userId}:${evt.provider}:${type}:${evt.status}:${evt.subId ?? "na"}:${evt.expiresAt ?? "na"}`;
  }

  /** Classify a normalized event for the timeline. Prefer the adapter's own
   *  faithful `timelineType`; else derive from the status transition. */
  private timelineTypeFor(
    evt: NormalizedSubEvent,
    prior: SubStatus | undefined,
  ): BillingTimelineType {
    if (evt.timelineType) return evt.timelineType;
    switch (evt.status) {
      case "refunded":
        return "refund";
      case "disputed":
        return "dispute";
      case "grace":
      case "paused":
        return "grace";
      case "expired":
        return "expire";
      case "canceled":
        return "cancel";
      case "trialing":
        return prior === "trialing" ? "renewal" : "purchase";
      case "active":
        if (evt.reversal) return "uncancel";
        if (evt.freshPurchase) return "purchase";
        if (prior === "canceled") return "uncancel";
        if (
          !prior ||
          prior === "expired" ||
          prior === "refunded" ||
          prior === "disputed"
        )
          return "purchase";
        return "renewal";
      default:
        return "reconciled";
    }
  }

  /** Emit a duplicate-billing admin alert, deduped to one per user per 24h (cache
   *  down → skip, best-effort like all realtime). */
  private async emitDupAlert(userId: string, message: string): Promise<void> {
    const lock = await this.cache
      .tryAcquireLock(`billing:dupalert:${userId}`, 24 * 3600)
      .catch(() => "unavailable" as const);
    if (lock !== "acquired") return;
    this.log.warn(`Duplicate billing for ${userId}: ${message}`);
    this.realtime.emitToAdmins?.({
      type: "billing.alert",
      kind: "duplicate_billing",
      userId,
      message,
    });
  }

  private recEntitled(rec: SubscriptionRecord, now: number): boolean {
    return (
      this.paidSourceEntitled(rec.sources?.dodo, now) ||
      this.paidSourceEntitled(rec.sources?.rc, now) ||
      isSourceActive(rec.sources?.comp, now)
    );
  }

  /**
   * A PAYING source's entitlement. Delegates to the shared `paidSourceGrants`
   * (subscription-summary.ts) so this real gate and `deriveTier`/`activeSubSource`
   * apply the IDENTICAL trial rules — a `trialing` source marked `noFreeTrial`
   * (repeat/abuse identity) grants nothing, and `trialAccessUntil` (the end of
   * the identity's one trial window) cuts free access off once it lapses.
   * Keeping one helper is what prevents the `{tier:trial, aiEntitled:false}`
   * contradiction the specs forbid.
   */
  private paidSourceEntitled(s: SubSource | undefined, now: number): boolean {
    return paidSourceGrants(s, now);
  }

  /**
   * True when the user holds an active PAYING source (Dodo / RevenueCat) — comp
   * is deliberately excluded. The checkout guard keys off THIS rather than
   * `isAiEntitled` for two reasons: (1) a comp/promo user must still be able to
   * start a real paid plan, and (2) it reads the record FRESH (no entitlement
   * cache) so a silent time-based expiry can't wrongly 409 a re-subscription.
   */
  async hasActivePaidSource(userId: string): Promise<boolean> {
    if (!this.paymentsConfigured) return false;
    const rec = await this.subs.get(userId);
    if (!rec) return false;
    const now = Date.now();
    // A PAUSED store sub past its period end grants no access, but it still
    // OWNS billing — a Play pause auto-resumes charging, so letting a second
    // method start meanwhile is the double-billing this guard exists to stop
    // (mirrors entitlementHasActivePaidSource's paused rule client-side).
    return (
      isSourceActive(rec.sources?.dodo, now) ||
      isSourceActive(rec.sources?.rc, now) ||
      rec.sources?.rc?.status === "paused"
    );
  }

  private activeSource(
    rec: SubscriptionRecord,
    now: number,
  ): {
    key: BillingProviderKind;
    source: SubSource;
  } | null {
    // Comp wins (it's a deliberate grant), then a paying source — the shared
    // pure helper is the single source of truth for this precedence.
    return activeSubSource(rec, now);
  }

  private deriveTier(rec: SubscriptionRecord, now: number): SubTier {
    return summarizeSubscription(rec, now).effectiveTier;
  }

  private deriveMgmt(rec: SubscriptionRecord, now: number): ManagementPlatform {
    // Management routes to where the paying sub lives (comp is not manageable).
    if (isSourceActive(rec.sources?.dodo, now)) return "web";
    if (isSourceActive(rec.sources?.rc, now)) return this.rcStorePlatform(rec);
    // A paused store sub past its period end still OWNS billing (the pause can
    // resume charging): route management to its store so the client's
    // exclusivity fallback (manageOn !== 'none' while unentitled) blocks a
    // second billing method with the right affordance.
    if (rec.sources?.rc?.status === "paused") return this.rcStorePlatform(rec);
    return "none";
  }

  /** Categorize an RC `store` string case-INSENSITIVELY. RC reports it UPPERCASE
   *  in webhooks (`APP_STORE` / `PLAY_STORE` / `MAC_APP_STORE`) but lowercase in
   *  the REST subscriber API (`app_store` / …). Folding case here is what keeps a
   *  source last written by a webhook from falling through to `web` — which would
   *  route a store subscriber to the emailed management link instead of their
   *  store's own manage sheet (the reported "email link instead of opening the
   *  store" bug). Also heals already-persisted UPPERCASE values on read, no
   *  migration. (The adapter now normalizes new writes to lowercase too.) */
  private rcStoreCategory(
    store: string | undefined,
  ): "android" | "ios" | "other" {
    const s = (store ?? "").toLowerCase();
    if (s.includes("play")) return "android";
    if (s.includes("app_store") || s.includes("mac")) return "ios";
    return "other";
  }

  /** The store platform an rc source is managed on (RC `store` → platform). */
  private rcStorePlatform(rec: SubscriptionRecord): ManagementPlatform {
    const cat = this.rcStoreCategory(rec.sources?.rc?.store);
    return cat === "other" ? "web" : cat;
  }

  private billingWarning(
    rec: SubscriptionRecord | null,
    now: number,
  ): string | undefined {
    if (!rec) return undefined;
    // Source-aware dunning copy: a Dodo card failure is fixable in OUR portal,
    // but a store billing issue can only be fixed in the store's own payment
    // settings — telling a store subscriber to "update your card" points them
    // at a portal that cannot help.
    if (rec.sources?.dodo?.status === "grace")
      return "Your last payment failed. Update your card to keep Pendi AI.";
    if (rec.sources?.rc?.status === "grace") {
      const cat = this.rcStoreCategory(rec.sources.rc.store);
      const name =
        cat === "android"
          ? "Google Play"
          : cat === "ios"
            ? "App Store"
            : "app store";
      return `There is a payment issue with your ${name} subscription. Update your payment method there to keep Pendi AI.`;
    }
    // Only warn about an end-of-period cancel when Dodo is the source CURRENTLY
    // granting access — a stale expired Dodo `cancelAtPeriodEnd` must not shadow a
    // newer active comp/rc source with a phantom "set to end" notice.
    const active = this.activeSource(rec, now);
    if (
      active?.key === "dodo" &&
      (active.source as SubSource).cancelAtPeriodEnd
    )
      return "Your subscription is set to end. Pendi AI stays available until then.";
    return undefined;
  }

  /** Duplicate billing: a Dodo sub AND a store sub simultaneously active, OR
   *  the LIVE rc source itself carrying reconcile-detected multi-store billing
   *  (more than one live store sub — family sharing / cross-store races). The
   *  live-gate keeps a stale flag on a long-expired source from warning forever. */
  private isDuplicate(rec: SubscriptionRecord | null, now: number): boolean {
    if (!rec) return false;
    if (
      isSourceActive(rec.sources?.dodo, now) &&
      isSourceActive(rec.sources?.rc, now)
    )
      return true;
    return (
      isSourceActive(rec.sources?.rc, now) &&
      rec.sources?.rc?.multiStore === true
    );
  }
}

/** The earlier of two ISO datetimes (either may be absent). */
function earliestIso(
  a: string | undefined,
  b: string | undefined,
): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(a) <= Date.parse(b) ? a : b;
}
