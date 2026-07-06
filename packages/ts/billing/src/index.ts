// @pendi/billing — the provider-agnostic billing + entitlement core, shared
// IN-PROCESS by the hosted API and the admin API. Framework-agnostic classes
// (no Nest decorators); each app wires them via useFactory and binds the
// BILLING_CACHE / BILLING_REALTIME ports.

export {
  AI_ENTITLEMENT_REQUIRED,
  AI_QUOTA_EXCEEDED,
  BILLING_PROVIDERS,
  ENTITLEMENT_TTL_SEC,
  entitlementCacheKey,
  REQUIRE_AI_ENTITLED,
  utcDay,
} from "./billing.constants";

export type {
  BillingProvider,
  BillingProviderMap,
  BillingRef,
  CancelMode,
  CheckoutOpts,
  CheckoutRef,
  PortalRef,
  RefundOpts,
} from "./billing-provider";

export {
  BILLING_CACHE,
  BILLING_REALTIME,
  REALTIME_EMIT_CHANNEL,
  ValkeyBillingCache,
  ValkeyRealtimePublisher,
} from "./ports";
export type {
  BillingCache,
  BillingRealtime,
  RealtimeEmitEnvelope,
} from "./ports";

export { EntitlementService } from "./entitlement.service";
export { BillingDeletionService } from "./billing-deletion.service";
export {
  activeSubSource,
  type SubscriptionSummary,
  summarizeSubscription,
} from "./subscription-summary";
export { CompCodeProvider } from "./providers/comp-code.provider";
export { DodoBillingProvider } from "./providers/dodo.provider";
export { RevenueCatBillingProvider } from "./providers/revenuecat.provider";
