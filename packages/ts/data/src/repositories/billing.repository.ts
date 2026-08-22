import type {
  AccessCode,
  BillingConfig,
  BillingProviderKind,
  BillingTimelineEvent,
  LimitsConfig,
  SubscriptionRecord,
} from "@pendi/types";
import { BaseRepository } from "../base.repository";
import { canonicalizeEmail } from "../canonical-email";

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

  /** Create-or-merge a partial patch, never clobbering the other sources. */
  async upsert(
    userId: string,
    data: Partial<SubscriptionRecord>,
  ): Promise<void> {
    await this.db.query(
      `UPSERT type::record('subscription', $uid) MERGE $data;`,
      { uid: userId, data: { ...data, updatedAt: new Date().toISOString() } },
    );
  }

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

  /** `source` is a provider id from the typed `BillingProviderKind` enum, so
   *  the interpolated nested path carries no user input. */
  async unsetSource(
    userId: string,
    source: BillingProviderKind,
  ): Promise<void> {
    await this.db.query(
      `UPDATE type::record('subscription', $uid) UNSET sources.${source};`,
      { uid: userId },
    );
  }

  async remove(userId: string): Promise<void> {
    await this.db.query(`DELETE type::record('subscription', $uid);`, {
      uid: userId,
    });
  }

  async subscribedUserIds(): Promise<string[]> {
    const [rows] = await this.db.query<[{ id?: unknown }[]]>(
      `SELECT meta::id(id) AS id FROM subscription;`,
    );
    return (rows ?? [])
      .map((r) => (r?.id != null ? String(r.id) : ""))
      .filter(Boolean);
  }

  /** Idempotently append a fired reminder bucket (`d3`/`d2`/`d1`/`d0`). */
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
         WHERE sources.dodo.status = 'trialing' AND sources.dodo.trialEndsAt != NONE;`,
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
         WHERE sources.comp.status = 'active' AND sources.comp.expiresAt != NONE
           AND sources.comp.expiresAt < $now;`,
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
         WHERE (sources.dodo.status = 'grace' AND sources.dodo.graceUntil < $now)
            OR (sources.rc.status = 'grace' AND sources.rc.graceUntil < $now);`,
      { now: nowIso },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as SubscriptionRecord] : [];
    });
  }

  /**
   * Paid sources whose stored `expiresAt` LAPSED without any terminal webhook
   * arriving — a lost expiry, a missed renewal — for the self-heal cron to
   * reconcile against the provider.
   *
   * Bounded to `[cutoff, now)` so one tick never trawls the historical backlog;
   * the read path has long treated older rows as inactive. `paused` is included
   * because an Android pause keeps a bounded grant that must close on lapse too.
   */
  async findLapsedPaid(
    nowIso: string,
    cutoffIso: string,
  ): Promise<SubscriptionRecord[]> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT *, meta::id(id) AS id FROM subscription
         WHERE (sources.dodo.status IN ['active','trialing','canceled']
                 AND sources.dodo.expiresAt != NONE
                 AND sources.dodo.expiresAt < $now AND sources.dodo.expiresAt > $cutoff)
            OR (sources.rc.status IN ['active','trialing','canceled','paused']
                 AND sources.rc.expiresAt != NONE
                 AND sources.rc.expiresAt < $now AND sources.rc.expiresAt > $cutoff);`,
      { now: nowIso, cutoff: cutoffIso },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as SubscriptionRecord] : [];
    });
  }

  /** Subs currently WITHIN a dunning window — grace, not yet lapsed — so the
   *  reminders cron can nudge a fixable payment failure before it churns them
   *  silently. Card-on-file only: a store sub self-manages its billing and there
   *  is no portal to link. */
  async findActiveDunning(nowIso: string): Promise<SubscriptionRecord[]> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT *, meta::id(id) AS id FROM subscription
         WHERE sources.dodo.status = 'grace' AND sources.dodo.graceUntil != NONE
           AND sources.dodo.graceUntil > $now;`,
      { now: nowIso },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as SubscriptionRecord] : [];
    });
  }
}

/**
 * Two-phase idempotency for provider webhooks and IAP validations: the CLAIM is
 * atomic on a unique `eventId`, COMMIT marks it fully applied.
 *
 * **On a failure between the two the caller must RELEASE**, so the provider's
 * retry re-claims — gating first instead would drop an event whose reconcile
 * failed. A stale CLAIM (crashed worker) may be taken over after `staleMs`.
 */
export interface EventClaim {
  claimed: boolean;
  duplicate: boolean;
}

export class BillingEventRepository extends BaseRepository {
  protected tableName = "billing_event";

  async claim(eventId: string, staleMs = 5 * 60_000): Promise<EventClaim> {
    const nowIso = new Date().toISOString();
    try {
      await this.db.query(
        `CREATE type::record('billing_event', $eid) CONTENT $data;`,
        { eid: eventId, data: { status: "claimed", claimedAt: nowIso } },
      );
      return { claimed: true, duplicate: false };
    } catch {
      // Already claimed by somebody — fall through and inspect its state.
    }
    const [rows] = await this.db.query<
      [{ status?: string; claimedAt?: string }[]]
    >(`SELECT status, claimedAt FROM type::record('billing_event', $eid);`, {
      eid: eventId,
    });
    const row = rows?.[0];
    if (!row) return { claimed: false, duplicate: false };
    if (row.status === "committed") return { claimed: false, duplicate: true };
    // Still claimed: take it over only once it is stale, i.e. its worker died.
    const age = Date.now() - Date.parse(row.claimedAt ?? nowIso);
    if (age >= staleMs) {
      await this.db.query(
        `UPDATE type::record('billing_event', $eid) SET claimedAt = $t;`,
        { eid: eventId, t: nowIso },
      );
      return { claimed: true, duplicate: false };
    }
    // A fresh claim is another worker's live work — skip, never double-apply.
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

/** One incarnation of an identity's trial under the RETIRED cumulative-budget
 *  model. Kept ONLY as a read-time fallback: a legacy row with incarnations but
 *  no `trialStartedAt` derives its one-window start from the EARLIEST
 *  `trialStart` (zero backfill). Never written anymore. */
export interface TrialIncarnation {
  userId?: string;
  customerId?: string;
  /** ISO timestamp of the `trialing` webhook. */
  trialStart: string;
  /** Null while the trial is still open. */
  trialEnd: string | null;
}

/** The deletion-surviving trial ledger row for one canonical identity. */
export interface TrialLedgerRow {
  /** ISO timestamp the identity's ONE trial window opened (set-once). The
   *  window is valid until `trialStartedAt + trialDays` regardless of
   *  deletes/tombstones; after it, no free trial ever. */
  trialStartedAt?: string;
  /** Legacy cumulative-model intervals — read-only `startedAt` fallback. */
  incarnations: TrialIncarnation[];
  abuseFlag: boolean;
  /** Set on the first-ever trial; also present on legacy boolean rows. */
  consumedAt?: string;
}

/**
 * A deletion-surviving record of an identity's ONE free-trial window, keyed by a
 * CANONICAL identity ({@link canonicalizeEmail}) so `delete → re-signup` cannot
 * mint a second trial through a Gmail dot or a +tag alias. A returning identity
 * RESUMES the original window rather than opening a new one.
 *
 * Kept out of the purge DELETE set, so the stamp outlives the account.
 */
export class TrialLedgerRepository extends BaseRepository {
  protected tableName = "trial_ledger";

  private key(identity: string): string {
    return canonicalizeEmail(identity);
  }

  async read(identity: string): Promise<TrialLedgerRow | null> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT trialStartedAt, incarnations, abuseFlag, consumedAt,
              meta::id(id) AS id
         FROM type::record('trial_ledger', $k);`,
      { k: this.key(identity) },
    );
    const r = rows?.[0];
    if (!r?.id) return null;
    return {
      trialStartedAt:
        typeof r.trialStartedAt === "string" ? r.trialStartedAt : undefined,
      incarnations: Array.isArray(r.incarnations)
        ? (r.incarnations as TrialIncarnation[])
        : [],
      abuseFlag: r.abuseFlag === true,
      consumedAt: typeof r.consumedAt === "string" ? r.consumedAt : undefined,
    };
  }

  /** Open the identity's ONE trial window — SET-ONCE (`trialStartedAt ??
   *  $start`), so a re-observed activation, a returning identity, or a
   *  conservative deletion-time synthesis can never move an existing window.
   *  Also stamps the legacy set-once `consumedAt` so `hasConsumed` + the admin
   *  view stay coherent with the old boolean model. */
  async markTrialStarted(params: {
    identity: string;
    userId?: string;
    customerId?: string;
    startedAt: string;
  }): Promise<void> {
    const k = this.key(params.identity);
    await this.db.query(
      `UPSERT type::record('trial_ledger', $k)
         SET key = $k,
             trialStartedAt = trialStartedAt ?? $start,
             consumedAt = consumedAt ?? $start,
             userId = $uid,
             customerId = $cid;`,
      {
        k,
        start: params.startedAt,
        uid: params.userId,
        cid: params.customerId,
      },
    );
  }

  /** ANY trial history — a window stamp, a legacy incarnation, or a legacy
   *  boolean `consumedAt` row, so pre-migration identities stay blocked. */
  async hasConsumed(identity: string): Promise<boolean> {
    const [rows] = await this.db.query<
      [
        {
          n?: number;
          trialStartedAt?: unknown;
          consumedAt?: unknown;
          id?: unknown;
        }[],
      ]
    >(
      `SELECT trialStartedAt, array::len(incarnations ?? []) AS n, consumedAt,
              meta::id(id) AS id
         FROM type::record('trial_ledger', $k);`,
      { k: this.key(identity) },
    );
    const r = rows?.[0];
    return (
      !!r?.id &&
      (r.trialStartedAt != null || (r.n ?? 0) > 0 || r.consumedAt != null)
    );
  }

  /** Admin/support reset: wipe an identity's trial history so it may start a
   *  fresh trial. */
  async reset(identity: string): Promise<void> {
    await this.db.query(`DELETE type::record('trial_ledger', $k);`, {
      k: this.key(identity),
    });
  }

  /**
   * ONE-TIME, idempotent migration: re-key legacy rows (keyed by the raw
   * lowercased email) to the CANONICAL identity, merging collisions.
   *
   * **MUST run alongside the `key()` switch to `canonicalizeEmail`**, or a
   * legacy Gmail-dot / +tag row becomes unreachable under the new key and
   * re-mints a fresh trial. Returns the number of source rows rekeyed. */
  async rekeyToCanonical(): Promise<number> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT *, meta::id(id) AS id FROM trial_ledger;`,
    );
    const groups = new Map<
      string,
      { rawKey: string; row: Record<string, unknown> }[]
    >();
    for (const r of rows ?? []) {
      const rawKey =
        typeof r.id === "string"
          ? r.id
          : typeof r.key === "string"
            ? r.key
            : "";
      if (!rawKey) continue;
      const canon = canonicalizeEmail(rawKey);
      const g = groups.get(canon) ?? [];
      g.push({ rawKey, row: r });
      groups.set(canon, g);
    }
    let rekeyed = 0;
    for (const [canon, group] of groups) {
      const aliases = group
        .filter((g) => g.rawKey !== canon)
        .map((g) => g.rawKey);
      if (aliases.length === 0) continue;
      const merged = mergeTrialLedgerRows(group.map((g) => g.row));
      const params: Record<string, unknown> = {
        canon,
        data: { ...merged, key: canon },
      };
      const deletes = aliases
        .map((a, i) => {
          params[`a${i}`] = a;
          return `DELETE type::record('trial_ledger', $a${i});`;
        })
        .join("\n");
      // Fold and delete in ONE transaction: an interrupted pass must never
      // leave a "merged but alias survived" state, which a re-fold would turn
      // into duplicated legacy incarnations. Two racing runners compute from the
      // same pre-merge snapshot, so they converge.
      await this.db.query(
        `BEGIN TRANSACTION;
         UPSERT type::record('trial_ledger', $canon) MERGE $data;
         ${deletes}
         COMMIT TRANSACTION;`,
        params,
      );
      rekeyed += aliases.length;
    }
    return rekeyed;
  }

  /** Refund/dispute abuse flag — deletion-surviving + identity-keyed so it also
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

  /** Clear the abuse flag — a dispute won, a refund reversed — so a vindicated
   *  customer is not permanently blocked. UPDATE and not UPSERT, so it no-ops
   *  when nothing was ever flagged. */
  async unflagAbuse(identity: string): Promise<void> {
    await this.db.query(
      `UPDATE type::record('trial_ledger', $k)
         SET abuseFlag = false, unflaggedAt = $t;`,
      { k: this.key(identity), t: new Date().toISOString() },
    );
  }
}

/** Merge rows that collapse to one canonical identity: the EARLIEST
 *  `trialStartedAt` (an alias cannot restart the window), the UNION of their
 *  legacy incarnations, the OR of the abuse flag, the EARLIEST `consumedAt`. */
function mergeTrialLedgerRows(rows: Record<string, unknown>[]): {
  trialStartedAt?: string;
  incarnations: TrialIncarnation[];
  abuseFlag: boolean;
  consumedAt?: string;
} {
  const incarnations: TrialIncarnation[] = [];
  const seen = new Set<string>(); // dedupe identical incarnations (idempotency guard)
  let trialStartedAt: string | undefined;
  let abuseFlag = false;
  let consumedAt: string | undefined;
  for (const r of rows) {
    if (Array.isArray(r.incarnations)) {
      for (const inc of r.incarnations as TrialIncarnation[]) {
        const sig = `${inc.userId ?? ""}|${inc.trialStart}|${inc.trialEnd ?? ""}`;
        if (seen.has(sig)) continue;
        seen.add(sig);
        incarnations.push(inc);
      }
    }
    const t =
      typeof r.trialStartedAt === "string" ? r.trialStartedAt : undefined;
    if (t && (!trialStartedAt || t < trialStartedAt)) trialStartedAt = t;
    if (r.abuseFlag === true) abuseFlag = true;
    const c = typeof r.consumedAt === "string" ? r.consumedAt : undefined;
    if (c && (!consumedAt || c < consumedAt)) consumedAt = c;
  }
  return { trialStartedAt, incarnations, abuseFlag, consumedAt };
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
  /** Which providers were active at deletion — the retry cron cannot re-read
   *  the erased subscription record, so it works off this captured list. */
  hadSources?: BillingProviderKind[];
  /** Set when a refund or dispute flagged abuse: blocks re-grant. */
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
    // Two statements so `createdAt` is set once on first write: retries and
    // status transitions must keep the original creation timestamp.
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

  /** Admin unblock: remove the deny-list tombstone so entitlement writes and
   *  reconcile can re-grant. Only ever for a LIVE user an admin blocked. */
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

/** An operator-attention billing alert for the admin dashboard — today the
 *  orphaned-revocation path, where the money moved but the user could not be
 *  resolved so no entitlement was revoked. */
export interface BillingAlertRow {
  id?: string;
  kind: string;
  provider?: string;
  eventId?: string;
  detail?: string;
  at?: string;
  acknowledgedAt?: string;
  /** Email of the admin who acknowledged. */
  acknowledgedBy?: string;
}

/**
 * Schemaless `billing_alert` rows the admin alerts view reads. `record()` keys
 * the row by the provider eventId, so a webhook the provider RETRIES (it gets
 * a non-2xx while the condition persists) upserts ONE row instead of spamming
 * a new alert per retry.
 */
export class BillingAlertRepository extends BaseRepository {
  protected tableName = "billing_alert";

  async record(alert: {
    kind: string;
    provider?: string;
    eventId?: string;
    detail?: string;
  }): Promise<void> {
    const now = new Date().toISOString();
    if (alert.eventId) {
      // Set-once `at`, so retries keep the original first-seen timestamp.
      await this.db.query(
        `UPSERT type::record('billing_alert', $eid) MERGE $data;
         UPDATE type::record('billing_alert', $eid) SET at = $now WHERE at = NONE;`,
        { eid: alert.eventId, now, data: { ...alert } },
      );
      return;
    }
    await this.create({ ...alert, at: now });
  }

  async list(limit = 200): Promise<BillingAlertRow[]> {
    const rows = await this.findMany(
      {},
      { sort: { field: "at", order: "desc" }, limit },
    );
    return rows as unknown as BillingAlertRow[];
  }

  /** Admin ack: stamp who looked at it and when (set-once — the first ack
   *  wins, so a double-click or a second admin never rewrites the trail). */
  async acknowledge(id: string, by: string): Promise<void> {
    await this.db.query(
      `UPDATE type::record('billing_alert', $id)
         SET acknowledgedAt = acknowledgedAt ?? $now,
             acknowledgedBy = acknowledgedBy ?? $by;`,
      { id, now: new Date().toISOString(), by },
    );
  }
}

/** One heartbeat row per provider (`billing_webhook_health:<provider>`). */
export interface WebhookHealthRow {
  provider: BillingProviderKind;
  /** ISO of the most recent RECEIVED webhook (even an ignored TEST). */
  lastReceivedAt?: string;
  lastEventType?: string;
  lastEventId?: string;
}

/**
 * A per-provider webhook heartbeat, one fixed row per provider, stamped on every
 * RECEIVED webhook — even an ignored `TEST`, which is what proves the delivery
 * pipe alive. The admin billing view reads it for a silence warning, so a dead
 * provider webhook is visible before a user complains.
 *
 * Not user-keyed, so the per-user purge never touches it.
 */
export class WebhookHealthRepository extends BaseRepository {
  protected tableName = "billing_webhook_health";

  /** Stamp receipt of a provider webhook. Best-effort: callers wrap this in a
   *  try/catch so a heartbeat write can never fail the webhook itself. */
  async stamp(
    provider: BillingProviderKind,
    meta: { eventType?: string; eventId?: string } = {},
  ): Promise<void> {
    await this.db.query(
      `UPSERT type::record('billing_webhook_health', $p) MERGE $data;`,
      {
        p: provider,
        data: {
          provider,
          lastReceivedAt: new Date().toISOString(),
          lastEventType: meta.eventType ?? null,
          lastEventId: meta.eventId ?? null,
        },
      },
    );
  }

  async all(): Promise<WebhookHealthRow[]> {
    const rows = await this.findMany();
    return rows as unknown as WebhookHealthRow[];
  }
}

/**
 * Append-only per-user billing timeline (#131): our own normalized history of
 * every entitlement transition, so a web → store move reads as one story.
 *
 * The caller builds the composite id from userId + provider + eventId + status +
 * expiry, which makes replays idempotent — a retried webhook CREATEs the same id
 * and is swallowed.
 *
 * Retained through account deletion for money-safety, so it is NEVER in the
 * per-user purge set.
 */
export class BillingTimelineRepository extends BaseRepository {
  protected tableName = "billing_timeline";

  /** Append one transition. Best-effort + idempotent: a duplicate composite id
   *  throws on CREATE and is swallowed, so a caller can fire this after every
   *  write with no dedup bookkeeping. Callers ALSO .catch() — a timeline write
   *  must never break a money path. */
  async append(row: BillingTimelineEvent): Promise<void> {
    const { id, userId, ...rest } = row;
    if (!id) return;
    try {
      await this.db.query(
        `CREATE type::record('billing_timeline', $id) CONTENT $data;`,
        { id, data: { ...rest, user: userId } },
      );
    } catch {
      /* duplicate id — this transition is already recorded (replay) */
    }
  }

  /** Reverse-chron page for one user. `before` is an ISO `at` cursor (exclusive);
   *  fetches `limit + 1` so the caller can tell whether an older page remains. */
  async listByUser(
    userId: string,
    opts: { limit: number; before?: string },
  ): Promise<BillingTimelineEvent[]> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT *, meta::id(id) AS id, user AS userId FROM billing_timeline
         WHERE user = $uid ${opts.before ? "AND at < $before" : ""}
         ORDER BY at DESC LIMIT $lim;`,
      { uid: userId, before: opts.before ?? null, lim: opts.limit + 1 },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as BillingTimelineEvent] : [];
    });
  }
}

/**
 * Per-user token metering, keyed `ai_usage:[userId, day]` with `day` a UTC
 * "YYYY-MM-DD". Distinct from the global `llm_metric` table, which has no
 * userId.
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
 * Admin-issued access/discount codes, redeemed into a `comp` entitlement source
 * with no card and no provider — the reviewer and tester bypass.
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
 * The admin-managed billing and limits singletons over the shared `config`
 * table. Reads return the RAW stored object; the service applies zod defaults,
 * so a partially-filled config is safe only once it has been through them.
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
  /** Atomic single-statement add to the runtime sandbox allowlist — no
   *  read-modify-write window for a concurrent toggle/save to clobber. */
  async addSandboxUser(userId: string): Promise<void> {
    await this.db.query(
      `UPSERT type::record('config', 'billing') SET
         sandboxUserIds = array::distinct((sandboxUserIds ?? []) + [$id]),
         updatedAt = $now;`,
      { id: userId, now: new Date().toISOString() },
    );
  }
  /** Atomic single-statement remove (see addSandboxUser). */
  async removeSandboxUser(userId: string): Promise<void> {
    await this.db.query(
      `UPSERT type::record('config', 'billing') SET
         sandboxUserIds = array::complement(sandboxUserIds ?? [], [$id]),
         updatedAt = $now;`,
      { id: userId, now: new Date().toISOString() },
    );
  }
  getLimits(): Promise<Record<string, unknown> | null> {
    return this.getKey("limits");
  }
  setLimits(data: Partial<LimitsConfig>): Promise<void> {
    return this.setKey("limits", data as Record<string, unknown>);
  }
}
