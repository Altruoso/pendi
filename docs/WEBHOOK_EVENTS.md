# Webhook events — what each provider dashboard must fire

The single source of truth for **which webhook events must be enabled on the
RevenueCat and Dodo dashboards** so Pendi's backend receives everything it acts
on. Enabling the wrong set fails **silently**: an event that is never fired never
arrives, and (RevenueCat) a dashboard set to production-only silently drops every
sandbox/TestFlight purchase — exactly the incident that motivated this doc.

The lists below are derived from the handler code, not guessed:

- RevenueCat: `RC_STATUS` + `parseWebhook` in
  [`packages/ts/billing/src/providers/revenuecat.provider.ts`](../packages/ts/billing/src/providers/revenuecat.provider.ts),
  applied by [`billing-webhook.controller.ts`](../apps/pendi/api/src/billing/billing-webhook.controller.ts).
- Dodo: `buildEvent` in
  [`dodo.provider.ts`](../packages/ts/billing/src/providers/dodo.provider.ts),
  wired in [`dodo-auth-plugin.ts`](../apps/pendi/api/src/billing/dodo-auth-plugin.ts).

For how a user moves between web and store billing, see
[BILLING_TRANSITIONS.md](BILLING_TRANSITIONS.md).

---

## RevenueCat dashboard

Unlike Dodo, RevenueCat's webhook has no per-doc setup step elsewhere — configure
it here.

- **Webhook URL:** `<PUBLIC_API_BASE>/api/billing/revenuecat/webhook`
  (same base as the Dodo webhook; prod = `https://app.pendi.io/api/billing/revenuecat/webhook`).
- **Authorization header:** set it to the exact value of the `REVENUECAT_WEBHOOK_AUTH`
  env var. Without a match every webhook is rejected `401` and store
  renewals/cancellations/refunds land only via the slower reconcile pulls. The
  product API boot-errors if `REVENUECAT_WEBHOOK_AUTH` is unset while RC is
  configured.
- **Environment — deliver SANDBOX events too.** The webhook endpoint does **not**
  filter by environment; env isolation happens later in
  `EntitlementService.sandboxAllowed`, which grants a sandbox event only for a
  user on the sandbox allowlist (`BILLING_SANDBOX_USER_IDS` /
  `config:billing.sandboxUserIds`). **Both halves are required for sandbox QA:**
  if the RC dashboard is set to "production only", a TestFlight/license-tester
  purchase never reaches the backend and the whole allowlist is inert (this was
  the real bug). Make sure the dashboard webhook is set to deliver **both**
  production and sandbox events.

### Enable all 13 event types

| Event                         | Effect                                                                                        | Must be a webhook?                                                                                                                                     |
| ----------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `INITIAL_PURCHASE`            | grants (→ trialing if a trial)                                                                | **Yes** — carries `freshPurchase`, the only signal that unsticks a prior revocation when a refunded user re-subscribes (RC's product id never changes) |
| `RENEWAL`                     | keeps access live                                                                             | reconcile-recoverable                                                                                                                                  |
| `CANCELLATION`                | auto-renew off (access to period end); a store **refund** maps to immediate-revoke `refunded` | **Yes** for the refund case                                                                                                                            |
| `EXPIRATION`                  | ends access                                                                                   | reconcile-recoverable                                                                                                                                  |
| `UNCANCELLATION`              | re-activates after a scheduled cancel                                                         | reconcile-recoverable                                                                                                                                  |
| `PRODUCT_CHANGE`              | plan swap stays active                                                                        | reconcile-recoverable                                                                                                                                  |
| `SUBSCRIPTION_EXTENDED`       | extended period stays active                                                                  | reconcile-recoverable                                                                                                                                  |
| `NON_RENEWING_PURCHASE`       | grants a one-time entitlement                                                                 | reconcile-recoverable                                                                                                                                  |
| `BILLING_ISSUE`               | dunning grace (access to `graceUntil`)                                                        | reconcile-recoverable                                                                                                                                  |
| `SUBSCRIPTION_PAUSED`         | paused (no access, still owns billing)                                                        | reconcile-recoverable                                                                                                                                  |
| `REFUND_REVERSED`             | un-revokes a sticky refunded/disputed source + clears abuse                                   | **Yes** — cannot be reproduced by reconcile                                                                                                            |
| `TEMPORARY_ENTITLEMENT_GRANT` | time-boxed RC grant                                                                           | reconcile-recoverable                                                                                                                                  |
| `TRANSFER`                    | re-homes a sub between accounts; fires the admin `rc_transfer` alert                          | **Yes** — the transfer relationship + admin alert only arrive here                                                                                     |

The **four "must be a webhook"** events (`INITIAL_PURCHASE`, refund-carrying
`CANCELLATION`, `REFUND_REVERSED`, `TRANSFER`) cannot be reconstructed by a
reconcile pull, so they must be enabled. The rest are reconcile-recoverable but
should stay on for timeliness. `TEST` and any unlisted type are safely ignored.

> **Known gap:** even with `CANCELLATION` enabled, RC store-refund detection is
> currently broken — the parser reads `cancellation_reason` but RC sends
> `cancel_reason` (issue #132). Until that lands, a store refund is mislabeled
> `canceled` (keeps access) rather than `refunded`. Enabling the event is still
> correct; the fix is separate.

### iOS App Store Server Notifications / Play RTDN

For RC to observe the real store lifecycle (renewals, cancels, refunds) it must be
connected to each store's server-notification channel:

- **iOS:** configure **App Store Server Notifications** in App Store Connect
  pointed at RevenueCat, plus the App Store Connect API key in RC
  (see [IOS_IAP.md](IOS_IAP.md)).
- **Android:** wire **Real-time developer notifications (RTDN)** via a Pub/Sub
  topic in Play Console (see [ANDROID_IAP.md](ANDROID_IAP.md)).

---

## Dodo dashboard

Dodo's webhook setup — URL, the exact 21-event enable-list, and the signing
secret — is documented in **[DODO_SETUP.md §2.5](DODO_SETUP.md)**. Subscribe to
exactly those 21 (an unhandled type is a silent no-op; a missing one silently
drops a lifecycle change).

Two of the 21 are **retry-critical** — money has moved, and an unresolvable-user
delivery throws so Dodo keeps retrying (plus an admin alert fires): make sure
`refund.succeeded` and `dispute.opened` are enabled and reaching the endpoint.

The signing secret must match `DODO_PAYMENTS_WEBHOOK_SECRET` or every webhook
fails HMAC and is rejected.

---

## Verification checklist

Run this against each **live** dashboard after any change.

### RevenueCat

1. RC → **Integrations → Webhooks**: URL is
   `<PUBLIC_API_BASE>/api/billing/revenuecat/webhook`, Authorization header
   equals `REVENUECAT_WEBHOOK_AUTH`.
2. All **13** event types above are checked.
3. **Environment includes Sandbox** (not production-only) — required for
   TestFlight / license-tester QA.
4. Click **Send test notification** → the delivery log shows **2xx**.
5. Make a sandbox purchase → the RC **customer timeline** shows the event and
   `GET /subscription` flips; the product API boot log is clean of
   `REVENUECAT_WEBHOOK_AUTH` / `missingReceiptKeys` errors.
6. iOS **ASSN** is configured in App Store Connect → RC; Play **RTDN** Pub/Sub
   "Send test notification" succeeds.

### Dodo

1. Dodo → **Developer → Webhooks**: URL is
   `<PUBLIC_API_BASE>/api/auth/dodopayments/webhooks`.
2. All **21** event types from DODO_SETUP.md §2.5 are subscribed
   (`refund.succeeded` + `dispute.opened` especially).
3. The signing secret matches `DODO_PAYMENTS_WEBHOOK_SECRET`.

### In the admin panel

The admin **Billing → Alerts** page shows a **Webhook health** row: the last RC
and Dodo webhook received (relative time) and a red "check dashboard" warning when
a provider has live paid subs but its webhook has gone silent past the staleness
window. A `never` / stale timestamp there is the fastest sign a dashboard webhook
is mis-configured — the heartbeat is stamped by the product API on every received
webhook (even a `TEST`).

---

## What is deliberately NOT enabled

RevenueCat's informational/analytics events (`INVOICE_ISSUANCE`, the `PAYWALL_*`
family, `EXPERIMENT_ENROLLMENT`, `PRICE_INCREASE_CONSENT_*`, …) and Dodo's
non-entitlement hooks (`credit.*`, `license_key.*`, `abandoned_checkout.*`,
`payment.processing`, `subscription.trial_ending`, `subscription.upcoming_renewal`)
carry no entitlement meaning for Pendi's single-product model and are intentionally
unwired. Some are candidates for the future billing **timeline/observability** work
(#131 / #133), not for entitlement enablement.
