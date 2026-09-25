# Pendi — Scheduling Model (recurring schedule + per-day overrides)

How Pendi stores and computes a day. The short version: **a user has a standing
schedule of recurring blocks, and individual days are small customizations over
it** — never a full per-day copy. This is the iCalendar/CalDAV _master + override_
model, adopted end-to-end.

## Why this model

A day plan is a set of timed events that mostly repeat. Snapshotting a whole
calendar per day duplicates the skeleton endlessly and can't express "every
weekday I focus 09:00–17:00, except this Tuesday I'm off." iCalendar already
solves exactly this (RFC 5545 §3.8.5):

- A **master VEVENT** with an **`RRULE`** defines a recurring series.
- A **`RECURRENCE-ID`** component sharing the master's `UID` **overrides one
  occurrence** (different time/title/…).
- **`EXDATE`** removes an occurrence; **`RDATE`** adds one.
- Clients **expand on read** — the store holds the master + a few overrides.

CalDAV (RFC 4791) and Google Calendar (`recurringEventId` + `originalStartTime`)
store recurring events the same way. We use the **semantics**; the canonical store
is typed rows (queryable), and we render real iCalendar only at the edges.

## Data model (typed rows; `@pendi/types`)

- **`ScheduleVersion`** — append-only, prioritized, time-ranged. A user can have
  several: a base (`priority 0`, open-ended) plus temporary ones. Fields:
  `{ priority, validFrom, validUntil, blocks: RecurringBlock[], source }`.
  - **`RecurringBlock`** = `{ uid, title, kind, activityType, rrule, startLocal,
durationMin, goal?, energyRequirement, value, recommendation }`. The `rrule`
    (e.g. `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR`) says _which days_ it recurs.
- **`DayOverride`** — a standalone per-day adjustment over the resolved schedule
  (does **not** create a version). `{ date, uid, op, patch? }` where
  `op = exclude` (→ EXDATE), `modify` (→ RECURRENCE-ID), or `add` (→ one-off).
  This is where weather copy, AI personalization, moves/skips, and outcome logging
  live. The **LLM anomaly layer** writes these.

### Resolving a day

1. **Resolve the schedule version** for the date: among versions whose
   `[validFrom, validUntil]` covers it, take the **highest `priority`** (tie-break
   newest). A _temporary_ change is just a higher-priority bounded version that
   reverts when its range ends.
2. **Expand** that version's blocks for the date (a block is included when its
   `RRULE` occurs on that weekday).
3. **Apply that date's overrides** (exclude/modify/add).
4. **Compute the energy curve** (engine `expandSchedule`) and return the usual
   `GeneratedDayPlan` — the client contract is unchanged.

Engine: `buildBaseSchedule`, `resolveSchedule`, `expandSchedule`
(`packages/ts/engine/src/schedule.ts`). Storage: `schedule` + `override` tables
(`apps/pendi/api/src/store/surreal.store.ts`). iCalendar render: `ical.js`
(`apps/pendi/api/src/plans/ics.ts`).

## Append-only & immutable history

**Past schedules are never rewritten** — time is gone. Updating the schedule
**appends a new version** effective from a date forward; resolving an old date
still picks whatever version was effective then. Day-to-day tweaks are override
rows, which are immutable historical record once the day passes.

Temporary **ranged** versions (`validFrom`/`validUntil`, `priority > 0`) layer a
bounded stretch over the base schedule and expire by themselves — the mechanism
behind pursuit finish pushes ([GOALS.md](GOALS.md#suggestion-vs-finish-push)).

## Profile-driven, never assumed

- **Commitments, not just "work".** Scheduled obligations are a typed list —
  `Commitment { type: work|school|class|appointment|other, label, days, start,
end, location? }`. Days and hours come from the profile (no Mon–Fri / 9–5
  assumption; "weekend" is subjective). Commitments are the day's fixed anchors;
  irregular weeks are temporary schedule versions.
- **Goals carry placement metadata.** Each goal has a **category** (Exercise,
  Practice, Create, Play, Read, Social, Relax…) that sets its icon, energy demand,
  and a research-backed default time-of-day, plus a user-overridable **preferred
  window**. The engine places goals **around commitments** into distinct,
  non-overlapping slots by energy + preference (ENERGY_MODEL §6) — so cardio lands
  in the morning, reading in the evening.
- **Goals are uncapped, overflow is honest.** The "~5–9 events/day" budget
  (ENERGY_MODEL §5) is **advisory, not a limit** (SDT autonomy). When goals exceed
  the day's free time, the engine schedules what fits and **surfaces the rest** as
  "didn't fit" — it never silently overlaps them.
- **Overlaps are preserved, not flattened — the day CAN collide.** The two bullets
  above describe goal placement only. `resolveDayConflicts` partitions blocks into
  _fixed_ (`kind === "work"`, any non-recurring block, anything the user pinned) and
  _mobile_, and **only mobile blocks yield**; every fixed block is emitted verbatim
  with no collision check. So two commitments, a pinned project session over a
  meeting, or an imported calendar event landing on a standing work block all
  survive as a genuine overlap. That is deliberate — the timeline lane-packs
  overlapping blocks side by side, and **Pendi never moves what it does not own**:
  shifting an imported event would be Pendi rewriting someone's real calendar.
- **A clash Pendi cannot settle is surfaced, never repaired.** `GeneratedDayPlan`
  carries `conflicts: PlanConflict[]` — structured, pointing at specific block
  uids, and deliberately un-repaired. `double_booked` means two _immovable_ blocks
  overlap; `suspected_duplicate` means two _imported_ events look like the same
  real meeting arriving from two calendars. The user answers, and the answer is
  stored in `plan_conflict_decision` so a recurring clash stops asking. Absent
  `conflicts` means the pass did not run, which is not the same as "no conflicts".
  Distinct from `conflictNotes`, which is prose about repairs the engine already
  made.
- **One answer does change the day: `merged`.** Saying "these two imported events
  are the same meeting" folds the pair into a single anchor spanning the UNION of
  what both calendars claim, carrying both names in `origin`. That is not Pendi
  moving something it does not own — no time is invented and none is dropped —
  it is the user's own statement about their calendars being honoured. `accepted`
  and `distinct` only stop the question.
- **A late release is the user's call, not the engine's.** Tracked releases
  get one suggested watch slot in free evening time, never before the releases
  it names are out (read on the user's wall clock — `wallOf`). One that lands
  after the evening watch window follows `profile.media.lateRelease`: `stay_up`
  gives it a second slot, the first free one from its release time that night,
  past bedtime, so an earlier show keeps its evening; `next_evening` places it
  the next evening and says so in `conflictNotes`. One that fits the window but
  finds no free slot is noted as keeping, with no promise about tomorrow. The
  window's edge is a fixed hour before the profile's sleep on both days — a
  late-night override or a pushed wind-down does not widen it — because
  tomorrow's plan cannot see tonight's placed blocks and must reach the same
  answer. Absent behaves as `next_evening` and the note also says where to
  choose — nothing keeps a person up that they never asked for, and nothing
  decides for them silently. The plan fetches releases from yesterday through
  tomorrow so both answers can be honoured; the engine picks the day. The
  control lives on the Playlist section of the Life tab.

## Endpoints

- `POST /plans/generate` — resolve + expand a day → `GeneratedDayPlan`.
- `POST /plans/schedule` — append a schedule version (a temporary one is a higher
  priority with a bounded range).
- `POST /plans/override` — save a per-day adjustment (skip/move/swap/outcome).

### Outbound calendar feeds

A feed URL is token-in-the-path and unauthenticated, because no calendar client can
send a bearer token. The token IS the credential; rotating it is the revoke button,
and an unknown token answers **404, never 401** — any difference between "never
existed" and "used to" is an oracle for someone walking the token space.

- `GET /calendar/feed/:token.ics` — the PRIVATE feed: the standing schedule as a
  subscribable recurring calendar (master `RRULE` + `RECURRENCE-ID`/`EXDATE`),
  rendered at request time, so schedule edits show up on the subscriber's next poll.
- `GET /calendar/public/:token.ics` — the PUBLIC free/busy feed. **Off by default**;
  presence of `publicToken` on the `calendar_feed` row is the on-switch, so
  disabling it makes the URL 404 by construction, indistinguishable from a token
  that never existed. Same times and recurrence, every event reduced to `Busy`.
  Block uids encode user labels (`goal-<slug>`), so they are salted with
  `publicSalt` and hashed before publication — publishing them raw would defeat the
  entire feature.
- Imported (`extcal-`) events are excluded from **both**. For the private feed that
  stops a plan which subscribes to a calendar that subscribes back to Pendi from
  echoing events into a loop; for the public one it also avoids republishing a third
  party's meeting times to a world-readable URL. The honest consequence is that the
  busy feed **under-reports** how busy you are, and the settings copy says so.
- `DTSTAMP`/`LAST-MODIFIED`/`SEQUENCE` come from `calendar_feed.revision` via
  `icsRevisionFor`, which also folds in the render day — a ranged `ScheduleVersion`
  reaching its `validFrom` changes the document with no write at all, and a
  `SEQUENCE` that did not move there would let clients discard the update. ETags
  hash the rendered body; `If-None-Match` answers 304.

## Sources

See [`research/`](research/): RFC 5545 (iCalendar), RFC 4791 (CalDAV), and the
Google Calendar recurring-events model; libraries `ical.js` and `rrule`.
