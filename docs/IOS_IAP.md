# iOS In-App Subscriptions (StoreKit 2) — issue #100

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
StoreKit 2 (iOS 15+; Android rejects until Play Billing, #99)
```

- **Crate/npm**: `tauri-plugin-purchases` / `@spicavi/tauri-plugin-purchases`
  (the `tauri-plugin-iap` names on crates.io/npm belong to an unrelated
  project). Consumed from crates.io/npm like the other in-house plugins;
  releases are cut by publishing a GitHub release `vX.Y.Z` on
  `spicavi/tauri-plugin-purchases`, which CI publishes to both registries.
- Registered in `src-tauri/src/lib.rs` under `#[cfg(mobile)]`, permission
  `purchases:default` in `capabilities/mobile.json`.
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
3. **Offer/promo codes**: generate App Store offer codes for reviewers; put a
   #97 access code in the App Review notes so reviewers get full AI without a
   card (the entitlement gate degrades non-purchasers to the Free floor — the
   app never hard-locks).
4. **RevenueCat**: app + entitlement `pendi_ai` attached to the product;
   server-side App Store Connect API key in RC. (All server wiring is #97.)
5. **Sandbox testers** (App Store Connect → Users) for device testing; during
   development a StoreKit configuration file in Xcode also works.

## What remains blocked on #97

- The `subscription.svelte.ts` store, `GET /subscription` hydration and the
  `subscription.changed` SSE — prerequisites for paywall-suppression
  ("already entitled ⇒ no Subscribe CTA") and the onboarding fork UI.
- `POST /billing/iap/validate` — the bridge's purchase/restore results are
  ready to feed it.
- Reminder-cron exclusion for store subs, webhook lifecycle, comp codes.
