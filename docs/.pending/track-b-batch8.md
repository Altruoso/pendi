# Track B · batch 8 — reasoning lifted out of source comments

Durable design reasoning removed from five API service files during the comment
sweep. Each item names the doc and section it belongs in; nothing here is new
policy, it is prose that was living in a `.ts` file where nobody maintains it.

## docs/BILLING.md — new section, "The alerts dashboard is a bounded scan"

From `apps/admin/api/src/billing/billing.service.ts` (`billingAlerts`). The code
keeps a compressed two-line version of the rule; the argument belongs here.

- Every scan behind the operator-attention view is bounded AND ordered by
  `updatedAt DESC`. Both underlying sets grow **monotonically** — expired sources
  stay on the subscription record, and a cancel-tombstone is a permanent
  deny-list entry — so a table will eventually outgrow its `LIMIT`. An unordered
  scan then returns an arbitrary subset, and live alerts vanish from the page
  while the overview's unbounded counts still count them. Recency-ordering biases
  the truncation toward live records, and every section reports `truncated` so
  the page can say "showing the first N" instead of implying completeness.
- The store-sub-on-a-blocked-account join runs **from the subscription side**, so
  the 500-row bound holds by construction. Feeding up to 1000 tombstone ids into
  a 500-row subscription query silently dropped rows. The consequence to state in
  the doc: only accounts whose subscription row still exists can appear there —
  a purge erases the record — and fully-deleted stragglers surface through the
  tombstone queue instead.
- The stuck-tombstone predicate lives **in the query**, not in JS after it, so the
  `LIMIT` bounds the stuck set rather than the scan. A blind scan let stuck rows
  past the window disappear from the list while the overview still counted them.
- Webhook staleness: the window (32 days) comfortably exceeds a monthly renewal
  cycle, so an active paid subscription with no webhook inside it means the
  provider dashboard's webhook is mis-configured. A provider with no live
  subscription never alarms. This is the shape the sandbox-delivery incident
  argued for.

## docs/NOTIFICATIONS.md — extend § "mediaReleases"

From `apps/pendi/api/src/media/release-notifications.service.ts`. The class
header now points here; the two-pass detail was removed from it.

1. **ENQUEUE** — releases whose `releaseAt` fell inside the lookback are matched
   to the users tracking them (one batched, index-usable reverse lookup) and
   written as `pending` rows on a natural composite id
   (user + provider + externalId + stable release key), so re-noticing the same
   release is a no-op. Skips: completed titles, episodes already watched,
   releases that predate the user's tracking (no onboarding backfill blast),
   imprecise provider placeholder dates, and users with the category off.
2. **DELIVER** — pending rows are grouped per user and sent when that user's
   local clock says it is a decent hour, at most one roll-up per waking period.
   Rows flip to `sent` ONLY on a real delivery (`delivered > 0`); a hold, a
   device-less account or a transport failure leaves them pending. A daily prune
   keeps undeliverable news from piling up.

Worth stating beside the `rhythms` "no durable queue" paragraph already in that
file, since the two senders are argued against each other there.

## docs/PROJECTS.md — extend § "Group projects", and a new note on deletion

From `apps/pendi/api/src/projects/projects.service.ts`.

- **Deleting a project cascades; shelving does not.** A cadence orphaned by its
  parent's deletion is unrecoverable by any repair path, and a ledger row or a
  time slice pointing at a project nobody has is equally unreachable. Deletion is
  an explicit erase and the product already offers the lossless alternative —
  shelving ("I'm letting this go") cascades nothing at all
  (docs/WELLBEING_EVIDENCE.md §4.5).
- **The cascade runs over the whole roster, not the owner.** Members log their
  own reality on a shared project and the ledger mirror records it under THEIR
  user id, so an owner-only cascade leaves every member's rows behind with a
  `subjectId` that resolves to nothing, still showing in their own ledger read.
  Those rows carry `user`, so account deletion still reaches them — an orphan
  rather than a leak, but an orphan the model is meant to stop creating.
- **Removing a step is not the project's cascade.** It is a routine edit on a
  live project, so only that step's progress events and slices go.
- Group projects run member-PARALLEL: with two or more accepted hands the
  single-resource capacity fill overstates the calendar, because independent
  steps held by different people overlap. Per-step dates therefore prefer the
  allocation walk while the chain math (slack, criticality, buffer, health)
  stays CPM-derived.

## No doc of record for weather

`apps/pendi/api/src/weather/weather.service.ts` carries genuine upstream quirks
(best_match over-calling thunderstorms in both the daily aggregate and the live
nowcast; the multi-model rescue/veto being symmetric and requiring ≥2 votes; the
archive being reanalysis and therefore exempt) and there is no `docs/WEATHER.md`
to point at — `docs/ARCHITECTURE.md` names Open-Meteo in one line and
`docs/ENERGY_MODEL.md` covers weather's effect on the curve, not the fetch. The
quirks stayed in the source, compressed. **Proposal:** a short `docs/WEATHER.md`
covering the consensus rules and the today-is-the-location's-clock window, so
those comments can shrink to a pointer.
