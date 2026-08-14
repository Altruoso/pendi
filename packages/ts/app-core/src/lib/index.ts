// The shared Pendi application: stores, the centralized api layer, and (via
// subpath exports) every page and component both shells render.
export { initRuntime, runtime, type AppRuntime } from './runtime.js';
// `browserGeoBridge` is exported for the SHELLS to install, never for app code to
// call: which platforms can locate is a shell's answer, and app code asks
// `canLocate()`.
export {
	browserGeoBridge,
	canLocate,
	devicePosition,
	forgetDevicePosition,
	type DevicePosition,
	type GeoBridge
} from './device-position.js';
export {
	api,
	createRemoteApi,
	resetApi,
	serverOnly,
	ServerRequiredError,
	type PendiApi
} from './api.js';
export { health, type HealthStatus } from './health.svelte';
export type * from './health-bridge.js';
export type * from './iap-bridge.js';
export { appLock } from './lock.svelte';
export type * from './lock-bridge.js';
export type * from './stt-bridge.js';
export type * from './share-bridge.js';
export type * from './native-nav.js';
export type * from './notifications-bridge.js';
export { notifications } from './notifications.svelte';
export { auth, isLoggedInOrLocal, type SignupInput, type LoginInput } from './auth.svelte';
// Hosted-AI entitlement (the paywall). The store is the one source of truth for
// `aiEntitled`; the helpers open Dodo checkout / portal.
export {
	subscription,
	startCheckout,
	openBillingPortal,
	formatBillingPrice,
	billingIntervalLabel,
	billingIntervalShort
} from './subscription.svelte';
// Store-IAP purchase flow (mobile clients with an IapBridge — #99/#100). The
// shell calls initStorePurchaseSync() once after wiring the runtime.
export {
	isIapAccountMismatch,
	isStoreClient,
	loadStoreOffer,
	manageStoreSubscriptions,
	purchaseFromStore,
	restoreFromStore,
	initStorePurchaseSync,
	storeAvailability,
	storeDevicePlatform,
	StorePurchaseBlockedError,
	type StoreAvailability,
	type StoreOffer,
	type StorePurchaseOutcome,
	type StoreRestoreResult
} from './store-purchase.js';
// The single-biller compliance matrix (Apple 3.1.1 / Play parity): one pure
// function decides the ONE manage affordance a client may offer for a sub.
export {
	manageAffordance,
	storeDisplayName,
	APP_STORE_SUBSCRIPTIONS_URL,
	PLAY_STORE_SUBSCRIPTIONS_URL,
	type ManageAffordance,
	type ManageClientKind
} from './manage-routing.js';
export { getAuthClient } from './auth-client.js';
export { getToken, setToken, clearToken } from './token.js';
// The one way to turn a caught error into copy: `PendiApiError.message` is wire
// text, and its human half lives on `.detail`. See error-message.ts.
export { errorMessage } from './error-message.js';
// Live SSE control — the shells open ONE app-wide stream for the signed-in
// session (not just the chat list) so live updates reach every page.
export { connectLive, disconnectLive, onLiveReconnect } from './live.js';
export * from './prefs.svelte';
export {
	loadProfile,
	saveProfile,
	syncProfileFromProvider,
	ensureOnboarded,
	markOnboarded,
	resetOnboardingStatus
} from './profile.js';
export { consentNow, hasPendingConsent, setPendingConsent, takePendingConsent } from './consent.js';
// The onboarding resume draft — shared by the web onboarding page and native's
// /welcome/profile: it carries the in-progress form and position across
// reloads, the OAuth/verification round trips, and checkout redirects.
export {
	saveOnboardingDraft,
	peekOnboardingDraft,
	clearOnboardingDraft,
	hasOnboardingDraft
} from './onboarding-draft.js';
export * from './events.js';
export { uploadAvatar, fetchAvatarUrl, fetchAvatarDataUrl, deleteAvatar } from './avatar.js';
export { bionicText, applyBionic } from './bionic.js';
export { planSignal, bumpPlanSignal } from './plan-signal.svelte';
export { reader, type ReaderFolder, type ReaderSub } from './reader-store.svelte';
export { media } from './media-store.svelte';
export { useSyncedTab } from './use-synced-tab.svelte';
export { createNavTuck } from './nav-tuck.svelte';
export { keyboard } from './keyboard.svelte';
export { setSettingsCtx, getSettingsCtx, type SettingsCtx } from './components/settings/context.js';
export * from './components/settings/labels.js';
// The Tree Studio return trip — the native shell's deep-link handler places a
// web-grown tree on THIS device's board (pendi://tree/planted).
export {
	stashTreePlacement,
	consumeStashedTreePlacement,
	consumePendingGrowFallback,
	placeSavedTree,
	type ConsumedTree
} from './tree-studio.js';
