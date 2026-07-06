/** DI token for the assembled provider registry (mirrors MAIL_SENDER). */
export const BILLING_PROVIDERS = Symbol("BILLING_PROVIDERS");

/**
 * THE one canonical short-TTL entitlement cache key. DEL on every change (after
 * the DB commit). No `ent:<userId>` variants — this is the only key.
 */
export const entitlementCacheKey = (userId: string): string =>
  `entitlement:${userId}`;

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
