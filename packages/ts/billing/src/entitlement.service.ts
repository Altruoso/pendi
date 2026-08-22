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
 * The ENFORCEMENT defaults, applied whenever `config:limits` is unset or
 * partial. Exported so the admin console's Limits editor prefills from the same
 * numbers: a no-edit Save must not persist permissive nulls and switch the
 * quota gate off for everyone.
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
 * Comfortably longer than one event's in-lock work, so a slow-but-alive handler
 * cannot lose its lock mid-flight and re-open the race, yet short enough that a
 * CRASHED handler frees the user quickly. The eventId claim is the per-event
 * dedupe; this is the per-USER critical section on top of it.
 */
const APPLY_LOCK_TTL_SEC = 90;

/** Short, because it bounds how long an admin's limits edit takes to land. */
const LIMITS_CACHE_TTL_SEC = 30;
const LIMITS_CACHE_KEY = "billing:limits";

/**
 * The SINGLE source of truth for entitlement — docs/BILLING.md. It owns the
 * `subscription:<userId>` record and is its ONLY writer; providers only feed it
 * `NormalizedSubEvent`s.
 */
export class EntitlementService implements OnApplicationBootstrap {
  private readonly log = new Logger(EntitlementService.name);
  private readonly isProd: boolean;
  private readonly sandboxUserIds: Set<string>;
  /**
   * True once ANY payment provider has credentials — comp never counts. When
   * FALSE the whole paywall goes inert: every user entitled, no limits enforced,
   * checkout hidden, so a self-hoster runs the full product without billing.
   */
  private readonly paymentsConfigured: boolean;
  /**
   * Dev-only: a repeat trial is granted the FULL window again and NOT recorded.
   * HARD-guarded to non-prod — a prod env typo must never switch the trial-abuse
   * gate off for real users.
   */
  private readonly trialReuseAllowed: boolean;
  /**
   * Env seeds, keyed by the axis each consumer queries — a provider for the web
   * checkout, a PLATFORM for the store IAP. The admin config overrides them; an
   * empty admin field falls back here and "reset" restores it.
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
    // #131. Injected LAST, and every construction site must pass it in this
    // position: a transposed list type-checks and breaks money paths at runtime.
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
    // Comp reports false, so a comp-only deploy is still "payments
    // unconfigured".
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

  /** For the admin pricing editor's fallback display and per-field "reset". The
   *  LIVE value is `admin override || this`, resolved where each is consumed. */
  productIdEnvDefaults(): { dodo?: string; ios?: string; android?: string } {
    return { ...this.envProductIds };
  }

  /** Admin override wins over the env seed. Resolved at checkout time, so an
   *  admin change lands without a redeploy. */
  async resolveDodoProductId(): Promise<string | undefined> {
    const cfg = await this.resolvedBilling();
    return cfg.providerRefs?.dodo?.productId?.trim() || this.envProductIds.dodo;
  }

  /** False on a deploy with no billing keys — open-access mode. */
  get billingActive(): boolean {
    return this.paymentsConfigured;
  }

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

  /** Everyone fully entitled, with nothing to manage or meter. */
  private openAccessEntitlement(): EntitlementDTO {
    return {
      aiEntitled: true,
      tier: "comp",
      status: "active",
      managementPlatform: "none",
      manageOn: "none",
    };
  }

  /**
   * The ONE path every provider event travels: env-isolate → deny-list →
   * two-phase CLAIM → reconcile-via-GET → write + recompute + commit → bust
   * cache → COMMIT → SSE. Any mid-path failure releases the claim and rethrows,
   * so the controller 5xxs and the provider retries — never gate-first.
   */
  async applyEvent(evt: NormalizedSubEvent): Promise<void> {
    // Prod grants only from production events, or an allowlisted QA user —
    // otherwise a replayed sandbox receipt would grant.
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

    // The "one subscription per user" backstop is a read-modify-write, so two
    // racing events for the same user would both read an empty prior and both
    // write, orphaning a live sub. The loser here releases its claim and
    // 5xx-retries, by which time the first's subId is stored.
    const lockKey = `billing:apply:${evt.userId}`;
    let locked = false;

    try {
      // INSIDE the try, so a blip during acquisition still releases the eventId
      // claim — a claimed-but-unprocessed event is dropped as a dup on retry.
      const lock = await this.cache.tryAcquireLock(lockKey, APPLY_LOCK_TTL_SEC);
      if (lock === "held") {
        // Throw so the provider retries; by then the in-flight write has landed.
        throw new Error(
          `Billing event ${evt.eventId} for ${evt.userId} contended; retry.`,
        );
      }
      // 'unavailable' (cache outage) → process WITHOUT the lock. Fail OPEN, or
      // an outage strands billing events until the provider stops retrying; the
      // eventId claim still dedupes, only the per-user race guard is lost.
      locked = lock === "acquired";
      if (lock === "unavailable") {
        this.log.warn(
          `Apply lock unavailable for ${evt.userId}; processing lock-free.`,
        );
      }

      // Reconcile-via-GET: the authoritative remote state normally wins over a
      // possibly stale webhook. TWO carve-outs stop that undoing a revocation:
      //  1. A refund/dispute is a PAYMENT-level revocation the subscription GET
      //     does NOT reflect (the sub still reads `active`), so the EVENT is
      //     authoritative — never reconcile it back to active.
      //  2. A source STORED as refunded/disputed is STICKY. Only an explicit
      //     reversal, a genuinely NEW subscription, or a fresh revocation moves
      //     it off that state — see {@link mayWriteOverRevocation}.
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
        // Leave the revoked source untouched, but mark the event processed so
        // the provider's retries do not reprocess it.
        this.log.warn(
          `Sticky revocation: ignoring ${evt.status} event ${evt.eventId} for ${evt.userId} (source is ${priorStatus}).`,
        );
        // A dropped LIVE store event means the store may still be CHARGING a user
        // we keep revoked, and a store sub cannot be cancelled server-side — so an
        // operator has to see this, not just a log line.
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

      // One subscription per user. The record anchors on ONE canonical subId,
      // and an event for a DIFFERENT subId skips reconcile and writes straight
      // through, which needs care in two ways:
      //   1. A TERMINAL event for a sub that ISN'T the current one is about an
      //      OLD, superseded subscription — writing it clobbers the live sub and
      //      wrongly revokes the user. Ignore it.
      //   2. An active/trialing NEW sub while the CURRENT one is still healthy
      //      is a DUPLICATE. Confirm the current sub really is live at the
      //      provider, then cancel the NEWCOMER so nobody is billed twice.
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
          // Reads the STORED subId, so only a provider-confirmed live current
          // sub counts as a duplicate — a stale "active" in our own record must
          // never cancel a genuine re-subscription.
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
          // Not really alive → a legitimate re-subscription; fall through.
        } else if (
          priorStatus === "grace" &&
          healthy(evt.status) &&
          priorSubId &&
          provider?.cancel
        ) {
          // The current sub is DUNNING and a fresh working one arrived, so the
          // directions swap: adopt the newcomer and cancel the OLD failing sub,
          // whose later dunning RECOVERY would otherwise settle a second charge.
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
      // No reconcile-via-GET for a NEW subscription: the GET pulls the STORED
      // (old) subId, so it would clobber the new activation with the prior sub.
      // The event is authoritative until its subId is stored.
      if (!paymentRevocation && !newSubscription && provider?.getRemoteState) {
        const remote = await provider.getRemoteState(evt.userId);
        if (remote) {
          // The GET is authoritative for STATE but carries no webhook type, so
          // it can classify neither the timeline row nor the charge amount. When
          // the reconciled state MATCHES what the webhook reported, keep the
          // event's own classification, amount and suppression flag; a MISMATCH
          // means the user changed something in between, so drop the stale class
          // and let the heuristic re-derive from `remote`.
          const sameTransition = remote.status === evt.status;
          // Remote-lag carve-out. A cancellation webhook can beat the
          // provider's own subscriber GET, which reads active for a few seconds
          // more — so here the EVENT is the fresher fact and reconcile-wins is
          // inverted. Scoped to: same (or unknown) sub, remote still healthy,
          // event says canceled. The asymmetry is the reason: a mistakenly
          // honoured cancel self-heals on the next renewal or reconcile, where a
          // swallowed one is invisible until expiry.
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
                // Keep the trial signal so `writeFromEvent` still runs the
                // one-window verdict on a mid-trial cancel.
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

      // A chargeback flags abuse in the deletion-surviving, email-keyed ledger,
      // so delete→re-signup with the same identity stays flagged. A plain REFUND
      // never flags — support refunds are routine, and flagging is an EXPLICIT
      // admin decision. Only a reversal (dispute won) clears it.
      if (authoritative.status === "disputed") {
        const email = await this.users.emailById(evt.userId);
        if (email) await this.ledger.flagAbuse(email);
      } else if (isReversal && wasRevoked) {
        const email = await this.users.emailById(evt.userId);
        if (email) await this.ledger.unflagAbuse(email);
      }

      // Revoking access is not enough — a sticky-revoked sub left running keeps
      // charging a customer with no service. Best-effort and idempotent; the
      // resulting cancelled/expired webhook is dropped by the sticky guard
      // above, so there is no loop. A payment-level event often carries NO subId
      // (it references a payment, not a subscription), hence the fallback.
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

      // AFTER the DB commit, which is what guards the DEL→GET stale race.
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
    // Read at event time, never cached: billing events are rare, and a stale
    // allowlist defeats the point of it being runtime-editable.
    const cfg = await this.resolvedBilling().catch(() => null);
    return !!cfg?.sandboxUserIds?.includes(evt.userId);
  }

  /**
   * The hot path, on every hosted-AI request, through a short-TTL cache.
   * Recomputed against NOW, so a silently-expired trial flips false with no
   * webhook. No record ⇒ Free ⇒ false: fail-closed.
   */
  async isAiEntitled(userId: string): Promise<boolean> {
    if (!this.paymentsConfigured) return true;
    const key = entitlementCacheKey(userId);
    const cached = await this.cache.get(key);
    if (cached != null) return cached === "1";
    // The epoch guards the read-populate: a revocation landing between the DB
    // read and the cache SET bumps it, so the populate is skipped rather than
    // persisting a stale grant for the full TTL.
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

  async getEntitlement(userId: string): Promise<EntitlementDTO> {
    if (!this.paymentsConfigured) return this.openAccessEntitlement();
    const rec = await this.subs.get(userId);
    const now = Date.now();
    const tier: SubTier = rec ? this.deriveTier(rec, now) : "free";
    const active = rec ? this.activeSource(rec, now) : null;
    // A PAUSED store sub past its period end grants no access but still OWNS
    // billing, so the DTO must carry it: the client's exclusivity gate needs to
    // refuse a second billing method without `aiEntitled` being true.
    const pausedRc =
      !active && rec?.sources?.rc?.status === "paused" ? rec.sources?.rc : null;
    const mgmt: ManagementPlatform = rec ? this.deriveMgmt(rec, now) : "none";
    const usage = await this.usageSummary(userId, tier);
    // One trial window per identity: eligible when never trialed, or still
    // inside the window the first activation opened. A returning identity
    // resumes the ORIGINAL window rather than opening a fresh one.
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
      // From the source ACTUALLY granting access, never a fixed provider slot —
      // a lapsed old trial would otherwise leak its date past a live newer
      // source. The earlier of the provider's own end and the server-owned
      // one-window cutoff wins.
      trialEndsAt: active
        ? active.source.status === "trialing"
          ? earliestIso(
              (active.source as { trialEndsAt?: string }).trialEndsAt ??
                active.source.expiresAt,
              (active.source as { trialAccessUntil?: string }).trialAccessUntil,
            )
          : undefined
        : freeWindowEndsAt,
      // A lifecycle fact, not one provider's: any `canceled` status means it,
      // and some providers additionally carry an explicit flag while the status
      // still reads active/trialing.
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
   * Pull-and-apply the authoritative remote state. A pull is idempotent, so it
   * skips the webhook event-id gate — but still honours env-isolation and the
   * deletion deny-list.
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
      // A read-modify-write on the same source a refund webhook touches, so it
      // takes the same per-user lock `applyEvent` holds. `held` → a webhook is
      // mid-flight and authoritative, so skip this idempotent pull.
      const lockKey = `billing:apply:${userId}`;
      let locked = false;
      try {
        const lock = await this.cache.tryAcquireLock(
          lockKey,
          APPLY_LOCK_TTL_SEC,
        );
        if (lock !== "held") {
          locked = lock === "acquired";
          // A bare reconcile-GET can NEVER lift a stored refunded/disputed
          // source — the sub GET still reads active. See
          // {@link mayWriteOverRevocation}.
          const prior = (await this.subs.get(userId))?.sources?.[
            this.sourceKeyFor(remote)
          ] as { status?: SubStatus; subId?: string } | undefined;
          if (this.mayWriteOverRevocation(prior, remote)) {
            await this.writeFromEvent(userId, remote, "reconcile");
            // Chargebacks flag abuse; plain refunds revoke without flagging.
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

    // One conditional UPDATE, claimed BEFORE granting, so two concurrent
    // redeems of a single-use code cannot both over-redeem it.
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
    // AFTER the claim, so the admin's refetch sees the committed count.
    this.realtime.emitToAdmins?.({
      type: "code.redeemed",
      code: ac.code,
      userId,
    });
    return this.getEntitlement(userId);
  }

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

  async revokeComp(userId: string): Promise<void> {
    await this.subs.unsetSource(userId, "comp");
    await this.recompute(userId);
  }

  // The admin actions below are invoked IN-PROCESS by the admin API, and each
  // composes the SAME money-safe primitives the webhook path uses — so the admin
  // API is never a second, divergent writer.

  /**
   * Expires every entitlement source, so access stops immediately. Does NOT
   * touch the provider — billing continues and a reconcile reverses this. Use
   * {@link adminCancel} to also stop future charges.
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
   * Cancel the paying subscription(s) at the provider. `immediate` also expires
   * the local source; `period_end` leaves access until the provider's own cancel
   * webhook expires it.
   *
   * **A STORE sub cannot be cancelled server-side** — only the user can, in the
   * store — which splits the outcome in two:
   *  - a TRUE DUPLICATE (a web sub cancelled here, a live store sub remaining)
   *    RETURNS normally and raises a `store_sub_remains` alert. It is a partial
   *    success, and throwing after mutating the provider would keep the
   *    mutation out of the admin caller's audit log.
   *  - a STORE-ONLY sub throws in BOTH modes, with a machine-readable
   *    `STORE_CANCEL_UNAVAILABLE` the admin UI tells apart from a real failure.
   *    `immediate` still cuts LOCAL access first.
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
   * Refund the latest web charge — `amount` is in MINOR units — and
   * optimistically expire the local source. The authoritative revoke lands with
   * the provider's `refund.succeeded` webhook, and this is idempotent with it.
   * A refund NEVER flags abuse; that is {@link adminBlock}. Store refunds are
   * impossible server-side and throw.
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
    // A sticky-revoked sub left running keeps charging a customer who now has
    // no access. Best-effort and idempotent, so a cancel hiccup never fails a
    // refund that already succeeded.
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
    // Optimistic: the webhook does the authoritative sticky revoke, and this
    // only makes it immediate.
    await this.expireSource(userId, "dodo");
    return this.getEntitlement(userId);
  }

  /**
   * Cancel and expire every source, then write the deletion-surviving deny-list
   * tombstone and flag the email in the trial ledger — so a resurrecting
   * webhook, a reconcile, OR a delete→re-signup with the same identity cannot
   * re-grant. Owns the billing side ONLY: the sign-in ban is the admin API's.
   * Reverse with {@link adminUnblock}.
   */
  async adminBlock(
    userId: string,
    _opts?: { reason?: string },
  ): Promise<EntitlementDTO> {
    const rec = await this.subs.get(userId);
    // The block cuts access, but a live STORE sub keeps charging until the user
    // cancels it themselves — a paying-but-blocked customer. An operator has to
    // follow up, so this is an alert and not just a log line.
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
    // Never let a failed cancel abort the block: the deny-list and the expire
    // below still cut off access.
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
    if (rec) {
      for (const key of Object.keys(rec.sources ?? {}) as SourceKey[]) {
        await this.expireSource(userId, key);
      }
    }
    // Survives deletion, and blocks any future entitlement write.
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
    const email = await this.users.emailById(userId).catch(() => null);
    if (email) await this.ledger.flagAbuse(email);
    await this.bustEntitlement(userId);
    this.realtime.emitToUser(userId, { type: "subscription.changed" });
    return this.getEntitlement(userId);
  }

  /**
   * Clear the deny-list tombstone and abuse flag, then reconcile so a still-live
   * provider sub re-grants. Does NOT lift a sign-in ban.
   */
  async adminUnblock(userId: string): Promise<EntitlementDTO> {
    await this.tombstones.clear(userId);
    const email = await this.users.emailById(userId).catch(() => null);
    if (email) await this.ledger.unflagAbuse(email);
    await this.bustEntitlement(userId);
    // EVERY source the block expired. Comp has no remote to reconcile, so a
    // comp-only user would otherwise stay revoked forever.
    for (const k of ["dodo", "rc"] as const) {
      await this.reconcile(userId, k).catch(() => undefined);
    }
    await this.restoreComp(userId).catch(() => undefined);
    return this.getEntitlement(userId);
  }

  /**
   * Comp has no provider to reconcile, so its status is recomputed from the
   * grant itself: `free_forever` is active again, `free_days` only while its
   * `expiresAt` is still ahead. Never grants a comp the user never held.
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

  /**
   * Close a LAPSED grace window — but reconcile-via-GET FIRST, so a dropped
   * recovery webhook cannot false-revoke a payer whose renewal succeeded.
   */
  async expireGraceSource(userId: string, key: SourceKey): Promise<void> {
    const provider = this.providers[key];
    // Under the per-user apply lock, so a refund webhook landing mid-window
    // cannot be clobbered back to active. `held` → retry next tick.
    const lockKey = `billing:apply:${userId}`;
    let locked = false;
    try {
      const lock = await this.cache.tryAcquireLock(lockKey, APPLY_LOCK_TTL_SEC);
      if (lock === "held") return;
      locked = lock === "acquired";

      // "Provider said dead" (null → expire) is NOT "provider unreachable"
      // (throw → retry next tick). Force-expiring on a transient hiccup drops
      // the row out of the self-heal scan set for good.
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
      // `paused` and an open remote GRACE are both written honestly — the store
      // is granting billing-retry access and must not be cut early. Guarded on
      // the prior NOT already being grace: a provider that mints a fresh
      // now+window `graceUntil` on every GET would otherwise have this cron
      // re-select the row hourly, forever.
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
        // The same three guards every other write path applies: sticky
        // revocation, the deletion tombstone, and env isolation.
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

  /** Re-derive, persist, bust and emit — with no source change. */
  async recompute(userId: string): Promise<void> {
    const rec = await this.subs.get(userId);
    if (!rec) return;
    await this.persist(userId, {}, rec);
  }

  async recordTokens(userId: string, tokens: number): Promise<void> {
    if (!this.paymentsConfigured || tokens <= 0) return;
    // The userId-keyed rolling window is the ONLY token accounting: a trial is
    // bounded by TIME, not tokens, so there is no cumulative counter.
    await this.usage.increment(userId, utcDay(Date.now()), tokens);
  }

  /**
   * A start-of-turn snapshot, for the chat loop's mid-turn stop. Null means
   * open-access or an unlimited tier, and the loop never stops early. It exists
   * because the request-start gate sees only usage BEFORE the turn, so one long
   * multi-call turn could overshoot inside itself.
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
   * Throws 429 `AI_QUOTA_EXCEEDED` when over — which the client shows as a warm
   * resets-in-N notice, NEVER an upsell. BYOK and on-device never reach this.
   */
  async enforceRateLimit(userId: string): Promise<void> {
    if (!this.paymentsConfigured) return;
    const rec = await this.subs.get(userId);
    const now = Date.now();
    const tier: SubTier = rec ? this.deriveTier(rec, now) : "free";
    const limits = await this.cachedLimits();

    const burst = this.tierBurstLimit(tier, limits);
    if (burst > 0) {
      const minute = Math.floor(now / 60_000);
      // Fail OPEN on a cache outage: the burst cap is a courtesy throttle, not
      // a correctness gate.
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
    // them from the cache.
    const lim = limits ?? (await this.cachedLimits());
    const tl: TierLimits = lim[tier] ?? lim.paid;
    const periodDays = tl.periodDays || 30;
    const sinceDay = utcDay(Date.now() - periodDays * 86_400_000);
    const used = await this.usage.usageSince(userId, sinceDay);
    const budget = tl.tokenBudget;
    // No `resetsAt`: a rolling window has no dated reset, so the client renders
    // `periodDays` rather than a misleading date.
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

  /** Best-effort: a miss or an outage just reads the DB. */
  private async cachedLimits(): Promise<LimitsConfig> {
    try {
      const raw = await this.cache.get(LIMITS_CACHE_KEY);
      if (raw) return JSON.parse(raw) as LimitsConfig;
    } catch {
      /* miss, parse error or outage — read the DB below */
    }
    const limits = await this.resolvedLimits();
    await this.cache
      .set(LIMITS_CACHE_KEY, JSON.stringify(limits), LIMITS_CACHE_TTL_SEC)
      .catch(() => undefined);
    return limits;
  }

  async publicBillingConfig(region?: string): Promise<PublicBillingConfig> {
    const cfg = await this.resolvedBilling();
    const price = (region && cfg.regions[region]) || cfg.default;
    // Keyed by PLATFORM, so a mobile client asks its own store for the real
    // product rather than branching on a store brand.
    const iosProductId =
      cfg.storeRefs.ios?.productId?.trim() || this.envProductIds.ios;
    const androidProductId =
      cfg.storeRefs.android?.productId?.trim() || this.envProductIds.android;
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

  hasAbuse(email: string): Promise<boolean> {
    return this.ledger.hasAbuse(email);
  }

  private eventToSource(evt: NormalizedSubEvent): SubSource {
    const nowIso = new Date().toISOString();
    const expiresAt =
      evt.expiresAt ??
      evt.currentPeriodEnd ??
      (evt.status === "trialing" ? evt.trialEndsAt : undefined);
    // A PARTIAL event — a payment-level payload, not a subscription snapshot —
    // asserts only a status. The source built here must therefore carry NONE of
    // the explicit-undefined delete markers a full source carries, or the deep
    // MERGE wipes period-end / cancel / trial fields the payload never mentioned
    // and leaves the sub granting forever. The grace window is the one date it
    // owns: set bounded on grace, CLEARED otherwise, since `isSourceActive`
    // reads `graceUntil ?? expiresAt` and a stale one reads as lapsed.
    if (evt.partial) {
      return {
        status: evt.status,
        graceUntil: evt.status === "grace" ? evt.graceUntil : undefined,
        // OMITTED when absent, so the MERGE keeps the stored ids.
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
        multiStore: evt.multiStore,
        // ALWAYS enumerate the trial-verdict keys. Persistence is a deep MERGE,
        // so an omitted key survives forever and a stale `noFreeTrial` would go
        // on denying a re-trial after an admin reset; explicit undefined encodes
        // as NONE and deletes it.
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
    return {
      status: evt.status,
      customerId: evt.customerId,
      subId: evt.subId,
      trialEndsAt: evt.trialEndsAt,
      currentPeriodEnd: evt.currentPeriodEnd,
      cancelAtPeriodEnd: evt.cancelAtPeriodEnd,
      expiresAt,
      graceUntil: evt.graceUntil,
      // Enumerated for the same MERGE reason as the literal above.
      noFreeTrial: undefined,
      trialAccessUntil: undefined,
      updatedAt: nowIso,
    };
  }

  private sourceKeyFor(evt: NormalizedSubEvent): SourceKey {
    // Each provider owns its own slot: a new provider is a new KEY, never
    // shoehorned into another's.
    return evt.provider;
  }

  /**
   * The ONE sticky-revocation decision, shared by `applyEvent`, `reconcile` and
   * `expireGraceSource`. A stored refunded/disputed source may be written over
   * ONLY by an explicit provider reversal, a fresh payment-level revocation, a
   * genuinely NEW subscription, or a `freshPurchase` — the last because a store
   * subId is the product id and so can never differ, even when the store has
   * taken a new charge. Anything else leaves the source revoked.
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
    // Re-grants — never strand a charged user — but, unlike `reversal`, does
    // NOT clear the abuse flag.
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
    // Anchored to grace ENTRY: keeping an existing deadline is what stops
    // repeated dunning observations rolling the bound forward indefinitely.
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

    // `eventToSource` rebuilds the source from the event alone, so a
    // trialing→canceled rewrite would drop the verdict keys and hand a spent
    // identity free access to the trial's end. Carried EXPLICITLY, never left to
    // MERGE semantics, and scoped to trial-context statuses on BOTH sides so a
    // paid sub's cancel can never inherit a stale withholding flag.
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

    // ONE trial window per canonical identity, decided BEFORE persist so the
    // source carries the verdict. The first activation stamps it set-once and it
    // survives deletes and tombstones, so a returning identity resumes the
    // ORIGINAL end rather than getting fresh days; afterwards `noFreeTrial`
    // withholds the freebie only — the user can still pay. It runs for a
    // `canceled` event inside an uncharged trial too, or turning auto-renew off
    // mid-trial would skip the verdict and never stamp the window at all.
    if (
      evt.status === "trialing" ||
      (evt.status === "canceled" && evt.trialEndsAt)
    ) {
      const email = await this.users.emailById(userId);
      if (!email && !this.trialReuseAllowed) {
        // Fail CLOSED: with no identity the one-window ledger cannot be checked,
        // so the freebie is withheld and the user can still pay. Self-heals when
        // a later webhook resolves the email.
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
          // The server-owned free-access cutoff — a tighter bound than the
          // provider's own end, which `expiresAt` still honours. Eligible ⇒
          // explicitly CLEAR any carried withholding flag: the verdict owns both
          // keys whenever it runs, so an admin trial reset is not undone by a
          // stale `noFreeTrial`.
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
    // #131. AFTER a successful persist, so a failed write never logs a phantom
    // event. Strictly best-effort: a timeline write must never fail the money
    // path.
    await this.captureTimeline(userId, evt, prior?.status, origin).catch((e) =>
      this.log.warn(
        `timeline capture failed for ${userId} ${evt.eventId}: ${String(e)}`,
      ),
    );
    // A live store sub the entitlement does not reflect — a dashboard misconfig
    // only an operator can fix, while the store keeps charging a user we just
    // wrote as granting nothing.
    if (evt.unmappedLiveSub) {
      await this.emitUnmappedAlert(userId).catch(() => undefined);
    }
  }

  /** Deduped to one per user per 24h: every reconcile pull re-detects this. */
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
   * Invalidate the cache AND bump the epoch. Every revocation and grant goes
   * through here, so a concurrent read-populate in `isAiEntitled` can see that
   * it moved and refuse to cache a stale value.
   */
  private async bustEntitlement(userId: string): Promise<void> {
    await this.cache.del(entitlementCacheKey(userId));
    await this.cache
      .incr(entitlementEpochKey(userId), ENTITLEMENT_EPOCH_TTL_SEC)
      .catch(() => undefined);
  }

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
    this.realtime.emitToUser(userId, { type: "subscription.changed" });
    // This is the one choke-point every entitlement change funnels through, so
    // the admin dashboard hears about all of them from here.
    this.realtime.emitToAdmins?.({ type: "billing.changed", userId });
    // Duplicate billing is ACCEPTED — never strand a charged user — and
    // auto-resolved only where that is safe. A web→store switch is the common
    // shape, and it requires a CONFIRMED charging store sub: a store sub that is
    // trialing, in grace, canceled, paused, or a withheld repeat trial grants
    // nothing, so cancelling a paying web sub against it would strand the
    // customer. When it is genuinely active, OUR web sub retires at period end —
    // the store sub is not ours to cancel. Access stays continuous through the
    // UNION of sources, and the web cancel webhook converges the local one.
    if (this.isDuplicate(merged, now)) {
      const dodo = merged.sources?.dodo as SubSource | undefined;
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
        // Short on purpose: it dedupes a burst of persists, but a transient
        // failure has to retry on the next change rather than wait a day.
        const lock = await this.cache
          .tryAcquireLock(`billing:dupcancel:${userId}`, 3600)
          .catch(() => "unavailable" as const);
        if (lock === "acquired") {
          // An allowlisted tester's live store sub may be a TEST purchase, and
          // must never retire their real web sub. Everyone else's is real: prod
          // drops sandbox events for anyone not allowlisted.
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
      // Two live STORE subs are uncancellable by us, so this ALWAYS needs a
      // human — independently of the web auto-cancel above, never masked by it.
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
   * LOCAL drift heal (#131). Re-derives from the record's OWN sources and
   * persists only on disagreement — the staleness between reconcile crons, not a
   * provider mismatch. It never calls a provider.
   *
   * Money-safe by construction: `summarizeSubscription` treats every revoked and
   * lapsed status as inactive, so this can only move stored flags TOWARD the
   * safe derived value, never over a sticky revocation.
   *
   * Loop-proof because `persist` writes exactly the derivation read here, so a
   * healed record finds no drift on the next call. Best-effort; never throws.
   */
  async reconcileLocal(
    userId: string,
    origin: BillingTimelineOrigin = "reconcile",
  ): Promise<boolean> {
    const lockKey = `billing:apply:${userId}`;
    // FIRST, so the read-modify-write is atomic against a concurrent webhook.
    // 'held' → an event is mid-flight and authoritative, so skip.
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

  /** #131. Best-effort and idempotent via the composite id; never throws into
   *  the caller, because the money write has already landed. */
  private async captureTimeline(
    userId: string,
    evt: NormalizedSubEvent,
    fromStatus: SubStatus | undefined,
    origin: BillingTimelineOrigin,
  ): Promise<void> {
    // A redundant delivery re-affirming an activation the lifecycle event
    // already recorded applies to entitlement but adds no timeline row — EXCEPT
    // an un-cancel, which one provider signals as exactly such a suppress-
    // flagged update while another logs it explicitly. It IS a real transition,
    // so it goes through and only a true re-affirmation stays suppressed.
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

  /** Keyed on the TRANSITION — provider, concept, status, subscription, billing
   *  period — and NEVER the per-webhook eventId, because one provider event fans
   *  out into several deliveries with distinct eventIds and one normalized
   *  transition. The billing period is identical across a cycle, so a cycle
   *  collapses to one row while a new cycle, a new sub or a different concept
   *  each get their own. Being eventId-independent is also what lets a reconcile
   *  of an already-recorded state dedupe against the webhook's row. */
  private timelineId(
    userId: string,
    evt: NormalizedSubEvent,
    type: BillingTimelineType,
  ): string {
    return `${userId}:${evt.provider}:${type}:${evt.status}:${evt.subId ?? "na"}:${evt.expiresAt ?? "na"}`;
  }

  /** The adapter's own `timelineType` wins; otherwise derive from the status
   *  transition. */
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

  /** Deduped to one per user per 24h. */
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
   * Delegates to the shared `paidSourceGrants` so this real gate and the derived
   * tier apply the IDENTICAL trial rules — one helper is what prevents the
   * `{tier: trial, aiEntitled: false}` contradiction the specs forbid.
   */
  private paidSourceEntitled(s: SubSource | undefined, now: number): boolean {
    return paidSourceGrants(s, now);
  }

  /**
   * Comp is deliberately EXCLUDED, and the record is read fresh past the
   * entitlement cache. The checkout guard keys off this rather than
   * `isAiEntitled` for both reasons: a comp user must still be able to start a
   * real paid plan, and a silent time-based expiry must not 409 a
   * re-subscription.
   */
  async hasActivePaidSource(userId: string): Promise<boolean> {
    if (!this.paymentsConfigured) return false;
    const rec = await this.subs.get(userId);
    if (!rec) return false;
    const now = Date.now();
    // A PAUSED store sub past its period end grants no access but still OWNS
    // billing: the pause auto-resumes charging, so a second method starting
    // meanwhile is exactly the double-billing this guard exists to stop.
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
    return activeSubSource(rec, now);
  }

  private deriveTier(rec: SubscriptionRecord, now: number): SubTier {
    return summarizeSubscription(rec, now).effectiveTier;
  }

  private deriveMgmt(rec: SubscriptionRecord, now: number): ManagementPlatform {
    // Comp is not manageable, so management routes to the paying sub.
    if (isSourceActive(rec.sources?.dodo, now)) return "web";
    if (isSourceActive(rec.sources?.rc, now)) return this.rcStorePlatform(rec);
    // A paused store sub still OWNS billing, so management routes to its store
    // and the client's exclusivity fallback blocks a second billing method with
    // the right affordance.
    if (rec.sources?.rc?.status === "paused") return this.rcStorePlatform(rec);
    return "none";
  }

  /** Case-INSENSITIVE because the provider reports `store` UPPERCASE in its
   *  webhooks and lowercase in its REST API. Without the fold, a source last
   *  written by a webhook falls through to `web` and routes a store subscriber
   *  to the emailed management link instead of their store's own sheet. Folding
   *  on READ also heals already-persisted uppercase values, with no migration. */
  private rcStoreCategory(
    store: string | undefined,
  ): "android" | "ios" | "other" {
    const s = (store ?? "").toLowerCase();
    if (s.includes("play")) return "android";
    if (s.includes("app_store") || s.includes("mac")) return "ios";
    return "other";
  }

  private rcStorePlatform(rec: SubscriptionRecord): ManagementPlatform {
    const cat = this.rcStoreCategory(rec.sources?.rc?.store);
    return cat === "other" ? "web" : cat;
  }

  private billingWarning(
    rec: SubscriptionRecord | null,
    now: number,
  ): string | undefined {
    if (!rec) return undefined;
    // Source-aware: a web card failure is fixable in our own portal, where a
    // store billing issue can only be fixed in the store's payment settings.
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
    // Only when that source is the one CURRENTLY granting access: a stale
    // expired `cancelAtPeriodEnd` must not shadow a newer active source with a
    // phantom "set to end" notice.
    const active = this.activeSource(rec, now);
    if (
      active?.key === "dodo" &&
      (active.source as SubSource).cancelAtPeriodEnd
    )
      return "Your subscription is set to end. Pendi AI stays available until then.";
    return undefined;
  }

  /** A web sub and a store sub active at once, OR one LIVE store source itself
   *  carrying reconcile-detected multi-store billing. Gated on live, so a stale
   *  flag on a long-expired source cannot warn forever. */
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

function earliestIso(
  a: string | undefined,
  b: string | undefined,
): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(a) <= Date.parse(b) ? a : b;
}
