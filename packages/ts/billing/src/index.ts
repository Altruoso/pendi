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

export { BILLING_CACHE, BILLING_REALTIME, ValkeyBillingCache } from "./ports";
export type { BillingCache, BillingRealtime } from "./ports";

export { DEFAULT_LIMITS, EntitlementService } from "./entitlement.service";
export {
  BillingDeletionService,
  type DeletionFollowUp,
} from "./billing-deletion.service";
export {
  activeSubSource,
  paidSourceGrants,
  type SubscriptionSummary,
  summarizeSubscription,
} from "./subscription-summary";
export { trialWindow, type TrialWindow } from "./trial-budget";
export {
  extractAppAccountToken,
  IAP_ACCOUNT_MISMATCH,
  verifyIapAccountToken,
} from "./storekit";
export { CompCodeProvider } from "./providers/comp-code.provider";
export {
  DodoBillingProvider,
  DodoOrphanedRevocationError,
} from "./providers/dodo.provider";
export {
  RevenueCatBillingProvider,
  RcReceiptRejectedError,
} from "./providers/revenuecat.provider";
export { billingCoreProviders } from "./nest-providers";
