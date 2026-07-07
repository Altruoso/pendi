import type {
  AccessCode,
  BillingConfig,
  LimitsConfig,
  SubscriptionRecord,
} from "@pendi/types";
import { BaseRepository } from "../base.repository";

/**
 * The single source of truth for entitlement, keyed `subscription:<userId>`
 * (one per account, like `profile:<userId>`). Every AI gate reads only this
 * record — never a payment provider live. `aiEntitled` is a derived mirror of
 * the active source(s); `EntitlementService` owns recomputing it on write.
 */
export class SubscriptionRepository extends BaseRepository {
  protected tableName = "subscription";

  async get(userId: string): Promise<SubscriptionRecord | null> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT *, meta::id(id) AS id FROM type::record('subscription', $uid);`,
      { uid: userId },
    );
    const p = this.plain(rows?.[0]);
    return p ? (p as unknown as SubscriptionRecord) : null;
  }

  /** Create-or-merge the record (partial patch). Never clobbers other sources. */
  async upsert(
    userId: string,
    data: Partial<SubscriptionRecord>,
  ): Promise<void> {
    await this.db.query(
      `UPSERT type::record('subscription', $uid) MERGE $data;`,
      { uid: userId, data: { ...data, updatedAt: new Date().toISOString() } },
    );
  }

  /** Seed a brand-new Free record (existing-user migration / new signup). */
  async createFree(userId: string): Promise<void> {
    await this.db.query(
      `UPSERT type::record('subscription', $uid) CONTENT $data;`,
      {
        uid: userId,
        data: {
          tier: "free",
          aiEntitled: false,
          updatedAt: new Date().toISOString(),
        },
      },
    );
  }

  /** Remove a source (comp revoke / cleanup) without touching the others. */
  async unsetSource(
    userId: string,
    source: "dodo" | "rc" | "comp",
  ): Promise<void> {
    await this.db.query(
      `UPDATE type::record('subscription', $uid) UNSET ${source};`,
      { uid: userId },
    );
  }

  async remove(userId: string): Promise<void> {
    await this.db.query(`DELETE type::record('subscription', $uid);`, {
      uid: userId,
    });
  }

  /** Every userId that already has a subscription record (migration diff). */
  async subscribedUserIds(): Promise<string[]> {
    const [rows] = await this.db.query<[{ id?: unknown }[]]>(
      `SELECT meta::id(id) AS id FROM subscription;`,
    );
    return (rows ?? [])
      .map((r) => (r?.id != null ? String(r.id) : ""))
      .filter(Boolean);
  }

  /** Idempotently append a fired reminder bucket (d3/d2/d1/d0), deduped. */
  async markReminderSent(userId: string, bucket: string): Promise<void> {
    await this.db.query(
      `UPDATE type::record('subscription', $uid)
         SET remindersSent = array::distinct((remindersSent ?? []) + [$b]);`,
      { uid: userId, b: bucket },
    );
  }

  /** Dodo card-on-file trials the reminder cron should scan. */
  async findDodoTrials(): Promise<SubscriptionRecord[]> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT *, meta::id(id) AS id FROM subscription
         WHERE dodo.status = 'trialing' AND dodo.trialEndsAt != NONE;`,
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as SubscriptionRecord] : [];
    });
  }

  /** Comp sources past their expiry the reconcile cron should deactivate. */
  async findExpiredComp(nowIso: string): Promise<SubscriptionRecord[]> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT *, meta::id(id) AS id FROM subscription
         WHERE comp.status = 'active' AND comp.expiresAt != NONE
           AND comp.expiresAt < $now;`,
      { now: nowIso },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as SubscriptionRecord] : [];
    });
  }

  /** Grace/dunning sources past their window the reconcile cron should expire. */
  async findExpiredGrace(nowIso: string): Promise<SubscriptionRecord[]> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT *, meta::id(id) AS id FROM subscription
         WHERE (dodo.status = 'grace' AND dodo.graceUntil < $now)
            OR (rc.status = 'grace' AND rc.graceUntil < $now);`,
      { now: nowIso },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as SubscriptionRecord] : [];
    });
  }

  /** Dodo subs currently WITHIN a dunning window (grace, not yet lapsed) — the
   *  reminders cron nudges these to update their card so a fixable payment
   *  failure doesn't silently churn them. Dodo only (a store sub self-manages
   *  its billing, and we have no portal to link). */
  async findActiveDunning(nowIso: string): Promise<SubscriptionRecord[]> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT *, meta::id(id) AS id FROM subscription
         WHERE dodo.status = 'grace' AND dodo.graceUntil != NONE
           AND dodo.graceUntil > $now;`,
      { now: nowIso },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as SubscriptionRecord] : [];
    });
  }
}

/**
 * Two-phase idempotency for provider webhooks / IAP validations. A unique
 * index on `eventId` makes the CLAIM atomic; COMMIT marks it fully applied.
 * On a failure between CLAIM and COMMIT the caller RELEASEs so the provider's
 * retry re-claims (never gate-first, which would drop an event whose reconcile
 * failed). A stale CLAIM (crashed worker) can be taken over after `staleMs`.
 */
export interface EventClaim {
  claimed: boolean;
  duplicate: boolean;
}

export class BillingEventRepository extends BaseRepository {
  protected tableName = "billing_event";

  async claim(eventId: string, staleMs = 5 * 60_000): Promise<EventClaim> {
    const nowIso = new Date().toISOString();
    // Fast path: create the claim if the id is free.
    try {
      await this.db.query(
        `CREATE type::record('billing_event', $eid) CONTENT $data;`,
        { eid: eventId, data: { status: "claimed", claimedAt: nowIso } },
      );
      return { claimed: true, duplicate: false };
    } catch {
      // Already exists — inspect its state.
    }
    const [rows] = await this.db.query<
      [{ status?: string; claimedAt?: string }[]]
    >(`SELECT status, claimedAt FROM type::record('billing_event', $eid);`, {
      eid: eventId,
    });
    const row = rows?.[0];
    if (!row) return { claimed: false, duplicate: false };
    if (row.status === "committed") return { claimed: false, duplicate: true };
    // status === 'claimed': only take over a stale claim (crashed worker).
    const age = Date.now() - Date.parse(row.claimedAt ?? nowIso);
    if (age >= staleMs) {
      await this.db.query(
        `UPDATE type::record('billing_event', $eid) SET claimedAt = $t;`,
        { eid: eventId, t: nowIso },
      );
      return { claimed: true, duplicate: false };
    }
    // Fresh in-flight claim by another worker — skip, don't double-apply.
    return { claimed: false, duplicate: false };
  }

  async commit(eventId: string): Promise<void> {
    await this.db.query(
      `UPDATE type::record('billing_event', $eid) SET status = 'committed', committedAt = $t;`,
      { eid: eventId, t: new Date().toISOString() },
    );
  }

  async release(eventId: string): Promise<void> {
    await this.db.query(`DELETE type::record('billing_event', $eid);`, {
      eid: eventId,
    });
  }
}

/**
 * A deletion-surviving record that a user has consumed their one 7-day trial.
 * Keyed by a STABLE identity (lowercased email) so `delete → re-signup` with a
 * fresh userId can't mint an infinite trial. Kept out of the purge DELETE set.
 */
export class TrialLedgerRepository extends BaseRepository {
  protected tableName = "trial_ledger";

  private key(identity: string): string {
    return identity.trim().toLowerCase();
  }

  async markConsumed(params: {
    identity: string;
    userId?: string;
    customerId?: string;
  }): Promise<void> {
    const k = this.key(params.identity);
    await this.db.query(
      `UPSERT type::record('trial_ledger', $k) MERGE $data;`,
      {
        k,
        data: {
          key: k,
          userId: params.userId,
          customerId: params.customerId,
          consumedAt: new Date().toISOString(),
        },
      },
    );
  }

  async hasConsumed(identity: string): Promise<boolean> {
    const [rows] = await this.db.query<[{ id?: unknown }[]]>(
      `SELECT meta::id(id) AS id FROM type::record('trial_ledger', $k);`,
      { k: this.key(identity) },
    );
    return !!rows?.[0]?.id;
  }

  /** True when this identity ALREADY consumed a trial under a DIFFERENT customer
   *  (a delete→re-signup / repeat trial). Same-customer re-observations of the
   *  ORIGINAL trial return false, so the legitimate first trial is never
   *  revoked. When either customer id is unknown, err toward FALSE (grant) — the
   *  primary abuse vector (re-signup) always mints a new, present customer id. */
  async consumedByOtherCustomer(
    identity: string,
    customerId?: string,
  ): Promise<boolean> {
    const [rows] = await this.db.query<
      [{ customerId?: string; id?: unknown }[]]
    >(
      `SELECT customerId, meta::id(id) AS id FROM type::record('trial_ledger', $k);`,
      { k: this.key(identity) },
    );
    const row = rows?.[0];
    if (!row?.id) return false;
    if (!customerId || !row.customerId) return false;
    return row.customerId !== customerId;
  }

  /** Refund/dispute abuse flag — deletion-surviving + email-keyed so it also
   *  survives `delete → re-signup` with the same identity. */
  async flagAbuse(identity: string): Promise<void> {
    const k = this.key(identity);
    await this.db.query(
      `UPSERT type::record('trial_ledger', $k) MERGE $data;`,
      {
        k,
        data: { key: k, abuseFlag: true, flaggedAt: new Date().toISOString() },
      },
    );
  }

  async hasAbuse(identity: string): Promise<boolean> {
    const [rows] = await this.db.query<[{ abuseFlag?: boolean }[]]>(
      `SELECT abuseFlag FROM type::record('trial_ledger', $k);`,
      { k: this.key(identity) },
    );
    return rows?.[0]?.abuseFlag === true;
  }

  /** Clear the abuse flag — dispute won / refund reversed, so a vindicated
   *  customer isn't permanently blocked. UPDATE (not UPSERT): a no-op when the
   *  ledger row doesn't exist (nothing was ever flagged). */
  async unflagAbuse(identity: string): Promise<void> {
    await this.db.query(
      `UPDATE type::record('trial_ledger', $k)
         SET abuseFlag = false, unflaggedAt = $t;`,
      { k: this.key(identity), t: new Date().toISOString() },
    );
  }
}

export type TombstoneStatus =
  | "pending"
  | "cancelled"
  | "rc_deleted"
  | "failed"
  | "abandoned"; // retries exhausted → needs a manual provider-dashboard cancel

export interface TombstoneRow {
  userId: string;
  status: TombstoneStatus;
  provider?: string;
  customerId?: string;
  subId?: string;
  /** Which providers were active at deletion (the retry cron can't re-read the
   *  now-erased subscription record, so it works off these captured flags). */
  hadDodo?: boolean;
  hadRc?: boolean;
  /** Set when a refund/dispute flagged abuse — survives deletion, blocks re-grant. */
  abuseFlag?: boolean;
  attempts?: number;
  lastError?: string;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * A deletion-surviving tombstone written in `beforeDelete` BEFORE the user row
 * is erased. Doubles as the anti-resurrection deny-list (any tombstone ⇒ drop
 * a late webhook) and the retry-cron work queue for cancellations that failed.
 */
export class BillingTombstoneRepository extends BaseRepository {
  protected tableName = "billing_cancel_tombstone";

  async write(userId: string, data: Partial<TombstoneRow>): Promise<void> {
    const now = new Date().toISOString();
    // MERGE the caller's patch (without stamping createdAt over an existing
    // row), then set createdAt once on first write — so retries and status
    // transitions preserve the original creation timestamp.
    await this.db.query(
      `UPSERT type::record('billing_cancel_tombstone', $uid) MERGE $data;
       UPDATE type::record('billing_cancel_tombstone', $uid)
         SET createdAt = $now WHERE createdAt = NONE;`,
      {
        uid: userId,
        now,
        data: { userId, ...data, updatedAt: now },
      },
    );
  }

  async get(userId: string): Promise<TombstoneRow | null> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT *, meta::id(id) AS id FROM type::record('billing_cancel_tombstone', $uid);`,
      { uid: userId },
    );
    const p = this.plain(rows?.[0]);
    return p ? (p as unknown as TombstoneRow) : null;
  }

  /** Anti-resurrection: a tombstone (of any status) denies entitlement writes. */
  async isDenied(userId: string): Promise<boolean> {
    const t = await this.get(userId);
    return !!t;
  }

  async hasAbuseFlag(userId: string): Promise<boolean> {
    const t = await this.get(userId);
    return !!t?.abuseFlag;
  }

  /** Admin unblock: remove the deny-list tombstone so entitlement writes +
   *  reconcile can re-grant. Only ever called for a LIVE user an admin blocked
   *  (a deleted user has no record left to unblock). */
  async clear(userId: string): Promise<void> {
    await this.db.query(
      `DELETE type::record('billing_cancel_tombstone', $uid);`,
      { uid: userId },
    );
  }

  /** Work queue for the cancel-retry cron. */
  async pending(): Promise<TombstoneRow[]> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT *, meta::id(id) AS id FROM billing_cancel_tombstone
         WHERE status = 'pending' OR status = 'failed';`,
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as TombstoneRow] : [];
    });
  }
}

/**
 * Per-user token metering, keyed by the composite id `ai_usage:[userId, day]`
 * (`day` = "YYYY-MM-DD", UTC). Distinct from the global `llm_metric` table,
 * which has no userId. Feeds the rolling token-budget rate-limit + the admin
 * per-user support view.
 */
export class AiUsageRepository extends BaseRepository {
  protected tableName = "ai_usage";

  async increment(userId: string, day: string, tokens: number): Promise<void> {
    await this.db.query(
      `UPSERT type::record('ai_usage', [$u, $d])
         SET user = $u, day = $d,
             tokens = (tokens ?? 0) + $delta,
             updatedAt = $t;`,
      { u: userId, d: day, delta: tokens, t: new Date().toISOString() },
    );
  }

  async getDay(userId: string, day: string): Promise<number> {
    const [rows] = await this.db.query<[{ tokens?: number }[]]>(
      `SELECT tokens FROM type::record('ai_usage', [$u, $d]);`,
      { u: userId, d: day },
    );
    return Number(rows?.[0]?.tokens ?? 0);
  }

  /** Rolling sum of tokens for a user since (inclusive) `sinceDay`. */
  async usageSince(userId: string, sinceDay: string): Promise<number> {
    const [rows] = await this.db.query<[{ total?: number }[]]>(
      `SELECT math::sum(tokens) AS total FROM ai_usage
         WHERE user = $u AND day >= $since GROUP ALL;`,
      { u: userId, since: sinceDay },
    );
    return Number(rows?.[0]?.total ?? 0);
  }

  /** Instance-wide tokens per day since (inclusive) `sinceDay` — the admin
   *  metering chart. Sparse: days with no usage have no row. */
  async globalDaily(
    sinceDay: string,
  ): Promise<Array<{ day: string; tokens: number }>> {
    const [rows] = await this.db.query<
      [Array<{ day?: string; tokens?: number }>]
    >(
      `SELECT day, math::sum(tokens) AS tokens FROM ai_usage
         WHERE day >= $since GROUP BY day;`,
      { since: sinceDay },
    );
    return (rows ?? [])
      .filter((r) => typeof r.day === "string")
      .map((r) => ({ day: String(r.day), tokens: Number(r.tokens ?? 0) }))
      .sort((a, b) => a.day.localeCompare(b.day));
  }

  /** Per-user token totals since (inclusive) `sinceDay` — callers sort/slice
   *  for a top-N view (never rely on ORDER BY over an aggregate). */
  async sumByUserSince(
    sinceDay: string,
  ): Promise<Array<{ user: string; tokens: number }>> {
    const [rows] = await this.db.query<
      [Array<{ user?: string; tokens?: number }>]
    >(
      `SELECT user, math::sum(tokens) AS tokens FROM ai_usage
         WHERE day >= $since GROUP BY user;`,
      { since: sinceDay },
    );
    return (rows ?? [])
      .filter((r) => typeof r.user === "string")
      .map((r) => ({ user: String(r.user), tokens: Number(r.tokens ?? 0) }));
  }
}

/**
 * Admin-issued access/discount codes. `CompCodeProvider` redeems them into a
 * `comp` entitlement source (no card, no provider) — the reviewer/tester bypass.
 */
export class AccessCodeRepository extends BaseRepository {
  protected tableName = "access_code";

  async createCode(data: Omit<AccessCode, "id">): Promise<AccessCode> {
    const row = await this.create({
      ...data,
      createdAt: data.createdAt ?? new Date().toISOString(),
    });
    return row as unknown as AccessCode;
  }

  async getByCode(code: string): Promise<AccessCode | null> {
    const row = await this.findOne({ code });
    return row ? (row as unknown as AccessCode) : null;
  }

  async list(): Promise<AccessCode[]> {
    const rows = await this.findMany(
      {},
      { sort: { field: "createdAt", order: "desc" } },
    );
    return rows as unknown as AccessCode[];
  }

  /**
   * Atomically claim one redemption iff the code is under its cap (or uncapped).
   * Returns false when it is already fully redeemed — a single conditional UPDATE
   * so two concurrent redeems of a single-use code can't both pass a non-atomic
   * read-check-write. `RETURN AFTER` yields the row only when the WHERE matched.
   */
  async tryClaimRedemption(id: string): Promise<boolean> {
    const [rows] = await this.db.query<[unknown[]]>(
      `UPDATE type::record('access_code', $id)
         SET redemptions = (redemptions ?? 0) + 1
         WHERE maxRedemptions = NONE OR (redemptions ?? 0) < maxRedemptions
         RETURN AFTER;`,
      { id },
    );
    return Array.isArray(rows) && rows.length > 0;
  }

  async revoke(id: string): Promise<void> {
    await this.merge(id, { revoked: true } as Partial<AccessCode>);
  }
}

/**
 * The admin-managed billing/limits singletons over the shared `config` table
 * (`config:billing`, `config:limits`) — the same fixed-id pattern as
 * `config:support`. Reads return the raw stored object; the service applies
 * zod defaults so a partially-filled config is always safe.
 */
export class BillingConfigRepository extends BaseRepository {
  protected tableName = "config";

  private async getKey(key: string): Promise<Record<string, unknown> | null> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT * FROM type::record('config', $key);`,
      { key },
    );
    return this.plain(rows?.[0]);
  }

  private async setKey(
    key: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    await this.db.query(`UPSERT type::record('config', $key) MERGE $data;`, {
      key,
      data: { ...data, updatedAt: new Date().toISOString() },
    });
  }

  getBilling(): Promise<Record<string, unknown> | null> {
    return this.getKey("billing");
  }
  setBilling(data: Partial<BillingConfig>): Promise<void> {
    return this.setKey("billing", data as Record<string, unknown>);
  }
  getLimits(): Promise<Record<string, unknown> | null> {
    return this.getKey("limits");
  }
  setLimits(data: Partial<LimitsConfig>): Promise<void> {
    return this.setKey("limits", data as Record<string, unknown>);
  }
}
