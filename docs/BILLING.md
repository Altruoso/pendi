# Billing & entitlement — the model behind the shapes

Why the billing types look the way they do. The shapes themselves live in
[`packages/ts/types/src/billing.ts`](../packages/ts/types/src/billing.ts) and are
documented there in one or two lines each; this is the longer argument those
lines point at.

Three neighbouring documents cover the parts that are not about shape:

- [BILLING_TRANSITIONS.md](BILLING_TRANSITIONS.md) — normative rules for a user
  moving between web billing and store billing, in both directions.
- [WEBHOOK_EVENTS.md](WEBHOOK_EVENTS.md) — which events each provider dashboard
  must be configured to fire.
- [DODO_SETUP.md](DODO_SETUP.md), [IOS_IAP.md](IOS_IAP.md),
  [ANDROID_IAP.md](ANDROID_IAP.md) — per-provider setup.

---

## What the paywall gates

The paywall gates **only Pendi-hosted AI**. Pendi charges for tokens Pendi pays
for, so the bring-your-own-key and on-device connectivity modes
([ARCHITECTURE.md](ARCHITECTURE.md)) are exempt by construction. Every AI gate in
the product reads exactly one record — `subscription:<userId>` — and nothing
else. No feature outside hosted AI consults it.

## One record, many providers

`SubscriptionRecord` holds a `sources` map keyed by `BillingProviderKind`
(`dodo` / `rc` / `comp` / `stripe`). A source is present only when the user has,
or once had, that provider. This is the concrete form of the repo-wide rule in
[AI.md](../AI.md) § "Provider-agnostic data shapes": **adding a provider must be
a new value, never a schema change.** The record used to carry named `dodo` /
`rc` / `comp` slots, which meant a fourth provider was a migration; the keyed map
replaced them.

**Which adapter family writes which field on a `SubSource`.** Everything in
`SubSourceBase` (`status`, `expiresAt`, `graceUntil`, `updatedAt`) is written by
every adapter — that shared floor is what lets `isSourceActive` be uniform. Most
of the rest are optional because they belong to one family — the exceptions are
listed under the table — and a new adapter author should be able to see the
boundary before deciding where their fields go:

| Family                                                   | Writes                                                |
| -------------------------------------------------------- | ----------------------------------------------------- |
| Web/desktop billing (`dodo`, and `stripe` when it lands) | `customerId`, `currentPeriodEnd`, `cancelAtPeriodEnd` |
| A store, via `rc`                                        | `store`, `multiStore`                                 |
| A comp grant                                             | `code`, `kind`                                        |

Crossing a line is a bug worth catching in review: a store adapter writing
`currentPeriodEnd` is claiming a period the store never told us about.

The fields that sit outside the table do so on purpose:

- **`subId`** — written by any provider that has a subscription identifier at
  all, web or store. The identifiers are not alike: RevenueCat's is the
  **product** id rather than a per-purchase one (see § "Revocation is sticky").
- **`trialEndsAt`** — adapter-fed by any provider whose event reports a trial
  window, and it carries that **provider's own** trial end. Distinct from the
  server-owned `trialAccessUntil` below: a trialing source surfaces the
  **earlier** of the two on `EntitlementDTO.trialEndsAt`, so a provider offering
  a longer trial than the identity has window left cannot extend it.
- **`noFreeTrial` / `trialAccessUntil`** — server-owned rather than
  adapter-owned; no adapter writes them. See § "One free trial per identity,
  ever".

AI.md cites two shapes as the reference-correct patterns to copy:

- **`NormalizedSubEvent`**, here — one `provider` discriminant plus the fields
  every adapter can speak, produced by each provider adapter from a webhook or an
  IAP validation. `EntitlementService.applyEvent`
  ([`packages/ts/billing/src/entitlement.service.ts`](../packages/ts/billing/src/entitlement.service.ts))
  is its only consumer, so the engine never learns a vendor's dialect.
- **`WebhookHealthRow`**, in
  [`packages/ts/data/src/repositories/billing.repository.ts`](../packages/ts/data/src/repositories/billing.repository.ts)
  — the same discipline applied to observability rows.

The corollaries that keep it honest:

- **`isPaidProvider(kind)` / `PAID_PROVIDERS`, never an inline brand branch.**
  A hardcoded `source !== 'dodo' && source !== 'rc'` silently treats every future
  paid provider as free — it fails in the direction that gives away the product,
  and it fails without an error. `comp` is the only kind outside the set: it is a
  reviewer/promo grant, not a billing method.
- **Name the concept, not the vendor.** `BillingTimelineType` has `refund`, not
  `dodo_refund` or `rc_refund`; a refund is a refund whoever processed it.
  `reconciled` is the one value that names no provider event at all — it is our
  own local drift-heal.
- **Model the axis, not the brand.** `ManagementPlatform` (`web`/`ios`/`android`/
  `none`) answers "where can this be managed"; `StorePlatform` (`ios`/`android`)
  answers "which store sells the product". Neither is `appstore`/`playstore`, and
  neither is a provider.
- **`aiEntitled` is a derived mirror**, recomputed from the sources on every
  write. It exists so a read path can answer without walking the map. Nothing may
  set it by hand — a hand-set mirror is a lie the next reconcile will not catch.

Brand names remain legitimate in exactly one place here: the adapter files
(`*.provider.ts`), which exist to speak one vendor's dialect, plus the enum
values and env var names.

## Two questions about "active", two directions to fail

Two exported predicates look similar and mean opposite things. Both are pure and
shared by client and server.

**`isSourceActive(source, nowMs)` — may this source grant access right now?**
It fails **closed**: when the answer is unclear, nobody gets free AI.

| Status                          | Result                                                              |
| ------------------------------- | ------------------------------------------------------------------- |
| `refunded` / `disputed`         | `false` immediately, whatever expiry remains — revocation overrides |
| `paused` (Android)              | active until `graceUntil ?? expiresAt`; **no known end → `false`**  |
| `canceled`                      | active until the paid period ends — cancellation is _scheduled_     |
| `active` / `trialing` / `grace` | active until `graceUntil ?? expiresAt`; no end → `true`             |
| `expired`                       | `false`                                                             |

The two rows worth dwelling on:

- **`paused`.** An Android pause takes effect when the paid period ends, so
  access is retained until then — the user paid for it. But a pause with no known
  end fails closed, unlike `active`: a paused subscription is not being billed,
  so an unbounded grant would simply never expire.
- **`canceled`.** This means a cancellation is _scheduled_, not that access has
  stopped. The `now < until` check is what ends it.

**`entitlementHasActivePaidSource(dto, nowMs)` — does a paid method still own
billing?** This is the client-side single-biller exclusivity gate: while it is
true, no other billing method may open a checkout or a payment sheet. It is
deliberately **wider** than access-activeness, and fails in the opposite
direction — towards refusing a second purchase rather than towards granting
access:

- A scheduled cancellation still owns billing until its period truly lapses.
- A `paused` store subscription counts as **unended even with no known expiry**,
  because a pause can resume billing and starting a second method would
  double-bill. This is the exact inverse of `isSourceActive`'s treatment.
- `comp` never counts. A promo or reviewer grant must not stop a real paid
  signup.

The user-visible consequence of getting this wrong is a double charge, which is
why the gate lives in the UI rather than in a reconcile after the fact — see
[BILLING_TRANSITIONS.md](BILLING_TRANSITIONS.md) § "Prevent the double-purchase
in the UI".

## One free trial per identity, ever

Three fields carry the trial rules, and they are not interchangeable.

- **`SubSource.noFreeTrial`** — set on a repeat (or abuse) identity's trial
  source. The free-trial window grants **no** access at all, so entitlement
  begins only when the first real charge posts and the status turns `active`. The
  point is that a returning customer can still subscribe and pay; they just don't
  get a second freebie.
- **`SubSource.trialAccessUntil`** — the server-owned bound on a _trialing_
  source's free access: the end of this identity's one trial window
  (`trialStartedAt + trialDays`). A first-ever activation stamps a fresh full
  window. A returning identity that is still inside its window resumes the
  **original** end rather than being handed a fresh seven days. Once the first
  charge posts it stops mattering. It withholds a _duration_; `noFreeTrial`
  withholds _everything_.
- **`EntitlementDTO.trialEligible`** — the client-facing answer to "may this
  identity still start or resume its one trial": never trialed, or still inside
  the window its first activation opened. It goes false once the window is spent
  or the identity is refund/dispute-flagged, and it is only set while the user is
  Free. A returning Free user inside the window sees `trialEndsAt` set to the
  original window end, so the UI can be honest about how much is left.

## Revocation is sticky, and only two things lift it

A `refunded` or `disputed` source stays revoked. Two flags on
`NormalizedSubEvent` can lift it, and they are not the same flag:

- **`reversal`** — true only for an explicit payment-revocation reversal (a Dodo
  dispute won, an RC refund reversed). It alone lifts a sticky refunded/disputed
  source **and** clears the abuse flag. A routine `active`/`renewal` event, or a
  bare reconcile GET, never does.
- **`freshPurchase`** — true for an event proving the store took a genuinely new
  charge (RC `INITIAL_PURCHASE`) or moved a live subscription onto this account
  (RC transfer-to). It lifts the sticky source but **never** clears the abuse
  flag: a fresh purchase does not un-prove a chargeback.

`freshPurchase` exists because of a specific trap. RevenueCat's `subId` is the
**product** id — identical across every purchase a given user ever makes — so the
"a different `subId` means a new subscription" escape hatch can never fire for a
store re-purchase. Without this flag, a refunded user who re-subscribes would be
charged by the store and hold no access, forever.

Two more flags on the same event are observability-only and never touch
entitlement:

- **`multiStore`** — an RC reconcile found more than one live store subscription
  behind this user (family sharing, cross-store races). Mirrored onto the
  source's `multiStore` so the duplicate-billing alert can fire, and refreshed on
  every reconcile.
- **`unmappedLiveSub`** — the subscriber holds a live store subscription while
  the entitlement grants nothing, meaning the product is not attached to the
  entitlement (or the entitlement id is wrong). The store keeps charging a user
  that reconcile writes as `expired`. The write stays honest to the entitlement;
  the flag raises the `store_unmapped_sub` alert so a human fixes the mapping.

**A revocation we cannot attribute is never quietly dropped.** When a refund or
dispute arrives for a customer no user can be resolved from, money has moved and
no entitlement changed — the one failure that must not pass silently. The
webhook answers non-2xx so the provider keeps retrying (a later delivery may
land after the customer mapping does), and the same path persists an
`orphaned_revocation` billing alert so an admin sees it while those retries run.
The alert is what makes the failure visible; the retries are what may still fix
it without anyone touching a record.

## Not every delivery is a snapshot

`NormalizedSubEvent.partial` marks a **status-only assertion** whose payload does
not carry authoritative subscription state — no period end, no
cancel-at-period-end, no trial window. Dodo's `payment.succeeded` (a Payment
object) and `dunning.recovered` (a DunningAttempt object) are the live examples:
neither is a subscription snapshot, and both arrive claiming something true about
status.

The writer merges **only** the status and the grace window, and must not touch
the fields the event cannot speak to. Without that rule an incomplete delivery
deletes a known `expiresAt` or un-schedules a pending cancel, purely because the
payload had nothing to say about them.

Anything whose payload _is_ a subscription — every subscription-shaped webhook,
and every reconcile-via-GET — is never partial and rewrites the whole source.

## The timeline: our history, not a provider's

`BillingTimelineEvent` (#131) is an append-only, per-user row describing what the
**entitlement engine did**, so a user's web → store move reads as one continuous
story instead of two disconnected provider dashboards. It is keyed by `provider`,
the `store` axis and `origin` — never a per-provider column — so a new provider
adds enum values, not columns. The `store` value is carried, never switched on.

Its `id` is a composite idempotency key, so a redelivered webhook writes the same
row rather than a second one. Rows are **retained through account deletion** for
money-safety: a chargeback or a tax question can outlive the account, and the
timeline is the only record of what we did.

`BillingTimelineOrigin` separates a provider webhook from a reconcile (live GET
or local recompute), an admin action, and a cron, because "who caused this row"
is the first question anyone asks of a surprising one.

Two fields tune what lands there:

- **`timelineType`** — the adapter's faithful classification when it knows it
  (RC `INITIAL_PURCHASE` → `purchase`). The capture hook falls back to a
  status-transition heuristic when it is absent; the adapter's answer is the
  better one whenever it has one, which is why the field exists at all.
- **`timelineSuppress`** — set by an adapter for a _redundant_ delivery carrying
  no distinct transition: Dodo's `payment.succeeded` and generic
  `subscription.updated` re-affirm an activation that `subscription.active` /
  `.renewed` already recorded. Entitlement still applies the event; only the
  timeline is spared a duplicate or conflicting row. It is never set for a real
  state change.

`UserTimelineEntry` / `UserTimelineView` merge these engine rows with admin
actions from the audit log into the one feed an admin reads. It pages on
`nextBefore`, the `at` cursor for the next (older) page, present only while more
rows remain.

Charge amounts (`amount`, in **minor** units — 1000 = $10.00 — plus an ISO 4217
`currency`) travel for the timeline and observability only. The entitlement logic
never reads them, so carrying money on the event leaves the money paths
untouched. The adapter normalizes to minor units at the edge.

## Attributing a store purchase without a client SDK

A bare store transaction has no idea who the Pendi user is. StoreKit's
`appAccountToken` only accepts a UUID, so the client derives one
**deterministically** from the Pendi `userId`: a UUIDv5 (RFC 4122, SHA-1,
name-based) under the fixed namespace `PENDI_IAP_NAMESPACE`. Play's obfuscated
account id works the same way.

The same user therefore always attributes to the same token, which buys two
things at once: the server can correlate a bare store transaction back to an
account, and it can verify a submitted receipt was bought by the signed-in user.

`uuidV5` is implemented over WebCrypto so it is byte-identical in the browser
(app-core) and in node (the API) — that identity is the entire point, and
[`iap-token.test.ts`](../packages/ts/types/src/iap-token.test.ts) pins the
namespace constant so it cannot drift. WebCrypto and `TextEncoder` are reached
structurally through `globalThis` because this package compiles against the bare
ES lib (no DOM types, no node types) while both globals exist at runtime in every
environment Pendi supports: browsers, WebViews, and node ≥ 19.

`IapValidateRequest.fetchToken` carries the store receipt to register with
RevenueCat before reconciling — the StoreKit 2 signed transaction (JWS) on Apple,
the purchase token on Play. There is no client-side RC SDK, so a _fresh_ purchase
must carry it; without it the endpoint can only re-read state RevenueCat already
knows. The server never trusts the client's receipt on its own.

## Config: pricing, product ids, and the sandbox escape hatch

`BillingConfig` (`config:billing`) is admin-managed and deliberately over-shaped
for today's flat $10/month: `regions` (region code → price, falling back to
`default`) and `providerRefs` exist so regional pricing is a **data** change
later rather than a code change.

`storeRefs` keys product ids by `StorePlatform` — the axis a mobile client
actually queries StoreKit or Play with — and is distinct from `providerRefs`,
which keys payment providers. Conflating "which provider" with "which platform"
is the mistake the two separate maps prevent. `PublicBillingConfig` exposes the
same ids as `storeProductIds`, so a mobile client with an IAP bridge can look the
product up instead of hardcoding an id.

`sandboxUserIds` is a QA escape hatch: user ids allowed to gain entitlement from
**sandbox** store receipts in **production**, because license-tester purchases
are always sandbox. It is admin-managed at runtime, unioned with the
`BILLING_SANDBOX_USER_IDS` env seed, and never exposed through
`PublicBillingConfig`.

`UsageSummary` reports a **sliding** `periodDays` window, not a counter that
zeroes on a date: usage ages out continuously. The client shows the window length
and never a fake reset time, and the exhausted state is a warm "limit reached"
message rather than an upgrade paywall.
