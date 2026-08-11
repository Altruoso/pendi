// Billing and entitlement, provider-agnostic, plus the store attribution
// that ties a transaction to an account.

import { z } from "zod";

// ── Billing & entitlement ────────────────────────────────────────────────────
// The paywall gates ONLY Pendi-hosted AI. BYOK + on-device (local) are exempt.
// One `subscription:<userId>` record is the single source of truth; every AI
// gate reads only it. Providers (Dodo, RevenueCat, comp-codes, future Stripe)
// normalize their events into this shape — see `NormalizedSubEvent`.

/** Lifecycle status a subscription source can be in. Provider-agnostic. */
export const SubStatus = z.enum([
  "trialing",
  "active",
  "grace", // dunning / billing-issue window; access RETAINED until graceUntil
  "paused", // Android SUBSCRIPTION_PAUSED
  "refunded", // immediate revoke
  "disputed", // chargeback opened → immediate revoke
  "canceled", // cancel scheduled; access kept until period end
  "expired",
]);
export type SubStatus = z.infer<typeof SubStatus>;

/** The user-facing tier, derived from the active source(s). */
export const SubTier = z.enum(["free", "trial", "paid", "comp"]);
export type SubTier = z.infer<typeof SubTier>;

/** Which billing backend an entitlement source came from. */
export const BillingProviderKind = z.enum(["dodo", "rc", "comp", "stripe"]);
export type BillingProviderKind = z.infer<typeof BillingProviderKind>;

/** Providers that represent a PAID billing method (everything except `comp`, a
 *  reviewer/promo grant). A source from one of these owns billing for the
 *  single-biller exclusivity gate — key off this, never an inline
 *  `!== 'dodo' && !== 'rc'` (which silently treats a new paid provider as free). */
export const PAID_PROVIDERS: readonly BillingProviderKind[] = [
  "dodo",
  "rc",
  "stripe",
];
export const isPaidProvider = (
  k: BillingProviderKind | null | undefined,
): boolean => !!k && PAID_PROVIDERS.includes(k);

/** The platform a user can actively manage their subscription on. */
export const ManagementPlatform = z.enum(["web", "ios", "android", "none"]);
export type ManagementPlatform = z.infer<typeof ManagementPlatform>;

/** A store platform that sells the in-app subscription (the axis a store
 *  product id is keyed by — NOT the store brand `appstore`/`playstore`). */
export const StorePlatform = z.enum(["ios", "android"]);
export type StorePlatform = z.infer<typeof StorePlatform>;

/** Fields every provider source normalizes to, so `isSourceActive` is uniform. */
const SubSourceBase = {
  status: SubStatus,
  /** Effective access-until (ISO). Access is retained until this instant. */
  expiresAt: z.iso.datetime().optional(),
  /** Dunning/grace window end (ISO); takes precedence over expiresAt in grace. */
  graceUntil: z.iso.datetime().optional(),
  updatedAt: z.iso.datetime().optional(),
};

/** Set on a REPEAT (or abuse) identity's trial source: the free-trial window
 *  grants NO access (one free trial per identity, ever), so entitlement begins
 *  only when the first real charge posts (status → active). Keeps a returning
 *  customer able to subscribe and pay, without handing out a second freebie. */
const noFreeTrialField = { noFreeTrial: z.boolean().optional() };

/** Server-owned bound on a trialing source's FREE access (ISO): the end of the
 *  identity's ONE trial window (`trialStartedAt + trialDays`). A first-ever
 *  activation stamps a fresh full window; a returning identity inside its
 *  window resumes the ORIGINAL end (never a fresh 7 days). Once the first
 *  charge posts (status → active) it stops mattering. Distinct from
 *  `noFreeTrial`, which withholds ALL free access. */
const trialAccessField = { trialAccessUntil: z.iso.datetime().optional() };

/**
 * A single billing source on the subscription record — provider-agnostic. Every
 * source shares `SubSourceBase`; provider-specific fields are optional and set
 * only by the relevant adapter (web/desktop sets `customerId`/`currentPeriodEnd`/
 * `cancelAtPeriodEnd`; a store sets `store`/`multiStore`; a comp sets `code`/
 * `kind`). Keyed by `BillingProviderKind` in `SubscriptionRecord.sources`, so a
 * NEW provider is a new key, never a new field on the record.
 */
export const SubSource = z.object({
  ...SubSourceBase,
  ...noFreeTrialField,
  ...trialAccessField,
  customerId: z.string().optional(),
  subId: z.string().optional(),
  trialEndsAt: z.iso.datetime().optional(),
  currentPeriodEnd: z.iso.datetime().optional(),
  cancelAtPeriodEnd: z.boolean().optional(),
  /** Store field (store sources): app_store | play_store | mac_app_store | … */
  store: z.string().optional(),
  /** Set at reconcile when a store reports MORE THAN ONE live subscription for
   *  this user (family sharing / cross-store races) — duplicate billing the
   *  admin should resolve. Refreshed on every reconcile. */
  multiStore: z.boolean().optional(),
  /** Comp (access-/discount-code) sources only: the redeemed code + its kind. */
  code: z.string().optional(),
  kind: z.enum(["free_forever", "free_days", "percent_off"]).optional(),
});
export type SubSource = z.infer<typeof SubSource>;

/**
 * The single source of truth, keyed `subscription:<userId>`. `aiEntitled` is a
 * DERIVED mirror = any source active; never set it by hand — recompute it from
 * the sources on every write.
 */
export const SubscriptionRecord = z.object({
  id: z.string().optional(), // meta::id(id) === userId
  tier: SubTier,
  aiEntitled: z.boolean(),
  /** Billing sources keyed by provider (`dodo`/`rc`/`comp`/`stripe`/…). A source
   *  is present only when the user has (or had) that provider; a new provider is
   *  a new KEY, not a new record field. Replaces the old named dodo/rc/comp
   *  slots. */
  sources: z.partialRecord(BillingProviderKind, SubSource).optional(),
  /** Which pre-charge reminder buckets already fired this trial. */
  remindersSent: z.array(z.enum(["d3", "d2", "d1", "d0"])).optional(),
  /** The platform the user actively subscribed on (management routing). */
  managementPlatform: ManagementPlatform.optional(),
  updatedAt: z.iso.datetime().optional(),
});
export type SubscriptionRecord = z.infer<typeof SubscriptionRecord>;

/** The concept a billing timeline row represents — named for the lifecycle
 *  event, never the provider (a `dodo`/`rc`/`stripe` refund is all `refund`).
 *  `reconciled` is our own local drift-heal, not a provider event. */
export const BillingTimelineType = z.enum([
  "purchase",
  "renewal",
  "cancel",
  "uncancel",
  "refund",
  "dispute",
  "grace",
  "expire",
  "transfer",
  "product_change",
  "comp_grant",
  "comp_revoke",
  "reconciled",
]);
export type BillingTimelineType = z.infer<typeof BillingTimelineType>;

/** Where a timeline row came from: a provider webhook, a reconcile (live GET or
 *  local recompute), an admin action, or a cron. */
export const BillingTimelineOrigin = z.enum([
  "webhook",
  "reconcile",
  "admin",
  "cron",
]);
export type BillingTimelineOrigin = z.infer<typeof BillingTimelineOrigin>;

/**
 * The normalized event every provider adapter produces from a webhook or an
 * IAP validation. `EntitlementService.applyEvent` is the ONLY consumer.
 */
export const NormalizedSubEvent = z.object({
  provider: BillingProviderKind,
  userId: z.string(),
  status: SubStatus,
  currentPeriodEnd: z.iso.datetime().optional(),
  expiresAt: z.iso.datetime().optional(),
  graceUntil: z.iso.datetime().optional(),
  trialEndsAt: z.iso.datetime().optional(),
  cancelAtPeriodEnd: z.boolean().optional(),
  customerId: z.string().optional(),
  subId: z.string().optional(),
  store: z.string().optional(),
  /** Stable provider event id — backs two-phase idempotency. */
  eventId: z.string(),
  /** Production vs sandbox — sandbox never grants prod entitlement. */
  environment: z.enum(["production", "sandbox"]),
  /** True ONLY for an explicit payment-revocation reversal (Dodo dispute won /
   *  RC refund reversed). It alone lifts a sticky refunded/disputed source and
   *  clears the abuse flag — a routine active/renewal (or a bare reconcile-GET)
   *  never does. */
  reversal: z.boolean().optional(),
  /** True for an event that proves the store took a genuinely NEW charge (RC
   *  INITIAL_PURCHASE) or moved a live sub onto this account (RC TRANSFER-to).
   *  It lifts a sticky refunded/disputed source — RC's subId is the PRODUCT id,
   *  identical across every purchase a user ever makes, so the "different
   *  subId" escape can never fire for a store re-purchase and a re-subscribing
   *  refunded user would otherwise be charged with no access forever. Unlike
   *  `reversal` it NEVER clears the abuse flag (a fresh purchase does not
   *  un-prove a chargeback). */
  freshPurchase: z.boolean().optional(),
  /** RC reconcile only: MORE THAN ONE live store subscription backs this user
   *  (family sharing / cross-store races) — mirrored onto `RcSource.multiStore`
   *  so the duplicate-billing alert can fire. */
  multiStore: z.boolean().optional(),
  /** RC reconcile only: the subscriber holds a LIVE store subscription while
   *  the entitlement grants nothing — the product is not attached to the
   *  entitlement (or the entitlement id is wrong), so the store keeps charging
   *  a user reconcile writes as `expired`. Observability only (the write stays
   *  honest to the entitlement); surfaces the `store_unmapped_sub` alert. */
  unmappedLiveSub: z.boolean().optional(),
  /** Charge amount in MINOR units (e.g. 1000 = $10.00), when the event carries
   *  one. Timeline/observability only — the entitlement logic never reads it, so
   *  the money paths are untouched. Normalized to minor units by the adapter. */
  amount: z.number().int().optional(),
  /** ISO 4217 currency for `amount`. */
  currency: z.string().optional(),
  /** The adapter's faithful timeline classification when it knows it (e.g. a RC
   *  `INITIAL_PURCHASE` → `purchase`). The capture hook falls back to a
   *  status-transition heuristic when absent. */
  timelineType: BillingTimelineType.optional(),
  /** Skip the per-user timeline row for this event — set by an adapter for a
   *  REDUNDANT delivery that carries no distinct transition (e.g. Dodo's
   *  `payment.succeeded` / generic `subscription.updated`, which re-affirm an
   *  activation the `subscription.active`/`.renewed` event already recorded).
   *  Entitlement still applies the event; only the timeline is spared a
   *  duplicate/conflicting row. Never set for a real state change. */
  timelineSuppress: z.boolean().optional(),
  /** A STATUS-ONLY assertion whose payload does NOT carry authoritative
   *  subscription state (period-end, cancel-at-period-end, trial window) — e.g.
   *  a Dodo `payment.succeeded` (a Payment object) or `dunning.recovered` (a
   *  DunningAttempt object), neither of which is a subscription snapshot. The
   *  writer merges ONLY the status (and the grace window) and MUST NOT touch the
   *  fields the event can't speak to, so an incomplete delivery can never delete
   *  a known `expiresAt` / un-schedule a cancel. A full subscription snapshot
   *  (any webhook whose data is a Subscription, or a reconcile-via-GET) is never
   *  partial and rewrites the whole source. */
  partial: z.boolean().optional(),
});
export type NormalizedSubEvent = z.infer<typeof NormalizedSubEvent>;

/**
 * One append-only row in the per-user billing timeline (#131) — our own
 * normalized history of what the entitlement engine did, so a web→store move
 * reads as one continuous story. Keyed by `provider` (BillingProviderKind) +
 * the `store` axis + `origin`; NEVER a per-provider column, so a new provider is
 * a new enum value, not a schema change. Retained through account deletion for
 * money-safety.
 */
export const BillingTimelineEvent = z.object({
  id: z.string().optional(), // meta::id(id) — the composite idempotency key
  userId: z.string(),
  at: z.iso.datetime(),
  provider: BillingProviderKind,
  /** Store axis (app_store | play_store | web | …) when relevant; never a brand
   *  branch — the value is carried, not switched on. */
  store: z.string().optional(),
  type: BillingTimelineType,
  status: SubStatus,
  /** The source's status BEFORE this transition, for feed fidelity. */
  fromStatus: SubStatus.optional(),
  environment: z.enum(["production", "sandbox"]),
  /** Charge amount in MINOR units when carried (see NormalizedSubEvent.amount). */
  amount: z.number().int().optional(),
  currency: z.string().optional(),
  origin: BillingTimelineOrigin,
  note: z.string().optional(),
});
export type BillingTimelineEvent = z.infer<typeof BillingTimelineEvent>;

/** One entry in the merged admin timeline feed: either a provider/engine event
 *  (`source: 'event'`) or an admin action pulled from the audit log
 *  (`source: 'admin'`). */
export const UserTimelineEntry = z.object({
  id: z.string(),
  at: z.iso.datetime(),
  source: z.enum(["event", "admin"]),
  type: z.string(), // BillingTimelineType, or an admin action label
  provider: BillingProviderKind.optional(),
  store: z.string().optional(),
  status: SubStatus.optional(),
  fromStatus: SubStatus.optional(),
  environment: z.enum(["production", "sandbox"]).optional(),
  amount: z.number().int().optional(),
  currency: z.string().optional(),
  origin: BillingTimelineOrigin,
  note: z.string().optional(),
  /** Admin entries only: who performed the action. */
  adminEmail: z.string().optional(),
});
export type UserTimelineEntry = z.infer<typeof UserTimelineEntry>;

/** A page of the merged per-user timeline; `nextBefore` is the `at` cursor for
 *  the next (older) page, present only when more rows remain. */
export const UserTimelineView = z.object({
  userId: z.string(),
  entries: z.array(UserTimelineEntry),
  nextBefore: z.iso.datetime().optional(),
});
export type UserTimelineView = z.infer<typeof UserTimelineView>;

/** A source's active-ness. Pure + shared by client and server. Refund/dispute
 *  are an immediate-revoke override regardless of any remaining expiry. */
export function isSourceActive(
  s:
    | { status: SubStatus; expiresAt?: string; graceUntil?: string }
    | undefined
    | null,
  nowMs: number,
): boolean {
  if (!s) return false;
  if (s.status === "refunded" || s.status === "disputed") return false;
  // `paused` (Android): the pause takes effect when the PAID period ends, so
  // access is retained until `graceUntil ?? expiresAt` — the user paid for it.
  // A boundless pause (no known end) fails CLOSED: unlike `active`, a paused
  // sub is not being billed, so an unbounded grant would never expire.
  if (s.status === "paused") {
    const until = s.graceUntil ?? s.expiresAt;
    return !!until && nowMs < Date.parse(until);
  }
  // `canceled` = cancellation SCHEDULED — access is retained until the paid
  // period ends (the `now < until` check below gates it).
  if (
    !(
      s.status === "active" ||
      s.status === "trialing" ||
      s.status === "grace" ||
      s.status === "canceled"
    )
  )
    return false;
  const until = s.graceUntil ?? s.expiresAt;
  if (!until) return true; // active with no known expiry → treat as active
  return nowMs < Date.parse(until);
}

/**
 * Whether the entitlement view shows a PAID billing method (Dodo or a store
 * via RevenueCat) that hasn't fully ENDED — the client-side single-biller
 * exclusivity gate: while this is true, no OTHER billing method may open a
 * checkout/payment sheet. Deliberately WIDER than access-oriented activeness:
 * a scheduled cancellation (`canceled`) still owns billing until its period
 * truly lapses, and a `paused` store sub (Android) counts as UNENDED even with
 * no known expiry — a pause can resume billing, so starting a second method
 * would double-bill (the exact opposite fail-direction from `isSourceActive`,
 * which fails closed on granting access). Comp never counts: a promo/reviewer
 * grant must not stop a real paid signup.
 */
export function entitlementHasActivePaidSource(
  dto:
    | Pick<EntitlementDTO, "source" | "status" | "expiresAt">
    | undefined
    | null,
  nowMs: number,
): boolean {
  if (!dto) return false;
  if (!isPaidProvider(dto.source)) return false;
  const s = dto.status;
  if (
    !(
      s === "trialing" ||
      s === "active" ||
      s === "grace" ||
      s === "canceled" ||
      s === "paused"
    )
  )
    return false;
  // Paused = billing suspended but the method still owns the subscription —
  // unended regardless of (or without) an expiry.
  if (s === "paused") return true;
  if (!dto.expiresAt) return true; // live with no known end → still owns billing
  return nowMs < Date.parse(dto.expiresAt);
}

/** Rolling token-usage summary surfaced to the client (for the warm
 *  "limit reached" state, never an upgrade paywall). The budget is a SLIDING
 *  `periodDays` window, not a counter that zeroes on a date: usage ages out
 *  continuously, so the client shows the window length and never a fake reset
 *  time. */
export const UsageSummary = z.object({
  tokensUsed: z.number(),
  tokenBudget: z.number().nullable(),
  /** Length of the rolling usage window in days (admin-tunable per tier). */
  periodDays: z.number(),
  exhausted: z.boolean(),
});
export type UsageSummary = z.infer<typeof UsageSummary>;

/** `GET /subscription` — the client's authoritative entitlement view. The
 *  client refetches this on every `subscription.changed` SSE. */
export const EntitlementDTO = z.object({
  aiEntitled: z.boolean(),
  tier: SubTier,
  status: SubStatus.optional(),
  /** The active source, if any. */
  source: BillingProviderKind.optional(),
  /** Where the sub lives (global entitlement). */
  managementPlatform: ManagementPlatform,
  /** Where THIS client can self-manage; "none" ⇒ show read-only + email link. */
  manageOn: ManagementPlatform,
  expiresAt: z.iso.datetime().optional(),
  trialEndsAt: z.iso.datetime().optional(),
  cancelAtPeriodEnd: z.boolean().optional(),
  /** Whether this identity may still start (or resume) its ONE free trial:
   *  never trialed, or still inside the single 7-day window its first
   *  activation opened. False once the window is spent or the identity is
   *  refund/dispute-flagged. Only set while the user is Free; a returning
   *  Free user inside the window sees `trialEndsAt` = the ORIGINAL window end. */
  trialEligible: z.boolean().optional(),
  /** Dunning/grace copy, e.g. "update your card to keep Pendi AI". */
  billingWarning: z.string().optional(),
  /** True when both a Dodo and a store sub are active (double-billing). */
  duplicateBilling: z.boolean().optional(),
  usage: UsageSummary.optional(),
});
export type EntitlementDTO = z.infer<typeof EntitlementDTO>;

/** A resolved price (minor units, e.g. 1000 = $10.00). */
export const BillingPrice = z.object({
  amount: z.number(),
  currency: z.string(),
  interval: z.enum(["month", "year"]).default("month"),
});
export type BillingPrice = z.infer<typeof BillingPrice>;

/** `config:billing` — admin-managed pricing. Flat $10/mo now; `regions` +
 *  `providerRefs` make regional pricing a DATA change later, not a code change. */
export const BillingConfig = z.object({
  plan: z.string().default("personal"),
  trialDays: z.number().default(7),
  default: BillingPrice,
  /** Region code → price. Resolved by user region, falling back to `default`. */
  regions: z.record(z.string(), BillingPrice).default({}),
  providerRefs: z
    .object({
      dodo: z
        .object({
          productId: z.string().optional(),
          priceIds: z.record(z.string(), z.string()).optional(),
        })
        .optional(),
    })
    .default({}),
  /** Store product ids keyed by STORE PLATFORM (ios/android), not the store
   *  brand — a new store is a new key. Distinct from `providerRefs` (payment
   *  providers): the platform is the axis a mobile client queries StoreKit/Play
   *  with. */
  storeRefs: z
    .partialRecord(
      StorePlatform,
      z.object({ productId: z.string().optional() }),
    )
    .default({}),
  enabled: z.boolean().default(true),
  /** QA escape hatch: userIds allowed to gain entitlement from SANDBOX store
   *  receipts in PRODUCTION (license-tester purchases are always sandbox).
   *  Admin-managed at runtime — unioned with the BILLING_SANDBOX_USER_IDS env
   *  seed. Never exposed through PublicBillingConfig. */
  sandboxUserIds: z.array(z.string()).default([]),
  updatedAt: z.iso.datetime().optional(),
});
export type BillingConfig = z.infer<typeof BillingConfig>;

/** `GET /config/billing` — the public slice the checkout UI needs. The store
 *  product ids let a mobile client (IAP bridge present) query StoreKit / Play
 *  for the product instead of hardcoding the id. */
export const PublicBillingConfig = z.object({
  trialDays: z.number(),
  price: BillingPrice,
  enabled: z.boolean(),
  /** Store product ids keyed by platform (ios/android) — a mobile client reads
   *  `storeProductIds[platform]` to query StoreKit/Play, no brand-named field. */
  storeProductIds: z.partialRecord(StorePlatform, z.string()).optional(),
});
export type PublicBillingConfig = z.infer<typeof PublicBillingConfig>;

/** Per-tier token limits. Generous / abuse-only; admin-tunable without redeploy. */
export const TierLimits = z.object({
  /** Rolling token budget per period; null = unlimited. */
  tokenBudget: z.number().nullable().default(null),
  /** Rolling-window length in days. */
  periodDays: z.number().default(30),
  /** Cheap per-minute request burst cap. */
  burstPerMinute: z.number().default(30),
});
export type TierLimits = z.infer<typeof TierLimits>;

/** `config:limits` — token budgets keyed by tier. */
export const LimitsConfig = z.object({
  free: TierLimits,
  trial: TierLimits,
  paid: TierLimits,
  comp: TierLimits,
  updatedAt: z.iso.datetime().optional(),
});
export type LimitsConfig = z.infer<typeof LimitsConfig>;

/** Access/discount code kinds an admin can issue. */
export const AccessCodeKind = z.enum([
  "free_forever",
  "free_days",
  "percent_off",
]);
export type AccessCodeKind = z.infer<typeof AccessCodeKind>;

/** An admin-issued access/discount code (reviewer & tester bypass). */
export const AccessCode = z.object({
  id: z.string().optional(),
  code: z.string(),
  kind: AccessCodeKind,
  /** free_days → number of days; percent_off → 1-100. */
  value: z.number().optional(),
  maxRedemptions: z.number().optional(),
  redemptions: z.number().default(0),
  expiresAt: z.iso.datetime().optional(),
  note: z.string().optional(),
  revoked: z.boolean().default(false),
  createdAt: z.iso.datetime().optional(),
  createdBy: z.string().optional(),
});
export type AccessCode = z.infer<typeof AccessCode>;

/** `POST /billing/redeem-code`. */
export const RedeemCodeRequest = z.object({ code: z.string().min(1) });
export type RedeemCodeRequest = z.infer<typeof RedeemCodeRequest>;

// ── IAP account attribution (StoreKit appAccountToken / Play obfuscated id) ──
// StoreKit only accepts a UUID, so the client derives one DETERMINISTICALLY
// from the Pendi userId (UUIDv5 under this fixed namespace) — the same user
// always attributes to the same token, letting the server correlate a bare
// store transaction back to the account AND verify a submitted receipt was
// bought by the signed-in user. Shared here so client and server can never
// drift; the constant is pinned byte-identical by a test.

export const PENDI_IAP_NAMESPACE = "9f2c1af4-52fd-4f6b-9a83-6c5c5d9f6c21";

/** WebCrypto/TextEncoder reached structurally through globalThis: this package
 *  compiles with the bare ES lib (no DOM, no node types), but both globals
 *  exist at runtime in every supported environment (browsers, WebViews,
 *  node >= 19). */
type IapGlobals = {
  crypto: {
    subtle: { digest(alg: string, data: Uint8Array): Promise<ArrayBuffer> };
  };
  TextEncoder: new () => { encode(s: string): Uint8Array };
};

/** RFC 4122 v5 (SHA-1, name-based) UUID via WebCrypto — byte-identical on the
 *  browser (app-core) and node (API), which is the whole point. */
export async function uuidV5(name: string, namespace: string): Promise<string> {
  const g = globalThis as unknown as IapGlobals;
  const ns = namespace.replace(/-/g, "");
  const nsBytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++)
    nsBytes[i] = parseInt(ns.slice(i * 2, i * 2 + 2), 16);
  const nameBytes = new g.TextEncoder().encode(name);
  const data = new Uint8Array(nsBytes.length + nameBytes.length);
  data.set(nsBytes);
  data.set(nameBytes, nsBytes.length);
  const hash = new Uint8Array(await g.crypto.subtle.digest("SHA-1", data));
  const b = hash.slice(0, 16);
  b[6] = (b[6] & 0x0f) | 0x50; // version 5
  b[8] = (b[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** `POST /billing/iap/validate` — the client asks the server to reconcile its
 *  store purchase via RevenueCat (the server never trusts the client receipt). */
export const IapValidateRequest = z.object({
  platform: z.enum(["ios", "android", "macos"]),
  productId: z.string().optional(),
  /** The store receipt to register with RevenueCat before reconciling: the
   *  StoreKit 2 signed transaction (JWS) on Apple, the purchase token on Play.
   *  There is no client RC SDK, so a FRESH purchase must carry it — without it
   *  the endpoint only re-reads state RC already knows. */
  fetchToken: z.string().optional(),
});
export type IapValidateRequest = z.infer<typeof IapValidateRequest>;
