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
  type CompSource,
  isSourceActive,
  LimitsConfig,
  type SubStatus,
  type SubscriptionRecord,
  type SubTier,
} from '@pendi/types';
import { AuditService } from '../audit/audit.service';
import { DbService } from '../db/db.service';
import type { AdminContext } from '../common/admin-request';

const DAY_MS = 86_400_000;
const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// Safe fallbacks shown in the editor before anything is configured. The main
// API owns the runtime defaults; these are only what the console displays when
// the `config:billing` / `config:limits` singletons are empty.
const DEFAULT_BILLING: BillingConfig = BillingConfig.parse({
  default: { amount: 1000, currency: 'usd', interval: 'month' },
});
const DEFAULT_LIMITS: LimitsConfig = LimitsConfig.parse({
  free: {},
  trial: {},
  paid: {},
  comp: {},
});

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
    const merged = {
      free: (raw.free as Record<string, unknown>) ?? {},
      trial: (raw.trial as Record<string, unknown>) ?? {},
      paid: (raw.paid as Record<string, unknown>) ?? {},
      comp: (raw.comp as Record<string, unknown>) ?? {},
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

  // ── Per-user support view (read-only, non-invasive) ─────────────────────────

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

    const [tokensThisPeriod, tokensToday, trialConsumed, abuse, tomb] =
      await Promise.all([
        this.usage.usageSince(userId, sinceDay),
        this.usage.getDay(userId, day),
        u?.email ? this.trial.hasConsumed(u.email) : Promise.resolve(false),
        u?.email ? this.trial.hasAbuse(u.email) : Promise.resolve(false),
        this.tombstones.get(userId),
      ]);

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
    };
  }

  // ── Support actions (conservative; canonical aiEntitled kept faithful) ──────
  // These write the `comp` source only and recompute `aiEntitled` with the
  // shared pure `isSourceActive` — the exact rule the app + main API use — so
  // the invariant never drifts. `tier` is a display mirror the main API's
  // reconcile owns; we set a best-effort value the next provider event corrects.

  private recomputeEntitled(
    sub: SubscriptionRecord | null,
    nowMs: number,
  ): boolean {
    if (!sub) return false;
    return (
      isSourceActive(sub.dodo, nowMs) ||
      isSourceActive(sub.rc, nowMs) ||
      isSourceActive(sub.comp, nowMs)
    );
  }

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
    const comp: CompSource = {
      status: 'active',
      code: 'admin-comp',
      kind,
      ...(expiresAt ? { expiresAt } : {}),
      updatedAt: new Date().toISOString(),
    };
    const projected: SubscriptionRecord = {
      ...(before ?? { tier: 'free', aiEntitled: false }),
      comp,
    };
    const aiEntitled = this.recomputeEntitled(projected, Date.now());
    await this.subs.upsert(userId, { comp, tier: 'comp', aiEntitled });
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
    await this.subs.unsetSource(userId, 'comp');
    const now = Date.now();
    const remaining = await this.subs.get(userId);
    const aiEntitled = this.recomputeEntitled(remaining, now);
    // Best-effort tier mirror; the main API's reconcile refines it on the next
    // provider event. When nothing else is active the account falls to free.
    const paidActive =
      isSourceActive(remaining?.dodo, now) ||
      isSourceActive(remaining?.rc, now);
    const tier: SubTier = !aiEntitled ? 'free' : paidActive ? 'paid' : 'comp';
    await this.subs.upsert(userId, { tier, aiEntitled });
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
