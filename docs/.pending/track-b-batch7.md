# Track B, batch 7 — reasoning lifted out of source comments

Durable design reasoning that was narrated in a source file and does not yet
appear in any doc of record. Each entry names the doc and section it belongs in.

## → `docs/NOTIFICATIONS.md`, new section after "Defaults are a decision about people who never opened the screen"

**How a plan-block nudge is actually delivered: a durable queue, not a
per-minute plan regeneration.** (from
`apps/pendi/api/src/plans/plan-block-notifications.service.ts`)

The sweep runs two passes over `plan_block_notice`:

1. **Materialize** — once per user per LOCAL day, at the first sweep after their
   local wake, the day is regenerated deterministically (`refine: false`, so it
   is free and needs no AI key), the blocks flagged `notifyAtStart` are found,
   and one row per block is enqueued at `start - lead`. Rows are keyed by
   (user, local date, block uid), which is what makes RECONCILIATION fall out
   for free: re-running the pass for a day that has changed moves the pending
   row of a block that moved and deletes the row of a block that is gone,
   because both address the very same record id. Anchoring to wake rather than
   local midnight means a day edited overnight is read AFTER the edits.
2. **Deliver** — rows whose moment has arrived are sent. A row flips to `sent`
   ONLY on a real delivery (`delivered > 0`); an unreachable device leaves it
   pending for a later sweep, and a row whose block has already STARTED is
   deleted rather than sent, because "about to start" after the fact is simply
   false.

Two properties are worth stating in the doc because they are easy to undo:

- **The queue's state lives in SurrealDB, never the cache.** `CacheService`
  returns null on any Valkey error, drops failed writes, and degrades to a
  per-process Map when `VALKEY_URL` is unset, so cache-held markers would mean
  duplicate pushes from every replica. Valkey is the cross-replica tick lock
  only, and that lock deliberately fails OPEN — a cache outage must not be able
  to switch the feature off.
- **Why no waking-band filter.** An earlier cut dropped any nudge landing
  outside the profile's wake/sleep band. Reaching this queue already takes three
  deliberate acts (category on, per-block flag on, a lead chosen), so silencing
  a flagged 05:00 departure is Pendi overruling a decision the person made three
  separate times — and it did so with nothing in the editor, the details sheet
  or any log saying the nudge would never come. The honest place to raise it is
  the point of consent: the editor says "that lands at 4:50 AM, before your
  usual 7:00 start" and still lets them have it. The filter also had a bug of its
  own: `notifyAt` is by construction earlier than `startAt`, so a flagged block
  AT the wake time (07:00 with a 07:00 wake) computed a 06:50 nudge that fell
  outside the band and could never fire — the first block of the day being
  exactly the one you would flag.

## → `docs/SCHEDULING.md`, § "A clash Pendi cannot settle is surfaced, never repaired"

**Standing conflict answers are applied in the API service, never in the
engine.** (from `apps/pendi/api/src/plans/plans.service.ts`)

The conflict pass is a pure function of the day's blocks. A person's standing
answers are neither an input to that computation nor derivable from it, so
pushing them down would mean every caller of `expandSchedule` — the on-device
path, the free/busy intersection, every test — has to carry a user's decision
set to get a correct day out.

Worth adding to the doc's existing paragraph on resolutions: **every** resolution
suppresses the question, not just two of them. `PlanConflictDecision` defines all
three as permanent statements about the PAIR rather than about one morning,
precisely so a standing 09:00 clash between a work calendar and a family calendar
stops asking after the first answer. Undoing a decision
(`DELETE /plans/conflicts/decisions/:key`) brings the question back and unfolds a
merged pair, because nothing was ever written to a stored block — Pendi still
never moves what it does not own.
