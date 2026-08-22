// The shared Pendi application: stores, the centralized api layer, and (via
// subpath exports) every page and component both shells render.
export { initRuntime, runtime, type AppRuntime } from './runtime.js';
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
// The one source of truth for `aiEntitled`.
export {
	subscription,
	startCheckout,
	openBillingPortal,
	formatBillingPrice,
	billingIntervalLabel,
	billingIntervalShort
} from './subscription.svelte';
// Store-IAP purchase flow (#99/#100). The shell calls `initStorePurchaseSync()`
// once, after wiring the runtime.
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
// The single-biller compliance matrix (Apple 3.1.1 / Play parity): ONE manage
// affordance per subscription, decided in one place.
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
// text, and its human half lives on `.detail`.
export { errorMessage } from './error-message.js';
// The shells open ONE app-wide stream per signed-in session, not one per page.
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
// Carries the in-progress onboarding form and position across reloads, the
// OAuth/verification round trips, and checkout redirects.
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
// The Tree Studio return trip: the `pendi://tree/planted` deep-link handler
// places a web-grown tree on THIS device's board.
export {
	stashTreePlacement,
	consumeStashedTreePlacement,
	consumePendingGrowFallback,
	placeSavedTree,
	type ConsumedTree
} from './tree-studio.js';
