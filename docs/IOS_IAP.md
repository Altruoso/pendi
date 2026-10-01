# iOS In-App Subscriptions (StoreKit 2) — issue #100

> For how a user moves **between web (Dodo) and store billing** in either
> direction (and how overlaps auto-resolve), see
> [BILLING_TRANSITIONS.md](BILLING_TRANSITIONS.md).

How Pendi's iOS subscription client is wired, what App Store Connect needs,
and where the seams to the shared billing core (#97) are. The RevenueCat
backend, `EntitlementService`, `POST /billing/iap/validate` and
`GET /subscription` all belong to **#97** and are referenced here, not
re-declared.

## Architecture

```
Paywall / onboarding UI (blocked on #97's subscription store)
        │  runtime.iap()  — presence = "store IAP available" signal
        ▼
IapBridge (@pendi/app-core/iap-bridge.ts — web-safe contract)
        │  implemented by apps/pendi/native/src/lib/iap-bridge.ts (IS_MOBILE only)
        ▼
@spicavi/tauri-plugin-purchases  (guest JS)
        ▼
tauri-plugin-purchases  (~/Projects/tauri-plugin-purchases — own repo)
        ▼
StoreKit 2 (iOS 15+; Android = Google Play Billing, see ANDROID_IAP.md)
```

- **Crate/npm**: `tauri-plugin-purchases` / `@spicavi/tauri-plugin-purchases`
  (the `tauri-plugin-iap` names on crates.io/npm belong to an unrelated
  project). Consumed from crates.io/npm like the other in-house plugins;
  releases are cut by publishing a GitHub release `vX.Y.Z` on
  `spicavi/tauri-plugin-purchases`, which CI publishes to both registries.
- Registered in `src-tauri/src/lib.rs` under `#[cfg(mobile)]`, permission
  `purchases:default` in `capabilities/mobile.json`.
- **iOS deployment target must be >= 15** (`bundle.iOS.minimumSystemVersion:
"15.0"` — same device floor as iOS 14, so nothing is lost). Plugin Swift is
  compiled at `IPHONEOS_DEPLOYMENT_TARGET`; below 15, Swift concurrency uses
  the back-deployment runtime, which **crashes at runtime** through tauri's
  swift-rs static-lib path (SIGABRT at `Task` creation / EXC_BAD_ACCESS in
  libswift_Concurrency). The plugin's `Package.swift` declares `.iOS(.v15)`
  so a sub-15 target fails the build instead. After changing the target, run
  `cargo clean -p tauri-plugin-purchases` — the env var isn't tracked.
- **No entitlements-file change**: In-App Purchase needs no
  `.entitlements` key on iOS (`com.apple.developer.in-app-payments` is Apple
  Pay, not IAP). StoreKit does require the app to be **code-signed**.

## The client rules the bridge encodes (Apple compliance, #100)

- **Client never grants entitlement.** Every `IapPurchase` carries the
  StoreKit-verified `jws` + `environment`; the caller must POST it to
  `/billing/iap/validate` (#97) and re-derive state from `GET /subscription`.
  Sandbox/`xcode` transactions must never unlock production AI (#97 §B).
- **`appAccountToken` must be a UUID** — derive one deterministically from
  the Pendi userId (e.g. UUIDv5); the plugin rejects non-UUIDs. RevenueCat
  attribution additionally uses `logIn(appUserId = userId)` server-side.
- **Intro-offer eligibility is a field, not an assumption**:
  `product.subscription.introEligible` gates any "7-day free trial" copy
  (Apple enforces one intro offer per Apple ID per subscription group).
- **Cancellation is an outcome, not an error** (`PurchaseResult.outcome:
'cancelled'`), and **pending** (Ask to Buy) resolves later through
  `onPurchaseUpdated` — renewals, offer-code redemptions and refunds also
  arrive there; revalidate their `jws` server-side.
- **`manageSubscriptions()` is the only in-app management affordance** for a
  store sub: the StoreKit manage sheet, falling back to
  `itms-apps://apps.apple.com/account/subscriptions` (Apple's own settings —
  allowed under anti-steering). Never render a tappable Dodo/web billing
  link on iOS; a web-Dodo subscriber gets text-only guidance plus the
  server-side `sendManagementLink` email/push (#97 §C).
- **"Restore Purchases"** maps to `restorePurchases()` (true
  `AppStore.sync()`), for the mandatory restore button.

## App Store Connect setup (manual, once)

1. **Subscription**: create an auto-renewing subscription (one group), $10/mo
   USD, product id recorded in `config:billing.providerRefs.appstore`
   (#97's admin pricing table).
2. **Intro offer**: 7-day free trial on that subscription.
3. **App Review access**: a store client shows no access-code entry (guideline
   3.1.1 rejects any unlock that isn't In-App Purchase), so never put a #97
   access code in the review notes. Give reviewers a demo account and turn on
   its **sandbox allowance** (Pendi admin → the user's billing panel) so their
   sandbox purchase unlocks Pendi AI against production. Don't comp that
   account: an entitled account never sees the paywall, so the reviewer can't
   exercise the purchase. App Store offer codes stay fine — they redeem through
   the store and arrive via `onPurchaseUpdated`.
4. **RevenueCat**: app + entitlement `pendi_ai` attached to the product;
   server-side App Store Connect API key in RC. (All server wiring is #97.)
   Configure **App Store Server Notifications** in App Store Connect pointed at
   RevenueCat so renewals/cancellations/refunds reach RC, and enable the RC
   webhook per [WEBHOOK_EVENTS.md](WEBHOOK_EVENTS.md) (which events + the
   sandbox-delivery toggle).
5. **Sandbox testers** (App Store Connect → Users) for device testing; during
   development a StoreKit configuration file in Xcode also works. Sandbox
   purchases only reach the backend if the RC webhook is set to deliver sandbox
   events — see [WEBHOOK_EVENTS.md](WEBHOOK_EVENTS.md).

## Testing on the simulator (verified 2026-07-06, iPhone 17 Pro / iOS 26.5)

No App Store Connect needed. One-time setup in Xcode (`pnpm tauri ios dev
--open` — launch Xcode **from the terminal** so the build-phase script finds
pnpm): add a **StoreKit Configuration File** (`Pendi.storekit`, saved under
`gen/apple/`, not in any target) with an auto-renewable subscription
`app.pendi.ai.monthly` + a 1-week free-trial intro offer, select it under
Edit Scheme → Run → Options → StoreKit Configuration, and run from Xcode ▶
(the config only injects on Xcode-initiated launches — `tauri ios dev` alone
won't see products).

The iOS-sim Web Inspector can't evaluate console input, so QA runs in-app:
in a dev build, set `localStorage.setItem('pendi:iap-test', '1')` (or flip it
in code) and reload — an on-screen panel (`src/lib/iap-smoke-test.ts`) drives
every bridge call. Verified end to end: product fetch with intro offer +
`introEligible`, purchase → payment sheet → JWS + `environment: "xcode"`,
entitlements/status, the manage sheet, and live `purchaseUpdated` revocation
events from Xcode's Debug → StoreKit → Manage Transactions → Refund.

## Client wiring (shipped — shared with #99 Android)

All of it lives in `@pendi/app-core` `store-purchase.ts`, platform-neutral
behind the `IapBridge` (the Android bridge drops into the same paths):

- **Capability split (#97):** `isStoreClient()` (bridge present) forks
  `onboarding-payment.svelte` + `ai-upsell.svelte` onto the store payment
  sheet — store-localized price, trial copy gated on `introEligible`, no card
  form, no external checkout, and NO Dodo fallback even when the store is
  unreachable (retry instead — anti-steering).
- **Purchase → server:** `purchaseFromStore` runs the sheet with a
  deterministic UUIDv5 `appAccountToken` derived from the userId, then hands
  the JWS to `POST /billing/iap/validate {platform, fetchToken, productId}`.
  The server (`RevenueCatBillingProvider.submitReceipt`) POSTs it to RC's
  `/v1/receipts` — the ONE place RC learns a purchase exists (no client RC
  SDK) — then reconciles-via-GET and applies. A 4xx from RC = bad receipt →
  400; a 5xx skips to the reconcile (transient, converges via webhook).
- **Background transactions:** `initStorePurchaseSync()` (called once by the
  native shell) revalidates everything arriving via `onPurchaseUpdated` —
  renewals, Ask to Buy approvals, store offer-code redemptions, refunds.
- **Restore Purchases:** `restoreFromStore` behind the mandatory button on
  both purchase surfaces.
- **Manage:** the settings subscription page opens `manageSubscriptions()`
  (the StoreKit sheet) when the sub is owned by THIS device's store; a sub
  owned elsewhere stays text-only guidance + the emailed management link.
- **Product id** comes from `GET /config/billing` (`appstoreProductId` /
  `playstoreProductId`, fed by `config:billing.providerRefs` in admin).
