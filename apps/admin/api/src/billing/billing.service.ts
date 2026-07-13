import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import {
  AccessCodeRepository,
  AiUsageRepository,
  BillingAlertRepository,
  BillingConfigRepository,
  BillingTimelineRepository,
  BillingTombstoneRepository,
  SubscriptionRepository,
  TrialLedgerRepository,
  WebhookHealthRepository,
} from '@pendi/data';
import {
  type AccessCode,
  AccessCodeKind,
  BillingConfig,
  type BillingProviderKind,
  isSourceActive,
  LimitsConfig,
  type StorePlatform,
  type SubSource,
  type SubStatus,
  type SubscriptionRecord,
  type SubTier,
  type UserTimelineEntry,
  type UserTimelineView,
} from '@pendi/types';
import {
  type CancelMode,
  DEFAULT_LIMITS,
  EntitlementService,
  type SubscriptionSummary,
  summarizeSubscription,
  trialWindow,
} from '@pendi/billing';
import { AuditService } from '../audit/audit.service';
import { DbService } from '../db/db.service';
import { plainify } from '../db/plain';
import { UsersService } from '../users/users.service';
import type { AdminContext } from '../common/admin-request';
import {
  clampPage,
  clampPageSize,
  runList,
  type ListResult,
} from '../common/query';

const DAY_MS = 86_400_000;
const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const TIERS: SubTier[] = ['free', 'trial', 'paid', 'comp'];
const STATUSES: SubStatus[] = [
  'trialing',
  'active',
  'grace',
  'paused',
  'refunded',
  'disputed',
  'canceled',
  'expired',
];
const SOURCES = ['dodo', 'rc', 'comp'] as const;
/** Providers that deliver webhooks (comp has none; stripe is future). */
const WEBHOOK_PROVIDERS: BillingProviderKind[] = ['rc', 'dodo'];

// Safe fallbacks shown in the editor before anything is configured. The main
// API owns the runtime defaults; these are only what the console displays when
// the `config:billing` / `config:limits` singletons are empty.
const DEFAULT_BILLING: BillingConfig = BillingConfig.parse({
  default: { amount: 1000, currency: 'usd', interval: 'month' },
});
// The Limits editor falls back to (and prefills from) the SAME enforcement
// defaults the product API applies — never the permissive all-null config that
// `LimitsConfig.parse({...})` would yield, which one no-edit Save would persist
// and thereby disable the quota gate for everyone.

/** A code without ambiguous characters (no 0/O/1/I), 10 chars. */
function generateCode(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 10; i++) out += alphabet[randomInt(alphabet.length)];
  return out;
}

export interface UserBillingView {
  user: { id: string; email: string; name: string };
  subscription: SubscriptionRecord | null;
  usage: {
    tier: SubTier;
    status: SubStatus | null;
    aiEntitled: boolean;
    tokenBudget: number | null;
    periodDays: number;
    burstPerMinute: number;
    tokensThisPeriod: number;
    tokensToday: number;
    day: string;
    sinceDay: string;
  };
  flags: {
    trialConsumed: boolean;
    abuse: boolean;
    tombstoned: boolean;
    tombstoneStatus: string | null;
    /** On the runtime sandbox allowlist (config:billing.sandboxUserIds) —
     *  SANDBOX store receipts may grant entitlement in production for this
     *  user (QA / license-tester escape hatch). */
    sandboxTester: boolean;
  };
  /** The identity's ONE free-trial window (one trial per canonical email,
   *  ever), so support can see WHY a trial is or isn't available. Null when
   *  there is no email to key the ledger by. */
  trial: {
    /** Any trial history — the window was opened at some point. */
    used: boolean;
    /** ISO timestamp the window opened (null when never trialed). */
    consumedAt: string | null;
    /** Whether a (new or resumed) free trial would still be granted. */
    eligible: boolean;
  } | null;
}

/**
 * The operator-attention billing dashboard: every condition no automated path
 * can fully resolve, in one derived-at-read view. Nothing here is persisted
 * except `orphaned` (the `billing_alert` rows the webhook path writes when a
 * refund/dispute's user cannot be resolved) — the rest is recomputed from the
 * live subscription/tombstone tables on every GET, so it can never go stale.
 */
export interface BillingAlertsView {
  generatedAt: string;
  /** Two billing methods live at once (web + store), or RC reported more than
   *  one live store subscription. Resolution: cancel the WEB sub at period
   *  end (never strand a charged user; the store sub becomes the one biller). */
  duplicates: Array<{
    userId: string;
    email: string;
    name: string;
    /** Each live source keyed by provider (never per-provider status fields).
     *  `store`/`multiStore` are set only by store sources. */
    sources: Partial<
      Record<
        BillingProviderKind,
        { status: SubStatus | null; store: string | null; multiStore: boolean }
      >
    >;
    /** An active web (Dodo) sub exists, so the one-click web cancel applies. */
    webCancelable: boolean;
    updatedAt: string | null;
  }>;
  /** Tombstoned (blocked / deleted) accounts whose store subscription is still
   *  live — Pendi cannot cancel it; the user must, in the store. */
  storeSubOnBlock: Array<{
    userId: string;
    email: string;
    name: string;
    tombstoneStatus: string;
    rcStatus: SubStatus;
    store: string | null;
    expiresAt: string | null;
  }>;
  /** Deletion cancel-tombstones that stopped making progress — the deleted
   *  user may still be billed until an operator cancels at the provider. */
  stuckTombstones: Array<{
    userId: string;
    status: string;
    provider: string | null;
    attempts: number;
    lastError: string | null;
    hadProviders: BillingProviderKind[];
    createdAt: string | null;
    updatedAt: string | null;
  }>;
  /** Persisted `billing_alert` rows (orphaned revocations: money moved but no
   *  entitlement was revoked). Ack'able — the row keeps its audit trail. */
  orphaned: Array<{
    id: string;
    kind: string;
    provider: string | null;
    eventId: string | null;
    detail: string | null;
    at: string | null;
    acknowledgedAt: string | null;
    acknowledgedBy: string | null;
  }>;
  /** Wiring health — an unset piece here silently breaks store billing. */
  config: {
    rcWebhookAuth: boolean;
    /** Whether each store platform's product id is set (ios/android), keyed by
     *  platform — never a per-store-brand field. */
    storeProductIds: Partial<Record<StorePlatform, boolean>>;
  };
  /** Per-provider webhook delivery health — one entry per provider that
   *  delivers webhooks, keyed by provider id (never per-provider fields), so a
   *  new provider adds a row, not a schema change. `lastWebhookAt` is the ISO of
   *  the most recent RECEIVED webhook (even an ignored TEST) — the primary "is
   *  the delivery pipe alive" signal; `stale` is true when that provider has a
   *  live paid subscription but its webhook has been silent past the window (or
   *  never arrived), i.e. the dashboard webhook is likely mis-configured. */
  webhooks: Array<{
    provider: BillingProviderKind;
    lastWebhookAt: string | null;
    stale: boolean;
  }>;
  /** True when a section's bounded scan hit its LIMIT: the list may be
   *  incomplete (the sets grow monotonically), so the page must say
   *  "showing the first N" instead of implying completeness. */
  truncated: {
    duplicates: boolean;
    storeSubOnBlock: boolean;
    stuckTombstones: boolean;
  };
}

/**
 * Reads/writes the paywall's admin-tunable knobs over the SHARED @pendi/data
 * repositories, so the main API reads the exact same records: pricing
 * (`config:billing`), per-tier token limits (`config:limits`), issued access
 * codes, and a non-invasive per-user support view (subscription + usage
 * rollup — never message content). Every mutation is audit-logged, like the
 * rest of the console.
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly config: BillingConfigRepository,
    private readonly codes: AccessCodeRepository,
    private readonly subs: SubscriptionRepository,
    private readonly usage: AiUsageRepository,
    private readonly trial: TrialLedgerRepository,
    private readonly tombstones: BillingTombstoneRepository,
    private readonly alerts: BillingAlertRepository,
    private readonly webhookHealth: WebhookHealthRepository,
    private readonly timeline: BillingTimelineRepository,
    private readonly audit: AuditService,
    private readonly db: DbService,
    private readonly env: ConfigService,
    // The SHARED entitlement writer, wired in-process (see billingCoreProviders)
    // — comp grants + the subscription actions run through it so the product
    // API's entitlement cache is busted (immediate effect) and SSE fires.
    private readonly entitlement: EntitlementService,
    private readonly users: UsersService,
  ) {}

  // ── Pricing (config:billing) ───────────────────────────────────────────────

  async getBilling(): Promise<BillingConfig> {
    const raw = await this.config.getBilling();
    if (!raw) return DEFAULT_BILLING;
    // A partially-filled record must still resolve to a safe, complete config.
    const merged = { ...raw };
    if (merged.default == null) merged.default = DEFAULT_BILLING.default;
    const parsed = BillingConfig.safeParse(merged);
    return parsed.success ? parsed.data : DEFAULT_BILLING;
  }

  async setBilling(body: unknown, admin: AdminContext): Promise<BillingConfig> {
    const parsed = BillingConfig.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues.map((i) => i.message).join(', ') ||
          'Invalid billing config.',
      );
    }
    const before = await this.getBilling();
    // `updatedAt` is stamped by the repository; don't let a client set it.
    // `sandboxUserIds` is managed EXCLUSIVELY by setSandboxAllowance — strip it
    // here so a pricing save (possibly from a stale tab) can neither wipe the
    // allowlist nor silently re-add a revoked tester; MERGE leaves absent keys
    // untouched.
    const { updatedAt: _drop, sandboxUserIds: _managed, ...data } = parsed.data;
    void _drop;
    void _managed;
    await this.config.setBilling(data);
    const after = await this.getBilling();
    await this.audit.record({
      admin,
      action: 'update',
      entity: 'config',
      recordId: 'config:billing',
      before,
      after,
    });
    return after;
  }

  /** Env-seeded product-id defaults (read-only) for the pricing editor: it shows
   *  these as the fallback and the per-field reset restores them. Sourced from
   *  the shared entitlement writer so the env-default-then-override resolution
   *  lives in ONE place (mirrored by the product API at consumption). */
  productIdDefaults(): { dodo?: string; ios?: string; android?: string } {
    return this.entitlement.productIdEnvDefaults();
  }

  // ── Limits (config:limits) ──────────────────────────────────────────────────

  async getLimits(): Promise<LimitsConfig> {
    const raw = await this.config.getLimits();
    if (!raw) return DEFAULT_LIMITS;
    // Merge each stored tier OVER the enforcement default for that tier, so a tier
    // the admin never touched keeps its real default (e.g. free tokenBudget 0)
    // instead of zod's permissive null. An explicit admin edit still wins. This
    // mirrors the product API's `resolvedLimits()` shallow merge.
    const merged = {
      free: { ...DEFAULT_LIMITS.free, ...((raw.free as object) ?? {}) },
      trial: { ...DEFAULT_LIMITS.trial, ...((raw.trial as object) ?? {}) },
      paid: { ...DEFAULT_LIMITS.paid, ...((raw.paid as object) ?? {}) },
      comp: { ...DEFAULT_LIMITS.comp, ...((raw.comp as object) ?? {}) },
    };
    const parsed = LimitsConfig.safeParse(merged);
    return parsed.success ? parsed.data : DEFAULT_LIMITS;
  }

  async setLimits(body: unknown, admin: AdminContext): Promise<LimitsConfig> {
    const parsed = LimitsConfig.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues.map((i) => i.message).join(', ') ||
          'Invalid limits config.',
      );
    }
    const before = await this.getLimits();
    const { updatedAt: _drop, ...data } = parsed.data;
    void _drop;
    await this.config.setLimits(data);
    const after = await this.getLimits();
    await this.audit.record({
      admin,
      action: 'update',
      entity: 'config',
      recordId: 'config:limits',
      before,
      after,
    });
    return after;
  }

  // ── Access codes ────────────────────────────────────────────────────────────

  listCodes(): Promise<AccessCode[]> {
    return this.codes.list();
  }

  async createCode(
    input: {
      code?: string;
      kind: string;
      value?: number;
      maxRedemptions?: number;
      expiresAt?: string;
      note?: string;
    },
    admin: AdminContext,
  ): Promise<AccessCode> {
    const kind = AccessCodeKind.safeParse(input.kind);
    if (!kind.success) {
      throw new BadRequestException(`Unknown code kind: ${String(input.kind)}`);
    }
    if (kind.data === 'free_days') {
      if (!input.value || input.value <= 0) {
        throw new BadRequestException(
          'A positive number of days is required for a free-days code.',
        );
      }
    }
    if (kind.data === 'percent_off') {
      if (!input.value || input.value < 1 || input.value > 100) {
        throw new BadRequestException('Percent-off must be between 1 and 100.');
      }
    }
    if (
      input.maxRedemptions != null &&
      (!Number.isFinite(input.maxRedemptions) || input.maxRedemptions < 1)
    ) {
      throw new BadRequestException('Max redemptions must be at least 1.');
    }
    let expiresAt: string | undefined;
    if (input.expiresAt) {
      const t = Date.parse(input.expiresAt);
      if (Number.isNaN(t))
        throw new BadRequestException('Invalid expiry date.');
      expiresAt = new Date(t).toISOString();
    }

    const code = (input.code?.trim() || generateCode()).toUpperCase();
    const existing = await this.codes.getByCode(code);
    if (existing) {
      throw new BadRequestException(`Code "${code}" already exists.`);
    }

    const created = await this.codes.createCode({
      code,
      kind: kind.data,
      value: kind.data === 'free_forever' ? undefined : input.value,
      maxRedemptions: input.maxRedemptions,
      redemptions: 0,
      expiresAt,
      note: input.note?.trim() || undefined,
      revoked: false,
      createdBy: admin.email,
    });

    await this.audit.record({
      admin,
      action: 'create',
      entity: 'access_code',
      recordId: `access_code:${created.id ?? code}`,
      before: null,
      after: created,
    });
    return created;
  }

  async revokeCode(id: string, admin: AdminContext): Promise<AccessCode> {
    const before = (await this.codes.list()).find((c) => c.id === id);
    if (!before) throw new NotFoundException('Access code not found.');
    await this.codes.revoke(id);
    const after = { ...before, revoked: true };
    await this.audit.record({
      admin,
      action: 'update',
      entity: 'access_code',
      recordId: `access_code:${id}`,
      before,
      after,
    });
    return after;
  }

  // ── Subscriber roster (read-only) ───────────────────────────────────────────

  /** Paginated roster over all subscription records, filterable by tier /
   *  status / source, searchable by the holder's email/name/exact id. Rows
   *  carry a point-in-time summary + a `drift` flag when the stored
   *  tier/aiEntitled disagree with it (records go stale between reconcile
   *  crons — surfaced, never written back from here).
   *
   *  `flag=duplicate` narrows to accounts carrying BOTH billing methods, then
   *  post-filters the page to rows where both are live right now (SurrealQL
   *  can't evaluate the status/expiry semantics, so `total` counts the
   *  both-present candidates while the page shows only true duplicates). */
  async listSubscriptions(query: {
    page?: string;
    pageSize?: string;
    q?: string;
    tier?: string;
    status?: string;
    source?: string;
    flag?: string;
    sort?: string;
    dir?: string;
  }): Promise<ListResult & { sortable: string[] }> {
    const db = this.db.getDb();
    const page = clampPage(query.page);
    const pageSize = clampPageSize(query.pageSize);
    const clauses: string[] = [];
    const vars: Record<string, unknown> = {};

    if (query.tier && TIERS.includes(query.tier as SubTier)) {
      clauses.push('tier = $tier');
      vars.tier = query.tier;
    }
    if (query.status && STATUSES.includes(query.status as SubStatus)) {
      clauses.push(
        '(sources.dodo.status = $st OR sources.rc.status = $st OR sources.comp.status = $st)',
      );
      vars.st = query.status;
    }
    if (SOURCES.includes(query.source as (typeof SOURCES)[number])) {
      // Interpolated from the allowlist above, never from user input.
      clauses.push(`sources.${query.source} != NONE`);
    }
    const duplicateFlag = query.flag === 'duplicate';
    if (duplicateFlag) {
      clauses.push('(sources.dodo != NONE AND sources.rc != NONE)');
    }
    if (query.q) {
      const qraw = query.q.trim();
      const [uids] = await db.query<[string[]]>(
        `SELECT VALUE meta::id(id) FROM user
           WHERE string::contains(string::lowercase(email), $q)
              OR string::contains(string::lowercase(name), $q)
              OR meta::id(id) = $qraw
           LIMIT 500;`,
        { q: qraw.toLowerCase(), qraw },
      );
      vars.uids = (uids ?? []).map(String);
      clauses.push('meta::id(id) IN $uids');
    }

    const sortField = ['updatedAt', 'tier'].includes(query.sort ?? '')
      ? query.sort!
      : 'updatedAt';
    const dir = query.dir === 'asc' ? 'ASC' : 'DESC';

    const base = await runList<Record<string, unknown>>(db, {
      table: 'subscription',
      select: '*, meta::id(id) AS _key',
      where: clauses.join(' AND '),
      orderBy: `${sortField} ${dir}`,
      vars,
      page,
      pageSize,
    });

    const now = Date.now();
    if (duplicateFlag) {
      // Both methods must be LIVE, not merely present (a lapsed store source
      // next to an active web one is history, not duplicate billing).
      base.rows = base.rows.filter((r) => {
        const rec = r as unknown as SubscriptionRecord;
        return (
          isSourceActive(rec.sources?.dodo, now) &&
          isSourceActive(rec.sources?.rc, now)
        );
      });
    }

    const ids = base.rows.map((r) => String(r._key));
    const resolved = await this.users.resolve(ids);
    base.rows = await Promise.all(
      base.rows.map(async (r) => {
        const id = String(r._key);
        const summary: SubscriptionSummary = summarizeSubscription(
          r as unknown as SubscriptionRecord,
          now,
        );
        let aiEntitled = Boolean(r.aiEntitled);
        let tier = (r.tier as SubTier) ?? 'free';
        let drift =
          summary.aiEntitledNow !== aiEntitled ||
          summary.effectiveTier !== tier;
        if (drift) {
          // Auto-heal local staleness on read so the roster always shows fresh
          // state ("if it drifted, just reconcile"). LOCAL recompute only, no
          // provider call, bounded to this page and guarded by drift, so a
          // steady-state page does zero writes. The per-user provider Resync
          // stays for deep missed-webhook drift.
          const healed = await this.entitlement
            .reconcileLocal(id, 'reconcile')
            .catch(() => false);
          if (healed) {
            aiEntitled = summary.aiEntitledNow;
            tier = summary.effectiveTier;
            drift = false;
          }
        }
        return {
          ...r,
          id,
          aiEntitled,
          tier,
          holder: resolved[id] ?? { email: '', name: '' },
          summary,
          drift,
        };
      }),
    );
    return { ...base, sortable: ['updatedAt', 'tier'] };
  }

  /** Instance-wide token metering: per-day series + top consumers. */
  async usageOverview(
    daysRaw?: string,
    topRaw?: string,
  ): Promise<{
    days: number;
    sinceDay: string;
    totalTokens: number;
    daily: Array<{ day: string; tokens: number }>;
    topUsers: Array<{
      user: string;
      tokens: number;
      email: string;
      name: string;
    }>;
  }> {
    const days = Math.min(Math.max(Math.floor(Number(daysRaw) || 30), 1), 365);
    const top = Math.min(Math.max(Math.floor(Number(topRaw) || 20), 1), 100);
    const sinceDay = utcDay(Date.now() - (days - 1) * DAY_MS);
    const [daily, byUser] = await Promise.all([
      this.usage.globalDaily(sinceDay),
      this.usage.sumByUserSince(sinceDay),
    ]);
    const topUsers = byUser.sort((a, b) => b.tokens - a.tokens).slice(0, top);
    const resolved = await this.users.resolve(topUsers.map((t) => t.user));
    return {
      days,
      sinceDay,
      totalTokens: daily.reduce((sum, d) => sum + d.tokens, 0),
      daily,
      topUsers: topUsers.map((t) => ({
        ...t,
        email: resolved[t.user]?.email ?? '',
        name: resolved[t.user]?.name ?? '',
      })),
    };
  }

  // ── Operator-attention alerts ───────────────────────────────────────────────

  /**
   * Everything that needs a human: duplicate billing, store subs still charging
   * blocked accounts, stuck deletion cancels, orphaned revocations, and unset
   * wiring. Derived at read time (except the persisted `billing_alert` rows) so
   * the view is always current — see {@link BillingAlertsView}.
   */
  async billingAlerts(): Promise<BillingAlertsView> {
    const db = this.db.getDb();
    const now = Date.now();
    const cutoff = new Date(now - DAY_MS).toISOString();

    // Every scan below is bounded AND deterministically ordered (updatedAt
    // DESC): both underlying sets grow monotonically (expired sources are kept
    // on the record; tombstones are a permanent deny-list), so once a table
    // outgrows its LIMIT an unordered scan returns an arbitrary subset and
    // real live alerts silently vanish while the overview's unbounded counts
    // still see them. Recency-ordering biases truncation toward live records,
    // and each section reports `truncated` so the page never implies
    // completeness.

    // 1) Duplicate billing: both sources present (or RC flagged multi-store),
    //    then a JS isSourceActive filter — SurrealQL can't evaluate the
    //    status/expiry semantics, so the WHERE only narrows the candidates.
    const [dupRaw] = await db.query<[Record<string, unknown>[]]>(
      `SELECT *, meta::id(id) AS _key FROM subscription
         WHERE (sources.dodo != NONE AND sources.rc != NONE) OR sources.rc.multiStore = true
         ORDER BY updatedAt DESC LIMIT 500;`,
    );
    const dupRows = ((plainify(dupRaw ?? []) as Record<string, unknown>[]) ??
      []) as Array<SubscriptionRecord & { _key: string }>;
    const dupLive = dupRows.filter((r) => {
      const dodoActive = isSourceActive(r.sources?.dodo, now);
      const rcActive = isSourceActive(r.sources?.rc, now);
      return (
        (dodoActive && rcActive) || (!!r.sources?.rc?.multiStore && rcActive)
      );
    });

    // 2) Store sub on a blocked/deleted account: live rc × tombstones, joined
    //    FROM the subscription side (bounded at 500 by construction — feeding
    //    up to 1000 tombstone ids into a 500-row subscription query silently
    //    dropped rows). Only accounts whose subscription row still exists can
    //    show here (a purge erases the record) — fully-deleted stragglers
    //    surface via the tombstone queue below instead.
    const [rcSubRaw] = await db.query<[Record<string, unknown>[]]>(
      `SELECT *, meta::id(id) AS _key FROM subscription
         WHERE sources.rc != NONE ORDER BY updatedAt DESC LIMIT 500;`,
    );
    const rcSubRows = ((plainify(rcSubRaw ?? []) as Record<
      string,
      unknown
    >[]) ?? []) as Array<SubscriptionRecord & { _key: string }>;
    const rcLiveRows = rcSubRows.filter((r) =>
      isSourceActive(r.sources?.rc, now),
    );
    let storeSubOnBlock: BillingAlertsView['storeSubOnBlock'] = [];
    if (rcLiveRows.length > 0) {
      const [tombForRaw] = await db.query<[Record<string, unknown>[]]>(
        `SELECT status, meta::id(id) AS _key FROM billing_cancel_tombstone
           WHERE meta::id(id) IN $uids;`,
        { uids: rcLiveRows.map((r) => String(r._key)) },
      );
      const tombByUser = new Map(
        (
          ((plainify(tombForRaw ?? []) as Record<string, unknown>[]) ??
            []) as Array<{ _key: string; status?: string }>
        ).map((t) => [String(t._key), t]),
      );
      storeSubOnBlock = rcLiveRows.flatMap((r) => {
        const tomb = tombByUser.get(String(r._key));
        const rc = r.sources?.rc;
        if (!tomb || !rc) return [];
        return [
          {
            userId: String(r._key),
            email: '',
            name: '',
            tombstoneStatus: tomb.status ?? '',
            rcStatus: rc.status,
            store: rc.store ?? null,
            expiresAt: rc.graceUntil ?? rc.expiresAt ?? null,
          },
        ];
      });
    }

    // 3) Stuck tombstones: not terminal ('cancelled'/'rc_deleted' are done) and
    //    no longer making progress — retries exhausted ('abandoned'), attempts
    //    piling up, or simply sitting unfinished for over a day. The STUCK
    //    predicate lives in the query (like the overview's count does), so the
    //    LIMIT bounds the stuck set itself — a blind 1000-row scan let stuck
    //    rows past the window vanish while the overview still counted them.
    const [stuckRaw] = await db.query<[Record<string, unknown>[]]>(
      `SELECT *, meta::id(id) AS _key FROM billing_cancel_tombstone
         WHERE status NOT IN ['cancelled','rc_deleted']
           AND (status = 'abandoned' OR attempts >= 3 OR createdAt < $cutoff)
         ORDER BY updatedAt DESC LIMIT 1000;`,
      { cutoff },
    );
    const stuckRows = ((plainify(stuckRaw ?? []) as Record<
      string,
      unknown
    >[]) ?? []) as Array<{
      _key: string;
      status?: string;
      provider?: string;
      attempts?: number;
      lastError?: string;
      hadSources?: BillingProviderKind[];
      createdAt?: string;
      updatedAt?: string;
    }>;
    const stuckTombstones: BillingAlertsView['stuckTombstones'] = stuckRows.map(
      (t) => ({
        userId: String(t._key),
        status: t.status ?? '',
        provider: t.provider ?? null,
        attempts: t.attempts ?? 0,
        lastError: t.lastError ?? null,
        hadProviders: t.hadSources ?? [],
        createdAt: t.createdAt ?? null,
        updatedAt: t.updatedAt ?? null,
      }),
    );

    // 4) Persisted orphaned-revocation alerts + 5) config health + 6) webhook
    //    heartbeats. The dodo-active scan mirrors the rc one above so the
    //    silence signal is symmetric across providers.
    const [orphanedRows, billing, webhookHealthRows, dodoActiveRaw] =
      await Promise.all([
        this.alerts.list(200),
        this.getBilling(),
        this.webhookHealth.all(),
        db.query<[Record<string, unknown>[]]>(
          `SELECT *, meta::id(id) AS _key FROM subscription
             WHERE sources.dodo != NONE ORDER BY updatedAt DESC LIMIT 500;`,
        ),
      ]);
    const dodoLiveExists = (
      ((plainify(
        (dodoActiveRaw as [Record<string, unknown>[]])[0] ?? [],
      ) as Record<string, unknown>[]) ?? []) as Array<
        SubscriptionRecord & { _key: string }
      >
    ).some((r) => isSourceActive(r.sources?.dodo, now));

    // Heartbeat → per-provider webhook health, built by iterating the providers
    // that deliver webhooks rather than hard-coding a field each (a new provider
    // adds a row, not a schema change). The staleness window comfortably exceeds
    // a monthly renewal cycle, so an active paid sub with NO webhook inside it
    // means the dashboard webhook is broken (the sandbox-delivery incident); a
    // provider with no live subs never alarms.
    const STALE_MS = 32 * DAY_MS;
    const isStale = (last: string | null) =>
      !last || now - Date.parse(last) > STALE_MS;
    const providerHasLiveSub: Partial<Record<BillingProviderKind, boolean>> = {
      rc: rcLiveRows.length > 0,
      dodo: dodoLiveExists,
    };
    const webhooks = WEBHOOK_PROVIDERS.map((provider) => {
      const lastWebhookAt =
        webhookHealthRows.find((h) => h.provider === provider)
          ?.lastReceivedAt ?? null;
      return {
        provider,
        lastWebhookAt,
        stale: !!providerHasLiveSub[provider] && isStale(lastWebhookAt),
      };
    });

    // Resolve holder identities for the user-keyed sections in one round-trip.
    const resolved = await this.users.resolve([
      ...dupLive.map((r) => String(r._key)),
      ...storeSubOnBlock.map((r) => r.userId),
    ]);
    const holderOf = (id: string) => resolved[id] ?? { email: '', name: '' };

    return {
      generatedAt: new Date(now).toISOString(),
      duplicates: dupLive.map((r) => {
        const id = String(r._key);
        const sources: BillingAlertsView['duplicates'][number]['sources'] =
          Object.fromEntries(
            (
              Object.entries(r.sources ?? {}) as Array<
                [BillingProviderKind, SubSource]
              >
            )
              .filter(([, s]) => !!s)
              .map(([k, s]) => [
                k,
                {
                  status: s.status ?? null,
                  store: s.store ?? null,
                  multiStore: !!s.multiStore,
                },
              ]),
          );
        return {
          userId: id,
          email: holderOf(id).email,
          name: holderOf(id).name,
          sources,
          webCancelable: isSourceActive(r.sources?.dodo, now),
          updatedAt: r.updatedAt ?? null,
        };
      }),
      storeSubOnBlock: storeSubOnBlock.map((r) => ({
        ...r,
        email: holderOf(r.userId).email,
        name: holderOf(r.userId).name,
      })),
      stuckTombstones,
      orphaned: orphanedRows.map((a) => ({
        id: String(a.id ?? a.eventId ?? ''),
        kind: a.kind,
        provider: a.provider ?? null,
        eventId: a.eventId ?? null,
        detail: a.detail ?? null,
        at: a.at ?? null,
        acknowledgedAt: a.acknowledgedAt ?? null,
        acknowledgedBy: a.acknowledgedBy ?? null,
      })),
      config: {
        rcWebhookAuth: !!this.env
          .get<string>('REVENUECAT_WEBHOOK_AUTH')
          ?.trim(),
        storeProductIds: {
          ios: !!billing.storeRefs?.ios?.productId?.trim(),
          android: !!billing.storeRefs?.android?.productId?.trim(),
        },
      },
      webhooks,
      truncated: {
        duplicates: dupRows.length >= 500,
        storeSubOnBlock: rcSubRows.length >= 500,
        stuckTombstones: stuckRows.length >= 1000,
      },
    };
  }

  /** Acknowledge a persisted billing alert (set-once) — audit-logged. */
  async ackAlert(id: string, admin: AdminContext): Promise<{ ok: true }> {
    const read = async () => {
      const [rows] = await this.db.getDb().query<[Record<string, unknown>[]]>(
        `SELECT meta::id(id) AS id, kind, provider, eventId, detail, at,
                acknowledgedAt, acknowledgedBy
           FROM type::record('billing_alert', $id);`,
        { id },
      );
      return rows?.[0] ?? null;
    };
    const before = await read();
    if (!before) throw new NotFoundException('No such billing alert.');
    await this.alerts.acknowledge(id, admin.email);
    const after = await read();
    await this.audit.record({
      admin,
      action: 'update',
      entity: 'billing_alert',
      recordId: `billing_alert:${id}`,
      before,
      after,
    });
    return { ok: true };
  }

  // ── Per-user support view (read-only, non-invasive) ─────────────────────────

  /** The read endpoint accepts an email as well as a user id (support agents
   *  usually start from an email); the mutation endpoints keep exact ids. */
  async resolveUserId(idOrEmail: string): Promise<string> {
    const v = idOrEmail.trim();
    if (!v.includes('@')) return v;
    const [rows] = await this.db.getDb().query<[Array<{ id: string }>]>(
      `SELECT meta::id(id) AS id FROM user
           WHERE email = $email OR string::lowercase(email) = $email LIMIT 1;`,
      { email: v.toLowerCase() },
    );
    const id = rows?.[0]?.id;
    if (!id) throw new NotFoundException('No user with that email.');
    return String(id);
  }

  async userBilling(userId: string): Promise<UserBillingView> {
    // Self-heal local staleness before building the panel so support always
    // sees fresh state (no manual Resync for plain drift). LOCAL recompute only,
    // guarded by drift inside reconcileLocal, so a steady-state account is a
    // no-op. Best-effort: never block the view on a heal failure.
    await this.entitlement.reconcileLocal(userId, 'reconcile').catch(() => {});

    const [idRows] = await this.db
      .getDb()
      .query<[Array<{ id: string; email?: string; name?: string }>]>(
        `SELECT meta::id(id) AS id, email, name FROM type::record('user', $uid);`,
        { uid: userId },
      );
    const u = idRows?.[0] ?? null;

    const [sub, limits] = await Promise.all([
      this.subs.get(userId),
      this.getLimits(),
    ]);
    const tier = (sub?.tier ?? 'free') as SubTier;
    const tl = limits[tier];
    const periodDays = tl.periodDays;
    const day = utcDay(Date.now());
    // Inclusive rolling window: today + the previous (periodDays - 1) days.
    const sinceDay = utcDay(Date.now() - Math.max(0, periodDays - 1) * DAY_MS);

    const [tokensThisPeriod, tokensToday, trialRow, billing, tomb] =
      await Promise.all([
        this.usage.usageSince(userId, sinceDay),
        this.usage.getDay(userId, day),
        u?.email ? this.trial.read(u.email) : Promise.resolve(null),
        this.getBilling(),
        this.tombstones.get(userId),
      ]);

    // Fold the trial ledger once into the identity's ONE trial window — it
    // yields the consumed/abuse flags AND whether a free trial is still on the
    // table (a single read replaces the old hasConsumed + hasAbuse pair).
    const totalMs = (billing.trialDays ?? 7) * DAY_MS;
    const window = trialWindow(trialRow, { totalMs, nowMs: Date.now() });
    const trialConsumed = window.hasHistory;
    const abuse = window.abuseFlag;

    const status: SubStatus | null =
      sub?.sources?.dodo?.status ??
      sub?.sources?.rc?.status ??
      sub?.sources?.comp?.status ??
      null;

    return {
      user: {
        id: u?.id ?? userId,
        email: u?.email ?? '',
        name: u?.name ?? '',
      },
      subscription: sub,
      usage: {
        tier,
        status,
        aiEntitled: sub?.aiEntitled ?? false,
        tokenBudget: tl.tokenBudget,
        periodDays,
        burstPerMinute: tl.burstPerMinute,
        tokensThisPeriod,
        tokensToday,
        day,
        sinceDay,
      },
      flags: {
        trialConsumed,
        abuse,
        tombstoned: !!tomb,
        tombstoneStatus: tomb?.status ?? null,
        sandboxTester: !!billing.sandboxUserIds?.includes(userId),
      },
      trial: u?.email
        ? {
            used: window.hasHistory,
            consumedAt: window.startedAt ?? trialRow?.consumedAt ?? null,
            // Returning-within-window stays eligible (resumes the ORIGINAL end).
            eligible:
              !window.abuseFlag &&
              (!window.hasHistory || window.remainingMs > 0),
          }
        : null,
    };
  }

  // ── Per-user timeline (#131) ────────────────────────────────────────────────

  /**
   * A RevenueCat-style normalized history for one user: the append-only
   * `billing_timeline` (provider/engine events, `source:'event'`) MERGED with the
   * `admin_audit` rows for this subscription (`source:'admin'`) into one
   * reverse-chron page. Provider-agnostic — every event carries its `provider`
   * value, nothing is switched on a brand. `before` is an ISO `at` cursor.
   */
  async userTimeline(
    userId: string,
    opts: { limit?: number; before?: string } = {},
  ): Promise<UserTimelineView> {
    const limit = Math.min(Math.max(1, Math.trunc(opts.limit ?? 30)), 100);
    const before = opts.before;

    // Over-fetch limit+1 from EACH source so the merged slice can tell whether an
    // older page remains without a second round-trip.
    const [events, auditRows] = await Promise.all([
      this.timeline.listByUser(userId, { limit: limit + 1, before }),
      this.db
        .getDb()
        .query<[Array<Record<string, unknown>>]>(
          `SELECT meta::id(id) AS id, adminEmail, action, after, at
             FROM admin_audit
            WHERE recordId = $rid ${before ? 'AND at < type::datetime($before)' : ''}
            ORDER BY at DESC LIMIT $lim;`,
          {
            rid: `subscription:${userId}`,
            before: before ?? null,
            lim: limit + 1,
          },
        )
        .then(([rows]) => rows ?? []),
    ]);

    const eventEntries: UserTimelineEntry[] = events.map((e) => ({
      id: e.id ?? `${userId}:${e.at}`,
      at: e.at,
      source: 'event',
      type: e.type,
      provider: e.provider,
      store: e.store,
      status: e.status,
      fromStatus: e.fromStatus,
      environment: e.environment,
      amount: e.amount,
      currency: e.currency,
      origin: e.origin,
      note: e.note,
    }));

    const adminEntries: UserTimelineEntry[] = auditRows.flatMap((raw) => {
      const r = plainify(raw) as {
        id?: string;
        adminEmail?: string;
        action?: string;
        after?: Record<string, unknown> | null;
        at?: string;
      };
      if (!r.at) return [];
      const after = r.after ?? {};
      const actionLabel =
        (after._action as string | undefined) ??
        (after.note != null ? 'note' : (r.action ?? 'admin_action'));
      const note =
        (after._note as string | undefined) ??
        (after._reason as string | undefined) ??
        (after.note as string | undefined) ??
        undefined;
      return [
        {
          id: r.id ?? `audit:${r.at}`,
          at: r.at,
          source: 'admin' as const,
          type: actionLabel,
          origin: 'admin' as const,
          note,
          adminEmail: r.adminEmail,
        },
      ];
    });

    const merged = [...eventEntries, ...adminEntries].sort((a, b) =>
      a.at < b.at ? 1 : a.at > b.at ? -1 : 0,
    );
    const hasMore = merged.length > limit;
    const entries = merged.slice(0, limit);
    const nextBefore = hasMore ? entries[entries.length - 1]?.at : undefined;

    return { userId, entries, nextBefore };
  }

  // ── Subscription actions (delegate to the shared EntitlementService) ────────
  // Comp grants + the disable/cancel/refund/block actions all run through the
  // SAME hardened writer the product API uses — so `aiEntitled` never drifts, the
  // product's entitlement cache is busted (immediate effect, not a 60s wait), and
  // `subscription.changed` fires to the user's live session. Every mutation is
  // audit-logged, like the rest of the console.

  async grantComp(
    userId: string,
    input: { kind?: string; days?: number; note?: string },
    admin: AdminContext,
  ): Promise<SubscriptionRecord | null> {
    const kind = input.kind ?? 'free_forever';
    if (kind !== 'free_forever' && kind !== 'free_days') {
      throw new BadRequestException(
        'A comp grant must be free_forever or free_days.',
      );
    }
    let expiresAt: string | undefined;
    if (kind === 'free_days') {
      if (!input.days || input.days <= 0) {
        throw new BadRequestException('Provide a positive number of days.');
      }
      expiresAt = new Date(Date.now() + input.days * DAY_MS).toISOString();
    }

    const before = await this.subs.get(userId);
    await this.entitlement.grantComp(userId, {
      code: 'admin-comp',
      kind,
      expiresAt,
    });
    const after = await this.subs.get(userId);
    await this.audit.record({
      admin,
      action: before?.sources?.comp ? 'update' : 'create',
      entity: 'subscription',
      recordId: `subscription:${userId}`,
      before,
      after: { ...after, _note: input.note?.trim() || undefined },
    });
    return after;
  }

  async revokeComp(
    userId: string,
    admin: AdminContext,
  ): Promise<SubscriptionRecord | null> {
    const before = await this.subs.get(userId);
    if (!before?.sources?.comp) {
      throw new NotFoundException('This account has no comp grant to revoke.');
    }
    await this.entitlement.revokeComp(userId);
    const after = await this.subs.get(userId);
    await this.audit.record({
      admin,
      action: 'update',
      entity: 'subscription',
      recordId: `subscription:${userId}`,
      before,
      after,
    });
    return after;
  }

  // ── Subscription enforcement actions (support + abuse prevention) ───────────

  /** Immediately expire every entitlement source → no-AI now (billing untouched). */
  async disableAi(
    userId: string,
    admin: AdminContext,
  ): Promise<UserBillingView> {
    const before = await this.subs.get(userId);
    await this.entitlement.adminDisableAi(userId);
    await this.recordAction(userId, admin, before, 'disable_ai');
    return this.userBilling(userId);
  }

  /** Cancel the paying subscription at the provider. `immediate` also revokes now. */
  async cancel(
    userId: string,
    mode: CancelMode,
    admin: AdminContext,
  ): Promise<UserBillingView> {
    const before = await this.subs.get(userId);
    const rcLive =
      !!before?.sources?.rc && isSourceActive(before.sources?.rc, Date.now());
    try {
      await this.entitlement.adminCancel(userId, mode);
    } catch (e) {
      // adminCancel now throws ONLY when nothing was provider-cancelable (a
      // store-only sub) — but `immediate` mode still expired local access
      // first, and that mutation must reach the audit trail before the honest
      // 400 surfaces (every mutation is audit-logged; a throw must not skip it).
      if (e instanceof BadRequestException && mode === 'immediate') {
        await this.recordAction(userId, admin, before, 'cancel_immediate', {
          storeResidue: true,
        });
      }
      throw e;
    }
    // A true duplicate (web cancelled, store remains) is a PARTIAL success:
    // annotate the audit record so the store residue is visible in the trail.
    await this.recordAction(
      userId,
      admin,
      before,
      `cancel_${mode}`,
      rcLive ? { storeResidue: true } : undefined,
    );
    return this.userBilling(userId);
  }

  /** Refund the latest Dodo charge (full or partial) + revoke immediately. */
  async refund(
    userId: string,
    opts: { amount?: number; reason?: string },
    admin: AdminContext,
  ): Promise<UserBillingView> {
    const before = await this.subs.get(userId);
    await this.entitlement.adminRefund(userId, {
      amount: opts.amount,
      reason: opts.reason,
    });
    await this.recordAction(userId, admin, before, 'refund', {
      amount: opts.amount ?? 'full',
      reason: opts.reason,
    });
    return this.userBilling(userId);
  }

  /**
   * Abuse block: cancel + revoke + deny-list + flag the email (bars re-signup),
   * optionally also banning account sign-in. Reverse with {@link unblock}.
   */
  async block(
    userId: string,
    opts: { banAccount?: boolean; reason?: string },
    admin: AdminContext,
  ): Promise<UserBillingView> {
    const before = await this.subs.get(userId);
    await this.entitlement.adminBlock(userId, { reason: opts.reason });
    if (opts.banAccount) {
      await this.users.setBanned(userId, true, opts.reason, admin);
    }
    await this.recordAction(
      userId,
      admin,
      before,
      opts.banAccount ? 'block_and_ban' : 'block',
      { reason: opts.reason },
    );
    return this.userBilling(userId);
  }

  /** Lift an abuse block (clear deny-list + abuse flag + reconcile), optionally
   *  also lifting the account sign-in ban. */
  async unblock(
    userId: string,
    opts: { unban?: boolean },
    admin: AdminContext,
  ): Promise<UserBillingView> {
    const before = await this.subs.get(userId);
    await this.entitlement.adminUnblock(userId);
    if (opts.unban) {
      await this.users.setBanned(userId, false, undefined, admin);
    }
    await this.recordAction(userId, admin, before, 'unblock');
    return this.userBilling(userId);
  }

  /**
   * Re-pull the live provider state and re-run the money-safe reconcile, so an
   * admin can heal a record that drifted from Dodo/RC (a missed or out-of-order
   * webhook). Uses the SAME hardened `reconcile` the webhook path does — sticky
   * revocations stay sticky, so this can't silently re-grant a refunded user.
   * Comp has no remote to pull and Stripe isn't wired, so only dodo/rc resync.
   */
  async resync(
    userId: string,
    provider: string,
    admin: AdminContext,
  ): Promise<UserBillingView> {
    if (provider !== 'dodo' && provider !== 'rc') {
      throw new BadRequestException('Resync provider must be "dodo" or "rc".');
    }
    const before = await this.subs.get(userId);
    await this.entitlement.reconcile(userId, provider);
    await this.recordAction(userId, admin, before, `resync_${provider}`);
    return this.userBilling(userId);
  }

  /**
   * Wipe this identity's one-trial window so a fresh free trial can start
   * (support goodwill, or a window opened by mistake). Deliberately distinct
   * from `unblock`, which only lifts the abuse tombstone and leaves the trial
   * history in place. Keyed by the canonical email like every ledger op.
   */
  async resetTrial(
    userId: string,
    admin: AdminContext,
  ): Promise<UserBillingView> {
    const [rows] = await this.db
      .getDb()
      .query<[Array<{ email?: string }>]>(
        `SELECT email FROM type::record('user', $uid);`,
        { uid: userId },
      );
    const email = rows?.[0]?.email;
    if (!email) {
      throw new BadRequestException('User has no email to reset a trial for.');
    }
    const before = await this.subs.get(userId);
    await this.trial.reset(email);
    await this.recordAction(userId, admin, before, 'reset_trial');
    return this.userBilling(userId);
  }

  /**
   * Toggle the runtime sandbox allowlist (config:billing.sandboxUserIds):
   * while on it, this user's SANDBOX store receipts (license-tester / TestFlight
   * purchases) may grant entitlement in PRODUCTION. QA escape hatch — the env
   * seed BILLING_SANDBOX_USER_IDS still works, but this needs no redeploy.
   */
  async setSandboxAllowance(
    userId: string,
    allowed: boolean,
    admin: AdminContext,
  ): Promise<UserBillingView> {
    // The id lands verbatim in a security-sensitive allowlist: only accept a
    // user that actually exists (also rejects record-id forms and typos).
    const [rows] = await this.db
      .getDb()
      .query<[Array<{ id: string }>]>(
        `SELECT meta::id(id) AS id FROM type::record('user', $uid);`,
        { uid: userId },
      );
    if (!rows?.[0]?.id) throw new NotFoundException('No such user.');

    const before = await this.getBilling();
    const current = before.sandboxUserIds ?? [];
    if (current.includes(userId) !== allowed) {
      // Atomic single-statement ops — no read-modify-write window for a
      // concurrent toggle to clobber.
      if (allowed) await this.config.addSandboxUser(userId);
      else await this.config.removeSandboxUser(userId);
      const after = await this.getBilling();
      await this.audit.record({
        admin,
        action: 'update',
        entity: 'config',
        recordId: 'config:billing',
        before: { sandboxUserIds: current, userId },
        after: {
          sandboxUserIds: after.sandboxUserIds,
          userId,
          _action: allowed ? 'sandbox_allow' : 'sandbox_revoke',
        },
      });
    }
    return this.userBilling(userId);
  }

  /** Shared audit-trail entry for a subscription action. */
  private async recordAction(
    userId: string,
    admin: AdminContext,
    before: SubscriptionRecord | null,
    action: string,
    extra?: Record<string, unknown>,
  ): Promise<void> {
    const after = await this.subs.get(userId);
    await this.audit.record({
      admin,
      action: 'update',
      entity: 'subscription',
      recordId: `subscription:${userId}`,
      before,
      after: { ...after, _action: action, ...(extra ?? {}) },
    });
  }

  /** Support annotation only — writes an audit trail entry, mutates nothing. */
  async addNote(
    userId: string,
    note: string,
    admin: AdminContext,
  ): Promise<{ ok: true }> {
    const clean = note.trim();
    if (!clean) throw new BadRequestException('A note is required.');
    await this.audit.record({
      admin,
      action: 'update',
      entity: 'subscription',
      recordId: `subscription:${userId}`,
      before: null,
      after: { note: clean },
    });
    return { ok: true };
  }
}
