/** DI token for the assembled provider registry (mirrors MAIL_SENDER). */
export const BILLING_PROVIDERS = Symbol("BILLING_PROVIDERS");

/**
 * THE one canonical short-TTL entitlement cache key. DEL on every change (after
 * the DB commit). No `ent:<userId>` variants — this is the only key.
 */
export const entitlementCacheKey = (userId: string): string =>
  `entitlement:${userId}`;

/** A monotonically-bumped generation counter, incremented on every entitlement
 *  bust. `isAiEntitled` reads it before and after its DB read and only
 *  populates the cache when it hasn't moved — so a revocation landing during
 *  the read can never be overwritten by a stale read-populate. */
export const entitlementEpochKey = (userId: string): string =>
  `entitlement:epoch:${userId}`;

/** TTL for the epoch counter — generously long so it outlives any single read
 *  window; if it lapses the counter just resets to 0 (a conservative skip, not
 *  a stale grant). */
export const ENTITLEMENT_EPOCH_TTL_SEC = 86_400;

/** Short TTL — `isAiEntitled` runs on every hosted-AI request, so it must be
 *  cheap, but a stale grant/expiry can only last this long. */
export const ENTITLEMENT_TTL_SEC = 60;

/** 402 body code the client maps to an upsell CTA (entitlement missing). */
export const AI_ENTITLEMENT_REQUIRED = "AI_ENTITLEMENT_REQUIRED";

/** 429 body code the client maps to a warm "limit reached, resets in N" state
 *  — NEVER an upgrade paywall (an entitled user is not upsold). */
export const AI_QUOTA_EXCEEDED = "AI_QUOTA_EXCEEDED";

/** Reflector metadata key set by `@RequireAiEntitled()`. */
export const REQUIRE_AI_ENTITLED = "require_ai_entitled";

/** "YYYY-MM-DD" (UTC) day bucket for `ai_usage` metering. */
export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
