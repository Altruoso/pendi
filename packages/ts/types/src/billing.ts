// Billing and entitlement, provider-agnostic, plus the store attribution
// that ties a transaction to an account.

import { z } from "zod";

// The paywall gates ONLY Pendi-hosted AI; BYOK and on-device are exempt. One
// `subscription:<userId>` record is the single source of truth and every AI gate
// reads only it. docs/BILLING.md argues the model, docs/BILLING_TRANSITIONS.md
// the platform moves, docs/WEBHOOK_EVENTS.md the dashboard config.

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

/** Providers that represent a PAID billing method — everything except `comp`, a
 *  reviewer/promo grant. Key off this, never an inline brand comparison, which
 *  silently treats a new paid provider as free. */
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
 *  only when the first real charge posts (status → active). */
const noFreeTrialField = { noFreeTrial: z.boolean().optional() };

/** Server-owned bound on a trialing source's FREE access (ISO): the end of the
 *  identity's ONE trial window. A returning identity inside its window resumes
 *  the ORIGINAL end, never a fresh one. Withholds a DURATION; `noFreeTrial`
 *  withholds all free access. See docs/BILLING.md §"One free trial per
 *  identity, ever". */
const trialAccessField = { trialAccessUntil: z.iso.datetime().optional() };

/**
 * One billing source on the subscription record. Most fields below are written
 * by one adapter family only and left absent by the others — a source is not a
 * shape any single provider fills in full. docs/BILLING.md §"One record, many
 * providers".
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
   *  this user. Refreshed on every reconcile, so it clears itself. */
  multiStore: z.boolean().optional(),
  /** Comp sources only: the redeemed code and its kind. */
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
  /** Present for a provider the user has OR HAD, so presence is not
   *  entitlement — read `isSourceActive`. */
  sources: z.partialRecord(BillingProviderKind, SubSource).optional(),
  /** Which pre-charge reminder buckets already fired this trial. */
  remindersSent: z.array(z.enum(["d3", "d2", "d1", "d0"])).optional(),
  /** The platform the user actively subscribed on (management routing). */
  managementPlatform: ManagementPlatform.optional(),
  updatedAt: z.iso.datetime().optional(),
});
export type SubscriptionRecord = z.infer<typeof SubscriptionRecord>;

/** The concept a billing timeline row represents, named for the lifecycle event
 *  and never the provider. `reconciled` is Pendi's own drift-heal rather than
 *  anything a provider sent. */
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
  /** True ONLY for an explicit payment-revocation reversal (a dispute won, a
   *  refund reversed). It alone lifts a sticky refunded/disputed source AND
   *  clears the abuse flag — a routine active/renewal, or a bare reconcile-GET,
   *  never does. */
  reversal: z.boolean().optional(),
  /** True for an event proving the store took a genuinely NEW charge, or moved
   *  a live sub onto this account. Lifts a sticky refunded/disputed source but
   *  NEVER clears the abuse flag. Without it a re-subscribing refunded user is
   *  charged with no access forever — docs/BILLING.md §"Revocation is sticky,
   *  and only two things lift it". */
  freshPurchase: z.boolean().optional(),
  /** Reconcile only: MORE THAN ONE live store subscription backs this user
   *  (family sharing, cross-store races) — mirrored onto the source so the
   *  duplicate-billing alert can fire. */
  multiStore: z.boolean().optional(),
  /** Reconcile only: a LIVE store subscription against an entitlement that
   *  grants nothing, so the store keeps charging someone reconcile writes as
   *  `expired`. Observability only — the write stays honest to the
   *  entitlement. */
  unmappedLiveSub: z.boolean().optional(),
  /** MINOR units (1000 = $10.00). Timeline only — entitlement never reads it. */
  amount: z.number().int().optional(),
  /** ISO 4217 currency for `amount`. */
  currency: z.string().optional(),
  /** The adapter's faithful timeline classification when it knows it. The
   *  capture hook falls back to a status-transition heuristic when absent. */
  timelineType: BillingTimelineType.optional(),
  /** Skip the per-user timeline row: set by an adapter for a REDUNDANT delivery
   *  carrying no distinct transition, never for a real state change.
   *  Entitlement still applies the event; only the timeline is spared a
   *  duplicate row. */
  timelineSuppress: z.boolean().optional(),
  /** A STATUS-ONLY assertion whose payload does NOT carry authoritative
   *  subscription state (period-end, cancel-at-period-end, trial window). The
   *  writer merges ONLY the status and the grace window, and MUST NOT touch the
   *  fields the event can't speak to — otherwise an incomplete delivery deletes
   *  a known `expiresAt` or un-schedules a cancel. Any subscription snapshot
   *  (a Subscription-shaped webhook, a reconcile-via-GET) is never partial and
   *  rewrites the whole source. See docs/BILLING.md §"Not every delivery is a
   *  snapshot". */
  partial: z.boolean().optional(),
});
export type NormalizedSubEvent = z.infer<typeof NormalizedSubEvent>;

/**
 * One append-only row in the per-user billing timeline (#131) — Pendi's own
 * history of what the entitlement engine did, not a provider's.
 * **RETAINED THROUGH ACCOUNT DELETION** for money-safety, unlike every other
 * user-keyed row. docs/BILLING.md §"The timeline: our history, not a
 * provider's".
 */
export const BillingTimelineEvent = z.object({
  id: z.string().optional(), // meta::id(id) — the composite idempotency key
  userId: z.string(),
  at: z.iso.datetime(),
  provider: BillingProviderKind,
  /** Carried, never switched on. */
  store: z.string().optional(),
  type: BillingTimelineType,
  status: SubStatus,
  /** The source's status BEFORE this transition. */
  fromStatus: SubStatus.optional(),
  environment: z.enum(["production", "sandbox"]),
  /** MINOR units — see {@link NormalizedSubEvent}.`amount`. */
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
 * The single-biller gate: while this is true, no OTHER billing method may open
 * a checkout sheet.
 *
 * Deliberately WIDER than access-activeness and fails the OPPOSITE way from
 * {@link isSourceActive} — a `paused` store sub counts as unended even with no
 * known expiry, because a pause can resume billing and a second method would
 * then double-bill. docs/BILLING.md §"Two questions about 'active', two
 * directions to fail".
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
  if (s === "paused") return true;
  if (!dto.expiresAt) return true; // live with no known end → still owns billing
  return nowMs < Date.parse(dto.expiresAt);
}

/** Rolling token-usage summary. The budget is a SLIDING `periodDays` window,
 *  not a counter that zeroes on a date, so a client must show the window length
 *  rather than invent a reset time. */
export const UsageSummary = z.object({
  tokensUsed: z.number(),
  tokenBudget: z.number().nullable(),
  periodDays: z.number(),
  exhausted: z.boolean(),
});
export type UsageSummary = z.infer<typeof UsageSummary>;

/** `GET /subscription` — the client's authoritative entitlement view, refetched
 *  on every `subscription.changed` SSE. */
export const EntitlementDTO = z.object({
  aiEntitled: z.boolean(),
  tier: SubTier,
  status: SubStatus.optional(),
  /** The active source, if any. */
  source: BillingProviderKind.optional(),
  /** Where the subscription lives, globally. */
  managementPlatform: ManagementPlatform,
  /** Where THIS client can self-manage; "none" ⇒ read-only plus an email link. */
  manageOn: ManagementPlatform,
  expiresAt: z.iso.datetime().optional(),
  trialEndsAt: z.iso.datetime().optional(),
  cancelAtPeriodEnd: z.boolean().optional(),
  /** Whether this identity may still start (or resume) its ONE free trial:
   *  never trialed, or still inside the window its first activation opened.
   *  False once the window is spent or the identity is refund/dispute-flagged.
   *  Only set while the user is Free; a RETURNING Free user inside the window
   *  sees `trialEndsAt` = the ORIGINAL window end. */
  trialEligible: z.boolean().optional(),
  /** Dunning/grace copy, e.g. "update your card to keep Pendi AI". */
  billingWarning: z.string().optional(),
  /** True when two paid providers are active at once — the user is being
   *  charged twice. */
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

/** `config:billing` — admin-managed pricing, so a region or a product id is a
 *  DATA change and never a deploy. docs/BILLING.md §"Config: pricing, product
 *  ids, and the sandbox escape hatch". */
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
  /** Keyed by PLATFORM, which is a different axis from `providerRefs`'s payment
   *  provider — a store product id belongs to ios/android, not to a biller. */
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

/** `GET /config/billing` — the public slice the checkout UI needs. */
export const PublicBillingConfig = z.object({
  trialDays: z.number(),
  price: BillingPrice,
  enabled: z.boolean(),
  /** What a mobile client queries StoreKit/Play with, rather than hardcoding. */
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

// StoreKit's appAccountToken only accepts a UUID, so the client derives one
// DETERMINISTICALLY from the Pendi userId (UUIDv5 under this namespace) and the
// server can correlate a bare store transaction back to an account. Changing
// the namespace orphans every token already in the stores; `iap-token.test.ts`
// pins it. docs/BILLING.md §"Attributing a store purchase without a client SDK".

export const PENDI_IAP_NAMESPACE = "9f2c1af4-52fd-4f6b-9a83-6c5c5d9f6c21";

/** WebCrypto/TextEncoder reached structurally through globalThis: this package
 *  compiles with the bare ES lib (no DOM, no node types), while both globals
 *  exist at runtime everywhere Pendi runs (browsers, WebViews, node >= 19). */
type IapGlobals = {
  crypto: {
    subtle: { digest(alg: string, data: Uint8Array): Promise<ArrayBuffer> };
  };
  TextEncoder: new () => { encode(s: string): Uint8Array };
};

/** RFC 4122 v5 (SHA-1, name-based) UUID — byte-identical on the browser and on
 *  node, which is what lets both sides derive the same attribution token. */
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

/** `POST /billing/iap/validate` — asks the server to reconcile a store purchase
 *  with the provider; the client's own receipt is never trusted. */
export const IapValidateRequest = z.object({
  platform: z.enum(["ios", "android", "macos"]),
  productId: z.string().optional(),
  /** The store receipt to register before reconciling: the StoreKit 2 signed
   *  transaction (JWS) on Apple, the purchase token on Play. A FRESH purchase
   *  must carry it — without it the endpoint only re-reads state the provider
   *  already knows. */
  fetchToken: z.string().optional(),
});
export type IapValidateRequest = z.infer<typeof IapValidateRequest>;
