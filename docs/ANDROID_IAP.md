# Android in-app subscriptions (Google Play Billing + RevenueCat)

> For how a user moves **between web (Dodo) and store billing** in either
> direction (and how overlaps auto-resolve), see
> [BILLING_TRANSITIONS.md](BILLING_TRANSITIONS.md).

The Android leg of store IAP (#99), mirroring [IOS_IAP.md](IOS_IAP.md). Same
entitlement core, same client rules, different store.

## Architecture

```
@pendi/app-core store-purchase.ts
  └─ IapBridge (apps/pendi/native/src/lib/iap-bridge.ts)
       └─ @spicavi/tauri-plugin-purchases (guest-js)
            └─ PurchasesPlugin.kt — Google Play Billing (billing-ktx 8.3.0)
                 └─ Play payment sheet / queryPurchases / acknowledge
POST /billing/iap/validate { platform:"android", fetchToken, productId }
  └─ RevenueCatBillingProvider.submitReceipt → RC /v1/receipts (X-Platform: android)
       └─ reconcile-via-GET → applyEvent → entitlement
```

- **`jws` carries the Play purchase token on Android** (the StoreKit 2 signed
  transaction on iOS). The server sends it to RevenueCat verbatim as
  `fetch_token`; RC requires `product_id` alongside it for Play, and the client
  always sends it.
- The product id comes from `GET /config/billing` → `playstoreProductId`
  (admin → Billing → Provider references → Play Store product id).

## The client rules the bridge encodes

- **The plugin acknowledges on PURCHASED before resolving** — the
  `transaction.finish()` analogue. Unacknowledged Play subscriptions
  auto-refund after 3 days, and RevenueCat's REST `/v1/receipts` path does not
  reliably acknowledge, so the client owns it (gated on `!isAcknowledged`;
  a double-ack is harmless).
- **The client never grants.** Every purchase/restore funnels through
  `POST /billing/iap/validate`; RC's verdict decides.
- **`environment` is always `"unknown"` on Android** — license-tester
  purchases are client-indistinguishable from real ones. The server resolves
  sandbox via RC's `is_sandbox`, so prod isolation still holds.
- `expiresAt` is absent client-side (Play exposes it only via the Developer
  API); `pickFreshest` falls back to `purchasedAt`.
- **Restore ≡ entitlements** on Play: `queryPurchasesAsync` is already
  account-backed; there is no `AppStore.sync` analogue.
- Cancellation is an outcome (`cancelled`), never an error; Ask-to-Buy-style
  pending (slow test card, real pending) resolves `pending` and completes via
  the plugin's `onResume` reconcile → `purchaseUpdated` event.
- `manageSubscriptions()` deep-links the Play subscriptions screen — the only
  in-app management affordance (Play payments-policy parity with Apple 3.1.1;
  no external billing links inside the app).

## Play Console setup (manual, once)

1. **Product**: Monetize → Subscriptions → create `app.pendi.ai.monthly`
   (same string as iOS — per-store namespace; keeps the smoke-panel constant
   and the RC mapping simple).
2. **Base plan** `monthly`: auto-renewing, $10/mo (regional prices as desired).
3. **Offer** `free-trial` on that base plan: single free phase, 7 days,
   **eligibility = "New customer acquisition → never had this subscription"**.
   This is what makes the plugin's `introEligible` store-exact — Play only
   returns offers the user is eligible for, unless eligibility is
   "developer determined" (never use that here).
4. Activate product + base plan + offer. The app must have an uploaded AAB
   carrying the `com.android.vending.BILLING` permission before products can
   be configured against it.
5. **License testers**: Play Console → Settings → License testing — adds test
   payment methods including "Test card, always approves" and the **slow
   card** (approves after a few minutes — that's the PENDING flow test).
   License-tester subs renew in minutes, not months.
6. **Track requirement**: billing only works for an applicationId that exists
   on a testing track. Upload one signed AAB via the
   [ANDROID_RELEASE.md](ANDROID_RELEASE.md) flow to internal/closed testing,
   opt the tester account in via the track link — after that, locally built
   dev installs with the same applicationId can test billing.

## RevenueCat setup

1. Project → add a **Play Store app** for package `io.pendi.app`.
2. **Service-account credentials JSON**: Google Cloud SA with the Play
   Developer API enabled, invited in Play Console with "View financial data"
   and "Manage orders". Note the up-to-~36h propagation quirk — making one
   test purchase accelerates it.
3. Attach `app.pendi.ai.monthly` (Play) to the `pendi_ai` entitlement.
4. Recommended: **RTDN** — create a Pub/Sub topic per RC's docs and paste it
   into Play Console → Monetization setup, so renewals/cancellations reach the
   RC webhook without polling.
5. Pendi admin → Billing → set the Play Store product id.
6. Enable the RC → Pendi webhook per [WEBHOOK_EVENTS.md](WEBHOOK_EVENTS.md)
   (which events, the Authorization header, and — for license-tester QA — the
   sandbox-delivery toggle).

## App review

Same policy as iOS: the IAP button is the only unlock on a store client, which
shows no access-code entry. Reviewers get a demo account with its **sandbox
allowance** on (Pendi admin → the user's billing panel), so a license-tester
purchase unlocks Pendi AI against production.

## Testing checklist (dev smoke panel)

Device or emulator **with the Play Store** (Google Play system image), a
license-tester account, the app once on a testing track, then local
`pnpm tauri android dev` builds. Enable the panel via
`localStorage.setItem('pendi:iap-test','1')`:

1. `supported` → `{supported:true, platform:"android"}` (and `false` + reason
   on a Play-less emulator).
2. `products` → localized `displayPrice`, `subscription.period:"P1M"`,
   `introOffer{paymentMode:"freeTrial", period:"P1W"}`, `introEligible:true`
   on a fresh tester.
3. `buy` → Play sheet → test card → `{outcome:"purchased"}` with a long
   `jws` token, `transactionId:"GPA…"`, `bundleId:"io.pendi.app"`; the RC
   dashboard shows the receipt and `GET /subscription` flips.
4. `buy` again → returns the owned purchase (`ITEM_ALREADY_OWNED` restore
   path), still `outcome:"purchased"`.
5. Sheet back-button → `{outcome:"cancelled"}`.
6. Slow test card → `{outcome:"pending"}`; approve; background → foreground →
   `purchaseUpdated` event from the onResume reconcile, receipt revalidated.
7. `restore` / `owned` → the purchase, `state:"purchased"`,
   `willAutoRenew:true`.
8. `status` → `{active:true, state:"subscribed"}`; after cancelling in Play →
   `willAutoRenew:false`.
9. `manage` → Play subscriptions screen scoped to the app.
10. `products` after purchase → `introEligible:false` (Play stops returning
    the trial offer).

## Troubleshooting

- `BILLING_UNAVAILABLE` on emulators without Play services — use a Google
  Play system image.
- `ITEM_ALREADY_OWNED` shortly after a refund — Play-side propagation lag.
- Products not returned — product/base plan/offer not all activated, AAB with
  the BILLING permission not yet uploaded, or the account isn't opted into the
  testing track.

## Plugin rollout state

The Android implementation lives in
[spicavi/tauri-plugin-purchases PR #1](https://github.com/spicavi/tauri-plugin-purchases/pull/1)
(`feat/android-play-billing`, 0.2.0), which also reworks **iOS** purchase-update
delivery: guest-js 0.2.0 arms the StoreKit updates stream via a new
`start_purchase_updates` command AFTER the JS listener registers (pre-listener
transactions wait in StoreKit's unfinished queue instead of being dropped).
That makes the crate and npm versions **coupled**: bump BOTH to 0.2 together —
new-Swift + old-JS never arms delivery on iOS, old-Swift + new-JS is safe but
inert. Until PR #1 merges and `v0.2.0` publishes, local builds use an
**uncommitted** `[patch.crates-io]` path override in
`apps/pendi/native/src-tauri/Cargo.toml` (plus the dep bumped to `"0.2"`
locally) and, when testing the update-delivery path, an npm `link` to the
plugin's `dist-js`. After the release: drop the overrides and commit the real
bump of both (`chore(native): use published tauri-plugin-purchases 0.2.0`).
