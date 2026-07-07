import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomInt } from 'node:crypto';
import {
  AccessCodeRepository,
  AiUsageRepository,
  BillingConfigRepository,
  BillingTombstoneRepository,
  SubscriptionRepository,
  TrialLedgerRepository,
} from '@pendi/data';
import {
  type AccessCode,
  AccessCodeKind,
  BillingConfig,
  LimitsConfig,
  type SubStatus,
  type SubscriptionRecord,
  type SubTier,
} from '@pendi/types';
import {
  type CancelMode,
  computeTrialBudget,
  DEFAULT_LIMITS,
  EntitlementService,
  type SubscriptionSummary,
  summarizeSubscription,
} from '@pendi/billing';
import { AuditService } from '../audit/audit.service';
import { DbService } from '../db/db.service';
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
  };
  /** Cumulative FREE-trial budget for this identity (across every incarnation),
   *  so support can see WHY a trial is consumed and how much is left. Null when
   *  there is no email to key the ledger by. */
  trial: {
    incarnations: number;
    usedDays: number;
    remainingDays: number;
    tokensUsed: number;
    exhausted: boolean;
  } | null;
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
    private readonly audit: AuditService,
    private readonly db: DbService,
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
    const { updatedAt: _drop, ...data } = parsed.data;
    void _drop;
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
   *  crons — surfaced, never written back from here). */
  async listSubscriptions(query: {
    page?: string;
    pageSize?: string;
    q?: string;
    tier?: string;
    status?: string;
    source?: string;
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
        '(dodo.status = $st OR rc.status = $st OR comp.status = $st)',
      );
      vars.st = query.status;
    }
    if (SOURCES.includes(query.source as (typeof SOURCES)[number])) {
      // Interpolated from the allowlist above, never from user input.
      clauses.push(`${query.source} != NONE`);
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

    const ids = base.rows.map((r) => String(r._key));
    const resolved = await this.users.resolve(ids);
    const now = Date.now();
    base.rows = base.rows.map((r) => {
      const id = String(r._key);
      const summary: SubscriptionSummary = summarizeSubscription(
        r as unknown as SubscriptionRecord,
        now,
      );
      return {
        ...r,
        id,
        holder: resolved[id] ?? { email: '', name: '' },
        summary,
        drift:
          summary.aiEntitledNow !== Boolean(r.aiEntitled) ||
          summary.effectiveTier !== ((r.tier as SubTier) ?? 'free'),
      };
    });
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

    // Fold the cumulative trial ledger once — it yields both the consumed/abuse
    // flags AND the used/remaining budget (a single read replaces the old
    // hasConsumed + hasAbuse pair).
    const totalMs = (billing.trialDays ?? 7) * DAY_MS;
    const trialTokenCap = limits.trial.tokenBudget ?? Number.MAX_SAFE_INTEGER;
    const budget = computeTrialBudget(trialRow, {
      totalMs,
      tokenBudget: trialTokenCap,
      nowMs: Date.now(),
    });
    const trialConsumed = budget.hasHistory;
    const abuse = budget.abuseFlag;

    const status: SubStatus | null =
      sub?.dodo?.status ?? sub?.rc?.status ?? sub?.comp?.status ?? null;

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
      },
      trial: u?.email
        ? {
            incarnations: trialRow?.incarnations.length ?? 0,
            usedDays: Math.round((budget.usedMs / DAY_MS) * 10) / 10,
            remainingDays: Math.round((budget.remainingMs / DAY_MS) * 10) / 10,
            tokensUsed: trialRow?.trialTokensUsed ?? 0,
            exhausted: budget.remainingMs <= 0 || budget.remainingTokens <= 0,
          }
        : null,
    };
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
      action: before?.comp ? 'update' : 'create',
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
    if (!before?.comp) {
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
    await this.entitlement.adminCancel(userId, mode);
    await this.recordAction(userId, admin, before, `cancel_${mode}`);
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
   * Wipe this identity's cumulative trial ledger so a fresh free trial can start
   * (support goodwill, or a budget consumed by mistake). Deliberately distinct
   * from `unblock`, which only lifts the abuse tombstone and leaves the consumed
   * trial history in place. Keyed by the canonical email like every ledger op.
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
