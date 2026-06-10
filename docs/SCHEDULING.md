# Pendi — Scheduling Model (recurring schedule + per-day overrides)

How Pendi stores and computes a day. The short version: **a user has a standing
schedule of recurring blocks, and individual days are small customizations over
it** — never a full per-day copy. This is the iCalendar/CalDAV *master + override*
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
    (e.g. `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR`) says *which days* it recurs.
- **`DayOverride`** — a standalone per-day adjustment over the resolved schedule
  (does **not** create a version). `{ date, uid, op, patch? }` where
  `op = exclude` (→ EXDATE), `modify` (→ RECURRENCE-ID), or `add` (→ one-off).
  This is where weather copy, AI personalization, moves/skips, and outcome logging
  live. The **LLM anomaly layer** writes these.

### Resolving a day

1. **Resolve the schedule version** for the date: among versions whose
   `[validFrom, validUntil]` covers it, take the **highest `priority`** (tie-break
   newest). A *temporary* change is just a higher-priority bounded version that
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

## Profile-driven, never assumed

- **Work days come from the profile**, not a hard-coded Mon–Fri — "weekend" is
  subjective (shift work, retail). `work.days` is whatever the user picks;
  irregular weeks are temporary schedule versions.
- **Work hours come from the profile** (`work.start`/`work.end`), not 9–5.
- **Goals are uncapped.** The research-backed "~5–9 events/day" (ENERGY_MODEL §5)
  is **advisory guidance, not a limit** — autonomy wins (SDT). If the user wants
  to game, practice piano, socialize, and do art *every day*, all four are
  scheduled. The energy model informs *ordering*, never a cap.

## Endpoints

- `POST /plans/generate` — resolve + expand a day → `GeneratedDayPlan`.
- `POST /plans/schedule` — append a schedule version (temporary = higher priority
  + bounded range).
- `POST /plans/override` — save a per-day adjustment (skip/move/swap/outcome).
- `GET /plans/calendar.ics` — the standing schedule as a **subscribable recurring
  calendar** (master `RRULE` + `RECURRENCE-ID`/`EXDATE`).
- `GET /plans/:date.ics` — a single expanded day.

## Sources

See [`research/`](research/): RFC 5545 (iCalendar), RFC 4791 (CalDAV), and the
Google Calendar recurring-events model; libraries `ical.js` and `rrule`.
