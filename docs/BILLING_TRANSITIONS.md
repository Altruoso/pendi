# Billing platform transitions (web ↔ Apple / Google)

How Pendi handles a user moving between **web billing (Dodo)** and **store billing
(Apple App Store / Google Play)**, in both directions. This is normative: every
purchase, management, and reconcile surface must follow it.

The design follows the cross-platform subscription consensus used across the
industry (RevenueCat, Stripe, and how apps like Spotify, Netflix, and ChatGPT
behave). See [Sources](#sources).

## The model

1. **One identity across platforms.** A user's Pendi `userId` is their RevenueCat
   `app_user_id` and their Dodo customer reference. This shared identity is the
   precondition for everything below.

2. **Entitlement is the UNION of all sources.** Pendi AI is on if **any** billing
   source (dodo / rc / comp) is active right now; ties resolve to whichever grants.
   See `recEntitled` / `activeSubSource` in
   [`packages/ts/billing/src/entitlement.service.ts`](../packages/ts/billing/src/entitlement.service.ts).
   **Consequence: an overlap never causes an access gap** — it only risks a double
   _charge_. Continuous access during a switch is inherent to this model.

3. **Prevent the double-purchase in the UI — never "allow and reconcile."** With
   any active paid source, a purchase through a _different_ method is refused up
   front:
   - Store client: `purchaseFromStore` throws `StorePurchaseBlockedError` before
     any payment sheet opens (`packages/ts/app-core/src/lib/store-purchase.ts`).
   - Web checkout: `POST /dodopayments/*` returns `409 ALREADY_SUBSCRIBED`
     (`apps/pendi/api/src/main.ts`).
     The surface renders the **block state** (`subscription-block.svelte`) instead
     of a buy CTA. This IS the industry standard (gate the paywall), not a Pendi
     quirk — keep it.

4. **Management is platform-local.** A subscription can only be managed where it
   was bought. The one compliant affordance per client × platform is the pure
   matrix in
   [`manage-routing.ts`](../packages/ts/app-core/src/lib/manage-routing.ts)
   (`manageAffordance`). A store client never shows an external billing URL
   (Apple 3.1.1 / Play parity) — the emailed management link and the store's own
   sheet are the only in-app affordances.

## The load-bearing asymmetry

Who can cancel/refund a subscription **from Pendi's backend**:

| Source of the sub   | Backend can cancel?                               | Backend can refund?         |
| ------------------- | ------------------------------------------------- | --------------------------- |
| **Web (Dodo)**      | ✅ yes (immediate or period-end)                  | ✅ yes                      |
| **Google Play**     | ✅ yes (Play Developer API)                       | ✅ yes (Play Developer API) |
| **Apple App Store** | ❌ **no** — only the user (iOS Settings) or Apple | ❌ **no** — Apple only      |

This asymmetry decides the transition design: a web sub is always ours to retire;
an **Apple** sub is never ours to touch. So "auto-cancel the old sub on switch" is
only possible when the _old_ sub is web (or Google) — never Apple. That is why the
standard is **gate-the-paywall + cancel-first**, not allow-overlap-and-clean-up.

## Per-direction behaviour

### Web → store (user has a Dodo sub, wants Apple/Google)

The switch is **automatic — no admin**:

1. The user cancels their web sub (self-service). On a store client the compliant
   affordance is **"email me a management link"** (`subscription-block.svelte`);
   the emailed link cancels the Dodo sub. The block copy is switch-aware ("to
   switch to store billing, cancel your web subscription first; a new subscription
   can start once it ends").
2. Once the Dodo sub lapses, the store purchase is allowed and grants
   automatically via the RevenueCat webhook / `iap/validate` reconcile.

If an overlap arises anyway — a race, family sharing, or a purchase made outside
the app's guarded flow — Pendi **auto-resolves it**: `persist()`
(`entitlement.service.ts`) detects a live Dodo sub alongside a **confirmed,
charging store sub (`rc.status === 'active'`)** and **cancels the Dodo sub at
period end** (idempotent, deduped, best-effort). It deliberately does NOT cancel a
paying web sub for a store sub that is only trialing (may not convert), in grace
(dunning), canceled (ending), paused, or a withheld repeat trial — that would
strand the paying customer; those transitional overlaps are left alone until the
store sub becomes active or one side lapses. We cancel our _own_ web billing only;
the store sub is never touched. Access stays continuous (union entitlement) and
the Dodo cancel webhook converges the local source. A sandbox-allowlisted tester's
store sub never triggers the cancel. If the cancel fails, or two live _store_ subs
overlap (uncancellable by us), an admin alert fires instead.

### Store → web (user has an Apple/Google sub, wants web)

**Blocked by design**, because Pendi cannot cancel an Apple sub server-side, so an
overlap could never be unwound:

- Web checkout `409`s while a store source is active.
- The block state tells the user to manage/cancel in their store, and to
  resubscribe on web after it lapses.

(Google Play subs _are_ backend-cancellable, but the flow stays uniform:
cancel-first, no overlap. A future enhancement could special-case Play.)

### Two live STORE subs (family sharing / cross-store race)

Not auto-resolvable — neither store sub is ours to cancel. `persist()` emits a
`billing.alert kind:'duplicate_billing'` for an operator. The RevenueCat
`multiStore` flag on the rc source drives `isDuplicate`.

## Automatic grant — configuration required

For a store purchase to grant **without any admin action**, the RevenueCat path
must be fully configured. Missing pieces fail _silently_ (the buyer is charged and
left Expired), so Pendi surfaces them. The exact dashboard event enable-list for
both providers and a verification checklist live in
[WEBHOOK_EVENTS.md](WEBHOOK_EVENTS.md):

- **`REVENUECAT_API_KEY`** — the v1 secret key (subscriber reads/reconcile).
- **`REVENUECAT_APPSTORE_PUBLIC_KEY` / `REVENUECAT_PLAYSTORE_PUBLIC_KEY`** — the
  per-platform PUBLIC SDK keys. RevenueCat rejects the secret key on
  `POST /v1/receipts`, so a **missing platform key means every purchase on that
  platform is charged but never grants.** The product API logs a **loud boot
  error** naming any missing key
  (`billing-webhook.controller.ts` → `RevenueCatBillingProvider.missingReceiptKeys`).
- **`REVENUECAT_WEBHOOK_AUTH`** — the Authorization value on the RC dashboard
  webhook. Without it every RC webhook is rejected `401` and store
  renewals/cancellations only land via reconcile. Also boot-error'd.
- **RC dashboard: the store product must be attached to the `pendi_ai`
  entitlement**, and the customer must be under the Pendi `userId` (not an
  anonymous `$RCAnonymousID`). Otherwise `reconcile` asks RC for the `pendi_ai`
  entitlement on that userId, gets nothing, and writes Expired — no error.

The webhook events that grant automatically: `INITIAL_PURCHASE`, `RENEWAL`,
`PRODUCT_CHANGE`, `TEMPORARY_ENTITLEMENT_GRANT`, and `TRANSFER` (fans out to
expire the old app_user_id and activate the new one, with `freshPurchase` so it
lifts any sticky revocation). See `parseWebhook` / `RC_STATUS` in
`revenuecat.provider.ts`.

## When an admin still has to act

Everything above is automatic. The remaining manual levers exist only for states
that are not machine-resolvable, and all live in the admin billing panel:

- **Blocked/abuse account** (`billing_cancel_tombstone` deny-list): every future
  store grant is dropped. Cleared only by **Unblock**. Set only by the abuse
  **Block** action or account deletion — never by a normal cancel/refund/disable.
- **Two live store subs**: only the user can cancel a store sub — an operator
  follows up (store refund / user contact) via the `duplicate_billing` alert.
- **Heal a drifted record** (missed webhook, RC config fixed after the fact):
  **Resync from RevenueCat**, available for either provider even with no stored
  source.

## Sources

Industry practice this design follows:

- RevenueCat — cross-platform entitlements, "the SDK won't prevent a second
  purchase; implement that logic yourself", `managementURL` resolves to the
  correct store: <https://www.revenuecat.com/docs/getting-started/entitlements>,
  <https://www.revenuecat.com/docs/customers/customer-info>
- Apple — restore is required (3.1.1); the developer cannot cancel or refund an
  App Store sub (only the user / Apple):
  <https://developer.apple.com/app-store/review/guidelines/>,
  <https://developer.apple.com/documentation/storekit/appstore/showmanagesubscriptions(in:)>
- Google Play — developer can cancel/refund via the Play Developer API; manage
  access required: <https://developer.android.com/google/play/billing/manage-purchases>
- Stripe — cancel and refund are separate backend actions:
  <https://docs.stripe.com/api/subscriptions/cancel>
- Cancel-first, never double-charge (ChatGPT's cross-platform guidance):
  <https://help.openai.com/en/articles/20001043>
