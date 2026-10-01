# Dodo Payments — setup & testing

How to configure DodoPayments (web/desktop billing) and test the AI-paywall
end to end. Dodo is the payment provider for web + all direct-download desktop +
the Microsoft Store; iOS/Android use the stores (RevenueCat). See
`docs/ARCHITECTURE.md` and the pitch for the wider model.

The entitlement core is provider-agnostic: `EntitlementService` owns one
`subscription:<userId>` record and every AI gate reads only it. Dodo just feeds
it normalized events. With **no** Dodo (or RevenueCat) key set, the app runs in
**open-access mode** — every user gets full AI, no limits, and the API logs a
warning at boot. Setting the keys below turns the paywall on.

---

## 1. What the code expects (exact wiring)

The `@dodopayments/better-auth` plugin is mounted under the Better Auth base
(`/api/auth`), so it gets the raw body for HMAC verification for free. Endpoints:

| Purpose  | Method + path                                  | Called by                                                                                    |
| -------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Checkout | `POST /api/auth/dodopayments/checkout-session` | `authClient.dodopayments.checkoutSession({ slug: 'pendi' })` (hosted; customer from session) |
| Portal   | `POST /api/auth/dodopayments/customer/portal`  | `authClient.dodopayments.customer.portal()`                                                  |
| Webhook  | `POST /api/auth/dodopayments/webhooks`         | Dodo → your API (server-to-server)                                                           |

- The product is registered as `{ productId: DODO_PRODUCT_ID, slug: 'pendi' }`;
  the client always checks out by `slug: 'pendi'`, so **`DODO_PRODUCT_ID` must be
  set** or checkout has no product.
- `createCustomerOnSignUp: true` creates a Dodo customer at sign-up and stores its
  id as `dodoCustomerId` on the user. Webhooks resolve the user by that id (or by
  `metadata.userId` / `referenceId`).
- Success redirect is `${PUBLIC_URL}/onboarding/return` (dev default
  `http://localhost:5173/onboarding/return`).
- Test vs live: `DODO_ENV=live` → `live_mode`, anything else → `test_mode`.

---

## 2. Dodo dashboard setup (test mode first)

1. **Create an account** at app.dodopayments.com and switch to **Test Mode**
   (toggle top-right). Do everything below in Test Mode; repeat in Live Mode for
   production with the live-mode equivalents.
2. **Create a subscription product**
   - Type: **Subscription** (recurring), price **$10.00 / month** (USD).
   - **Free trial: 7 days** (`trial_period_days = 7`) so the card is captured now
     and first charged after 7 days — matches the onboarding disclosure.
   - Save and copy the **Product ID** → this is `DODO_PRODUCT_ID`.
   - (Future) regional price variants map to
     `config:billing.providerRefs.dodo.priceIds` (schema is ready; set `default`
     for now).
3. **API key** — Developer → API Keys → copy the **Test** secret key →
   `DODO_PAYMENTS_API_KEY`.
4. **Customer portal** — enable it and allow **subscription cancellation / card
   update** (this is what the Settings "Open billing portal" button opens).
5. **Webhook** — Developer → Webhooks → Add endpoint:
   - URL: `<PUBLIC_API_BASE>/api/auth/dodopayments/webhooks`
     (see §4 for the local tunnel; prod = `https://app.pendi.io/api/auth/dodopayments/webhooks`).
   - Subscribe to EXACTLY the handled event set (an unhandled event type is a
     silent no-op at the endpoint, so subscribing to more adds noise, and
     subscribing to less silently drops lifecycle changes):
     `subscription.active`, `subscription.renewed`, `subscription.plan_changed`,
     `subscription.updated`, `subscription.on_hold`,
     `subscription.cancellation_scheduled`, `subscription.cancelled`,
     `subscription.expired`, `subscription.failed`,
     `dunning.started`, `dunning.recovered`,
     `payment.succeeded`, `payment.failed`,
     `refund.succeeded`, `refund.failed`,
     `dispute.opened`, `dispute.won`, `dispute.cancelled`, `dispute.lost`,
     `dispute.accepted`, `dispute.expired`.
   - Copy the **signing secret** → `DODO_PAYMENTS_WEBHOOK_SECRET`. If this doesn't
     match, every webhook fails HMAC and is rejected, so entitlement never flips.

   > The canonical cross-provider "which events to fire" reference (this list plus
   > the RevenueCat set, with a verification checklist) is
   > [WEBHOOK_EVENTS.md](WEBHOOK_EVENTS.md). `refund.succeeded` and `dispute.opened`
   > are retry-critical — money has moved.

---

## 3. Wire the environment

**Dev** (the Docker stack reads `env_file: .env`) — add to the repo-root `.env`:

```bash
DODO_PAYMENTS_API_KEY=<test secret key>
DODO_PAYMENTS_WEBHOOK_SECRET=<webhook signing secret>
DODO_PRODUCT_ID=<subscription product id>
DODO_ENV=test
# PUBLIC_URL already defaults to http://localhost:5173 in dev.
```

Then **recreate** the API container so it re-reads `.env` — a plain `docker restart`
keeps the old env, because `env_file` values are baked in at container creation:

```bash
docker compose up -d api           # recreates with the new env; NOT `docker restart`
docker compose logs --tail 40 api  # the OPEN-ACCESS warning should be GONE now
```

(Dev only: if the Dodo client fails to resolve after a recreate, the anon
`node_modules` volume lost it — `docker compose exec api pnpm install --frozen-lockfile`.)

**Prod** — the keys are already declared in `docker-compose.prod.yml`; set the
same four values (plus `PUBLIC_URL=https://app.pendi.io`) in your deploy env.

Quick check the paywall is live:

```bash
curl -s http://localhost:3000/api/config/billing
# → {"trialDays":7,"price":{"amount":1000,...},"enabled":true}   (enabled:true = paywall ON)
```

---

## 4. Make the webhook reachable locally

Dodo calls your API server-to-server, so `localhost` is not reachable. **The first
subscription's state is written by the webhook** (reconcile-via-GET needs a `subId`
that a webhook first stores), so the webhook MUST land for entitlement to flip.

Get a public HTTPS tunnel to your local stack per **[DEV_TUNNEL.md](DEV_TUNNEL.md)** —
the shared dev-tunnel setup (a stable named tunnel is worth it once you'll test more
than once, and it doubles as the `tauri android|ios dev` tunnel). Then point the Dodo
webhook at your tunnel origin plus the webhook path:

```
https://<your-tunnel-host>/api/auth/dodopayments/webhooks
```

Leave `PUBLIC_URL=http://localhost:5173` (the success redirect is browser-side, so
localhost is fine there).

No tunnel? You can still exercise most logic via the Dodo dashboard's **"Send test
event" / resend**, and via the **admin access-code** path (§5.2), which grants
entitlement with no card or webhook.

---

## 5. Test the flows (the #98 acceptance criteria)

Observe results in: `docker logs -f pendi-api` (EntitlementService / billing_event
lines), `GET /api/subscription` (with a bearer token), the **admin** dashboard
`/billing` (per-user subscription + usage), **Mailpit** (`http://localhost:8025`,
trial-reminder emails), and **Surrealist** (the `subscription`, `billing_event`,
`trial_ledger` tables). Test card: **4242 4242 4242 4242**, any future expiry, any
CVC (see Dodo's test-cards doc for decline/3DS variants).

### 5.1 Trial start (happy path)

Sign up a **new** user → build through onboarding and create the account → the
**post-setup trial screen** appears (after the first-look act and the save,
never earlier) → "Start 7-day free trial" → Dodo hosted checkout → pay with
the test card → redirected to `/onboarding/return`. The `subscription.active` webhook lands →
`tier=trial, aiEntitled=true` → a `subscription.changed` SSE pushes to the client →
**AI unlocks live** (no refresh). Confirm `GET /api/subscription` shows
`{"tier":"trial","aiEntitled":true,...}`.

### 5.2 Access-code bypass (reviewers/testers, no card)

Admin dashboard → Billing → issue a `free_forever` code. In onboarding on the
web, "Have an access code?" → redeem → a `comp` entitlement is granted, AI
unlocks, no card. Store clients (iOS/Android) show no code entry; a code
redeemed on the web carries over when that account signs in there.

### 5.3 Cancellation

Settings → Subscription → "Open billing portal" → cancel. The
`subscription.cancellation_scheduled` webhook → `status=canceled`, **access kept
until period end**; at period end `subscription.expired` → `expired` → AI locks.
(Cancelling a trial cuts access immediately.)

### 5.4 Refund / dispute → immediate revoke

From the Dodo dashboard, refund the payment → `refund.succeeded` → entitlement
revoked **immediately** and the identity is abuse-flagged in the deletion-surviving
`trial_ledger` (blocks delete-then-resignup for a fresh trial). Disputes behave the
same.

### 5.5 Idempotency + stale-order safety

Resend the same webhook from the dashboard → the `billing_event` claim makes it a
single write (no double-apply). Because every apply reconciles via a fresh `GET`
to Dodo, an out-of-order/stale webhook can't regress the authoritative state.

### 5.6 Delete mid-trial

Delete the account while on trial → a `billing_cancel_tombstone` is written and the
Dodo sub is cancelled (no future charge). A late `subscription.renewed` webhook for
that user is **dropped** by the deny-list.

### 5.7 Token limits (optional)

Admin → Billing → lower the trial/paid token budget, then drive AI usage past it →
gated AI routes return **429 `AI_QUOTA_EXCEEDED`** and the client shows a warm
"limit reached, resets …" (never an upsell). BYOK / on-device are never metered.

---

## 6. Going live

Repeat §2 in **Live Mode** (live product, live API key, live webhook secret), set
`DODO_ENV=live` + the live values in prod env, and point the live webhook at
`https://app.pendi.io/api/auth/dodopayments/webhooks`. Confirm Dodo covers your
tax/merchant-of-record regions before enabling regional prices.
