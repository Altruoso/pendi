import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AccessCodeRepository,
  AiUsageRepository,
  BillingConfigRepository,
  BillingEventRepository,
  BillingTombstoneRepository,
  SubscriptionRepository,
  TrialLedgerRepository,
  UserRepository,
} from '@pendi/data';
import {
  type BillingProviderKind,
  BillingConfig,
  type CompSource,
  type DodoSource,
  type EntitlementDTO,
  isSourceActive,
  LimitsConfig,
  type ManagementPlatform,
  type NormalizedSubEvent,
  type PublicBillingConfig,
  type RcSource,
  type SubStatus,
  type SubTier,
  type SubscriptionRecord,
  type TierLimits,
  type UsageSummary,
} from '@pendi/types';
import { CacheService } from '../cache/cache.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  AI_QUOTA_EXCEEDED,
  BILLING_PROVIDERS,
  ENTITLEMENT_TTL_SEC,
  entitlementCacheKey,
  utcDay,
} from './billing.constants';
import type { BillingProviderMap } from './billing-provider';

type SourceKey = 'dodo' | 'rc' | 'comp';

/** Generous / abuse-only defaults, overridable in admin (`config:limits`). */
const DEFAULT_LIMITS: LimitsConfig = {
  free: { tokenBudget: 0, periodDays: 30, burstPerMinute: 0 },
  trial: { tokenBudget: 2_000_000, periodDays: 30, burstPerMinute: 30 },
  paid: { tokenBudget: 10_000_000, periodDays: 30, burstPerMinute: 60 },
  comp: { tokenBudget: null, periodDays: 30, burstPerMinute: 60 },
};

const DEFAULT_BILLING: BillingConfig = {
  plan: 'personal',
  trialDays: 7,
  default: { amount: 1000, currency: 'USD', interval: 'month' },
  regions: {},
  providerRefs: {},
  enabled: true,
};

/**
 * The SINGLE source of truth for entitlement. Owns the `subscription:<userId>`
 * record, the canonical entitlement-update path, and the fail-closed read every
 * AI gate uses. Providers only feed it `NormalizedSubEvent`s; it is the only
 * writer.
 */
@Injectable()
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

  constructor(
    private readonly subs: SubscriptionRepository,
    private readonly events: BillingEventRepository,
    private readonly tombstones: BillingTombstoneRepository,
    private readonly ledger: TrialLedgerRepository,
    private readonly usage: AiUsageRepository,
    private readonly codes: AccessCodeRepository,
    private readonly billingCfg: BillingConfigRepository,
    private readonly users: UserRepository,
    private readonly cache: CacheService,
    private readonly realtime: RealtimeService,
    private readonly config: ConfigService,
    @Inject(BILLING_PROVIDERS)
    private readonly providers: BillingProviderMap,
  ) {
    this.isProd = (this.config.get<string>('NODE_ENV') ?? '') === 'production';
    this.sandboxUserIds = new Set(
      (this.config.get<string>('BILLING_SANDBOX_USER_IDS') ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    );
    // Providers are constructed before this service (it injects the registry),
    // so their `configured` flags are settled here. Comp reports false, so a
    // comp-only deploy is still treated as "payments unconfigured".
    this.paymentsConfigured = Object.values(this.providers).some(
      (p) => p?.configured === true,
    );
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
        'Payments are NOT configured (no Dodo or RevenueCat credentials). ' +
          'Running in OPEN-ACCESS mode: every user has full Pendi AI and NO usage ' +
          'limits are enforced. Set DODO_PAYMENTS_* or REVENUECAT_* to turn on the ' +
          'subscription paywall.',
      );
    }
  }

  /** The entitlement view served while payments are unconfigured — everyone is
   *  fully entitled, with nothing to manage or meter. */
  private openAccessEntitlement(): EntitlementDTO {
    return {
      aiEntitled: true,
      tier: 'comp',
      status: 'active',
      managementPlatform: 'none',
      manageOn: 'none',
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
    if (!this.sandboxAllowed(evt)) {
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

    try {
      // Reconcile-via-GET: the authoritative remote state wins over a possibly
      // stale/out-of-order webhook. A transient reconcile failure THROWS →
      // outer catch releases the claim → 5xx → provider retries.
      let authoritative = evt;
      const provider = this.providers[evt.provider];
      if (provider?.getRemoteState) {
        const remote = await provider.getRemoteState(evt.userId);
        if (remote) {
          authoritative = {
            ...remote,
            eventId: evt.eventId,
            environment: evt.environment,
          };
        }
      }

      await this.writeFromEvent(evt.userId, authoritative);

      // Refund/dispute → flag abuse in the deletion-surviving, email-keyed
      // ledger so `delete → re-signup` with the same identity stays blocked.
      if (
        authoritative.status === 'refunded' ||
        authoritative.status === 'disputed'
      ) {
        const email = await this.users.emailById(evt.userId);
        if (email) await this.ledger.flagAbuse(email);
      }

      // DB is committed above; bust cache AFTER (guards the DEL→GET stale race).
      await this.cache.del(entitlementCacheKey(evt.userId));
      await this.events.commit(evt.eventId);
      this.realtime.emitToUser(evt.userId, { type: 'subscription.changed' });
    } catch (e) {
      await this.events.release(evt.eventId).catch(() => undefined);
      throw e;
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

  private sandboxAllowed(evt: NormalizedSubEvent): boolean {
    if (evt.environment === 'production') return true;
    if (!this.isProd) return true; // dev/staging accept sandbox freely
    return this.sandboxUserIds.has(evt.userId);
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
    if (cached != null) return cached === '1';
    const rec = await this.subs.get(userId);
    const entitled = rec ? this.recEntitled(rec, Date.now()) : false;
    await this.cache.set(key, entitled ? '1' : '0', ENTITLEMENT_TTL_SEC);
    return entitled;
  }

  /** The client's authoritative entitlement view (`GET /subscription`). */
  async getEntitlement(userId: string): Promise<EntitlementDTO> {
    // Open-access: hand the client a fully-entitled view so no upsell/paywall
    // ever renders while payments are switched off.
    if (!this.paymentsConfigured) return this.openAccessEntitlement();
    const rec = await this.subs.get(userId);
    const now = Date.now();
    const tier: SubTier = rec ? this.deriveTier(rec, now) : 'free';
    const active = rec ? this.activeSource(rec, now) : null;
    const mgmt: ManagementPlatform = rec ? this.deriveMgmt(rec, now) : 'none';
    const usage = await this.usageSummary(userId, tier);
    return {
      aiEntitled: rec ? this.recEntitled(rec, now) : false,
      tier,
      status: active?.source.status,
      source: active?.key,
      managementPlatform: mgmt,
      manageOn: mgmt,
      expiresAt: active?.source.expiresAt,
      trialEndsAt: rec?.dodo?.trialEndsAt,
      cancelAtPeriodEnd: rec?.dodo?.cancelAtPeriodEnd,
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
      this.sandboxAllowed(remote) &&
      !(await this.tombstones.isDenied(userId))
    ) {
      await this.writeFromEvent(userId, remote);
      if (remote.status === 'refunded' || remote.status === 'disputed') {
        const email = await this.users.emailById(userId);
        if (email) await this.ledger.flagAbuse(email);
      }
      await this.cache.del(entitlementCacheKey(userId));
      this.realtime.emitToUser(userId, { type: 'subscription.changed' });
    }
    return this.getEntitlement(userId);
  }

  // ── Comp / access codes ─────────────────────────────────────────────────────

  /** Redeem an access code → grant a `comp` entitlement source (no card). */
  async redeemCode(userId: string, rawCode: string): Promise<EntitlementDTO> {
    const code = rawCode.trim();
    const ac = await this.codes.getByCode(code);
    if (!ac || ac.revoked) throw new BadRequestException('Invalid code.');
    if (ac.expiresAt && Date.parse(ac.expiresAt) < Date.now())
      throw new BadRequestException('This code has expired.');
    if (ac.maxRedemptions != null && (ac.redemptions ?? 0) >= ac.maxRedemptions)
      throw new BadRequestException('This code has been fully redeemed.');
    if (ac.kind === 'percent_off')
      throw new BadRequestException(
        'This is a checkout discount, not a free-access code.',
      );

    const expiresAt =
      ac.kind === 'free_days' && ac.value
        ? new Date(Date.now() + ac.value * 86_400_000).toISOString()
        : undefined;
    await this.grantComp(userId, {
      code: ac.code,
      kind: ac.kind === 'free_days' ? 'free_days' : 'free_forever',
      expiresAt,
    });
    if (ac.id) await this.codes.incrementRedemption(ac.id);
    return this.getEntitlement(userId);
  }

  /** Grant a comp source (code redemption + admin grant). */
  async grantComp(
    userId: string,
    opts: {
      code: string;
      kind: 'free_forever' | 'free_days' | 'percent_off';
      expiresAt?: string;
    },
  ): Promise<void> {
    if (await this.tombstones.isDenied(userId))
      throw new BadRequestException('This account is unavailable.');
    const source: CompSource = {
      status: 'active',
      code: opts.code,
      kind: opts.kind,
      expiresAt: opts.expiresAt,
      updatedAt: new Date().toISOString(),
    };
    const rec = await this.subs.get(userId);
    const merged = {
      ...(rec ?? { tier: 'free', aiEntitled: false }),
      comp: source,
    };
    await this.persist(userId, { comp: source }, merged as SubscriptionRecord);
  }

  /** Admin revoke of a comp source → downgrade live. */
  async revokeComp(userId: string): Promise<void> {
    await this.subs.unsetSource(userId, 'comp');
    await this.recompute(userId);
  }

  // ── Cron helpers (grace / comp expiry reconcile) ────────────────────────────

  /** Force a source to `expired` + recompute (grace/comp-expiry crons). */
  async expireSource(userId: string, key: SourceKey): Promise<void> {
    const rec = await this.subs.get(userId);
    const src = rec?.[key];
    if (!rec || !src) return;
    const expired = { ...src, status: 'expired' as SubStatus };
    const merged = { ...rec, [key]: expired };
    await this.persist(
      userId,
      { [key]: expired },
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
    await this.usage.increment(userId, utcDay(Date.now()), tokens);
  }

  /** True when the user is within their tier's rolling token budget. */
  async withinQuota(userId: string, tier: SubTier): Promise<boolean> {
    if (!this.paymentsConfigured) return true;
    const s = await this.usageSummary(userId, tier);
    return !s.exhausted;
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
    const tier: SubTier = rec ? this.deriveTier(rec, now) : 'free';
    const limits = await this.resolvedLimits();

    const burst = this.tierBurstLimit(tier, limits);
    if (burst > 0) {
      const minute = Math.floor(now / 60_000);
      const n = await this.cache.incr(`airate:${userId}:${minute}`, 65);
      if (n > burst) {
        throw new HttpException(
          {
            code: AI_QUOTA_EXCEEDED,
            message:
              'You are sending requests a little too fast — give it a moment.',
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    const summary = await this.usageSummary(userId, tier);
    if (summary.exhausted) {
      throw new HttpException(
        {
          code: AI_QUOTA_EXCEEDED,
          message: 'You have reached your Pendi AI limit for now.',
          usage: summary,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async usageSummary(userId: string, tier: SubTier): Promise<UsageSummary> {
    const limits = await this.resolvedLimits();
    const tl: TierLimits = limits[tier] ?? limits.paid;
    const periodDays = tl.periodDays || 30;
    const sinceDay = utcDay(Date.now() - periodDays * 86_400_000);
    const used = await this.usage.usageSince(userId, sinceDay);
    const budget = tl.tokenBudget;
    const now = new Date();
    const resetsAt = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
    ).toISOString();
    return {
      tokensUsed: used,
      tokenBudget: budget,
      resetsAt,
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

  /** Public price slice for the checkout UI (region resolution is future). */
  async publicBillingConfig(region?: string): Promise<PublicBillingConfig> {
    const cfg = await this.resolvedBilling();
    const price = (region && cfg.regions[region]) || cfg.default;
    // `enabled` gates the client checkout UI — off unless a provider is live.
    return {
      trialDays: cfg.trialDays,
      price,
      enabled: this.paymentsConfigured && cfg.enabled,
    };
  }

  /** Has this identity already consumed its one trial? (checkout eligibility). */
  hasTrialed(email: string): Promise<boolean> {
    return this.ledger.hasConsumed(email);
  }

  /** Refund/dispute abuse flag (checkout / grant gate). */
  hasAbuse(email: string): Promise<boolean> {
    return this.ledger.hasAbuse(email);
  }

  // ── Internals ────────────────────────────────────────────────────────────────

  /** Map a normalized event onto its per-provider source shape. */
  private eventToSource(
    evt: NormalizedSubEvent,
  ): DodoSource | RcSource | CompSource {
    const nowIso = new Date().toISOString();
    const expiresAt =
      evt.expiresAt ??
      evt.currentPeriodEnd ??
      (evt.status === 'trialing' ? evt.trialEndsAt : undefined);
    if (evt.provider === 'rc') {
      return {
        status: evt.status,
        subId: evt.subId,
        store: evt.store,
        expiresAt,
        graceUntil: evt.graceUntil,
        updatedAt: nowIso,
      };
    }
    if (evt.provider === 'comp') {
      return {
        status: evt.status,
        code: evt.subId ?? 'comp',
        kind: 'free_forever',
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
      updatedAt: nowIso,
    };
  }

  private sourceKeyFor(evt: NormalizedSubEvent): SourceKey {
    if (evt.provider === 'rc') return 'rc';
    if (evt.provider === 'comp') return 'comp';
    return 'dodo'; // dodo + future stripe share the dodo-shaped source slot
  }

  private async writeFromEvent(
    userId: string,
    evt: NormalizedSubEvent,
  ): Promise<void> {
    const key = this.sourceKeyFor(evt);
    const source = this.eventToSource(evt);
    const rec = (await this.subs.get(userId)) ?? {
      tier: 'free' as SubTier,
      aiEntitled: false,
    };
    const merged = { ...rec, [key]: source } as SubscriptionRecord;
    await this.persist(userId, { [key]: source }, merged);

    // Trial start writes the (deletion-surviving) ledger — the ONLY place it's
    // written on trial start, so re-signup can't mint a fresh trial.
    if (evt.status === 'trialing') {
      const email = await this.users.emailById(userId);
      if (email)
        await this.ledger.markConsumed({
          identity: email,
          userId,
          customerId: evt.customerId,
        });
    }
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
    await this.cache.del(entitlementCacheKey(userId));
    this.realtime.emitToUser(userId, { type: 'subscription.changed' });
  }

  private recEntitled(rec: SubscriptionRecord, now: number): boolean {
    return (
      isSourceActive(rec.dodo, now) ||
      isSourceActive(rec.rc, now) ||
      isSourceActive(rec.comp, now)
    );
  }

  private activeSource(
    rec: SubscriptionRecord,
    now: number,
  ): {
    key: 'dodo' | 'rc' | 'comp';
    source: DodoSource | RcSource | CompSource;
  } | null {
    // Comp wins (it's a deliberate grant), then a paying source.
    if (isSourceActive(rec.comp, now) && rec.comp)
      return { key: 'comp', source: rec.comp };
    if (isSourceActive(rec.dodo, now) && rec.dodo)
      return { key: 'dodo', source: rec.dodo };
    if (isSourceActive(rec.rc, now) && rec.rc)
      return { key: 'rc', source: rec.rc };
    return null;
  }

  private deriveTier(rec: SubscriptionRecord, now: number): SubTier {
    const active = this.activeSource(rec, now);
    if (!active) return 'free';
    if (active.key === 'comp') return 'comp';
    return active.source.status === 'trialing' ? 'trial' : 'paid';
  }

  private deriveMgmt(rec: SubscriptionRecord, now: number): ManagementPlatform {
    // Management routes to where the paying sub lives (comp is not manageable).
    if (isSourceActive(rec.dodo, now)) return 'web';
    if (isSourceActive(rec.rc, now)) {
      const store = rec.rc?.store ?? '';
      if (store.includes('play')) return 'android';
      if (store.includes('app_store') || store.includes('mac')) return 'ios';
      return 'web';
    }
    return 'none';
  }

  private billingWarning(
    rec: SubscriptionRecord | null,
    now: number,
  ): string | undefined {
    if (!rec) return undefined;
    const grace =
      (rec.dodo?.status === 'grace' && rec.dodo) ||
      (rec.rc?.status === 'grace' && rec.rc);
    if (grace)
      return 'Your last payment failed. Update your card to keep Pendi AI.';
    if (rec.dodo?.cancelAtPeriodEnd)
      return 'Your subscription is set to end. Pendi AI stays available until then.';
    return undefined;
  }

  /** True when both a Dodo sub and a store sub are simultaneously active. */
  private isDuplicate(rec: SubscriptionRecord | null, now: number): boolean {
    if (!rec) return false;
    return isSourceActive(rec.dodo, now) && isSourceActive(rec.rc, now);
  }
}
