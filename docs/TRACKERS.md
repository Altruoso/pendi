# Pendi — Trackers (a counted series, its ambient signals, and its goal)

A tracker is a named thing the person counts per day: "Anime episodes", "Game
hours", "Cups of water", "Stuck to my plan". It is the most literal feature in
the product — a number against a date — and almost all of its design is about
the two places a literal number stops being literal: what an absent day means,
and who else gets to see the goal.

The types live in `packages/ts/types/src/trackers.ts` (the entity, its groups
and its DTOs) and `tracker-signals.ts` (the catalog of ambient signals a tracker
can be fed from). This document carries the reasoning; the types carry the
contract.

Related reading: [WELLBEING_EVIDENCE.md](WELLBEING_EVIDENCE.md) §4.1 on what
counters cost when they are pointed at something enjoyable, and §4.7 plus §8
principle 10 on never scoring a daily quantity.

## The series

A tracker's dated readings live in ONE `data` blob on the row —
`counts[YYYY-MM-DD] = n`, with an optional `notes[YYYY-MM-DD]` — rather than in
a per-day table. One row means the whole series is read and shared in a single
fetch, so every dashboard placement pointing at the same tracker id sees the
same live data, and the heatmap, the histogram and the line chart are three
VIEWS over one thing rather than three queries.

Three consequences worth stating out loud:

- **A missing key and a `0` both mean "nothing logged".** Nothing in the system
  distinguishes them, and no surface should try to: an empty cell is an empty
  cell whether or not somebody once wrote a zero in it. (This is the opposite of
  the rule for the tracker's `target`, below, where `0` is a real statement —
  they are different fields answering different questions.)
- **Edits are retroactive AND future.** Any date key can be set. There is no
  "today only" write path, because remembering yesterday is the ordinary case
  and forbidding it would make the honest number the hard one to record.
- **An EDIT replaces the blob wholesale**, never a nested merge. A merge cannot
  express deletion, so removing a day would silently keep it. Whole-blob writes
  are what make "I logged that on the wrong date" fixable. A TAP is the one
  exception, and has its own door — see below.

Days are LOCAL days. `localDayISO()` is the one canonical helper, and both the
capture table and the heatmap bucket through it. `new Date().toISOString()
.slice(0, 10)` is the UTC day, and using it lands an evening action on
tomorrow's cell for everybody west of UTC.

### The tap is a delta, not a write

`POST /tracker/:id/log { delta, date?, tz? }` moves ONE day by a signed amount,
server-side, in one transaction — and it exists because the whole-blob rule
above cannot express a tap safely.

Replacing the series means reading it, adding one, and writing it back. Two taps
that both read `3` both write `4`, and one of them is simply gone. That is not a
theoretical race: a phone widget, a browser tab and a chat bot can all log the
same glass of water in the same second, and the whole point of the bot is that it
acts while the person is somewhere else. So the arithmetic happens where the data
is, and the response is what the day now reads rather than what the client
guessed.

Four rules every door agrees on, stated once here and once on
`LogTrackerRequest`:

- **`delta` is signed.** Negative is the undo of a mis-tap, not a second verb, so
  nothing has to remember the previous value.
- **The result floors at 0.** A tracker counts doings; -1 pushups is not a
  reading, and clamping makes over-undoing harmless rather than inexplicable.
- **A result of 0 REMOVES the day key**, so an over-undone day reads as
  un-logged — which is what the heatmap's empty cell already means — rather than
  as a deliberate zero.
- **Manual trackers only.** A `derived` tracker's days are computed from its
  signal spec on every read, so a written value would be overwritten by
  arithmetic; an `external` one belongs to the caller that ingests it. "Manual"
  is judged the way `TrackerSource` judges it — absent, `manual`, or the legacy
  `self` — so trackers made before that rename stay tappable.

Everything else still goes through the wholesale write: an edit made in a form,
a retroactive correction, a deleted day. The delta is for the gesture that says
"one more", and nothing else.

## Where the numbers come from

`TrackerSource` has three values:

| source     | who writes the days                                                         |
| ---------- | --------------------------------------------------------------------------- |
| `manual`   | the person taps to log — the off-app metrics (water, pushups)               |
| `derived`  | nothing is stored; the days are computed on read from an ambient app signal |
| `external` | an outside caller ingests dated readings (the documented `api` shape)       |

Legacy rows spelled these `self` / `activity` / `api`, and the schema maps them
forward on read via a `z.preprocess`, so old rows keep parsing and no migration
was needed. The same "keep old rows readable" instinct produced
`trackerWithSignal()`: a legacy single-metric derived tracker carries
`activityMetric` instead of a `signal`, and the helper back-fills a
`{ system: "plan", metric, aggregate: "sum" }` spec on read. It is idempotent
and a no-op once a real `signal` exists — a read-time shim, never a write.

## Ambient signals

A `derived` tracker holds a `TrackerSignalSpec`: WHAT to observe, from which
subsystem, folded how.

- **`TrackerSystem`** names the subsystem being observed (`plan`, `pursuit`,
  `project`, `rhythm`, `commitment`, `amenity`, `reader`, `library`, `messages`,
  `reactions`, `stories`, `media`). Adding a subsystem is a new enum value plus
  one derivation branch — never a schema or column change, per the
  provider-agnostic rule in `AI.md`.
- **A `TrackerSignal`** is one source: a `system` + `metric`, plus either a
  specific `ref` (an entity id, a counterparty) XOR a `filter` (a dynamic set
  the server resolves per system, e.g. `{ kind: "anime" }` → every tracked
  anime). Omitting both means the whole system for that user.
- **The effective source set** is the spec's inline `sources` ∪ the members of
  the referenced group, each mapped into the spec's own `system`/`metric`. Zero
  sources and no group means the spec's `system`/`metric` is itself the single
  source; one source is a plain single signal.
- **`TrackerAggregate`** folds many sources into one daily number: `sum`,
  `any` (presence — "did I do any of these"), `distinct` ("how many of them")
  or `max`.

### Groups

A `TrackerGroup` is a first-class reusable collection — "Family" as people,
"Anime" as shows — defined once and referenced by many trackers, each pairing it
with its own metric and fold. Its `refKind` (`TrackerRefKind`) is the ref
namespace its members live in, and it is what gates which signals may use the
group: a group of shows is offered to a signal whose catalog entry declares
`refKind: "media"`, and to nothing else.

### The catalog

`TRACKER_SIGNALS` in `tracker-signals.ts` is the list of signals actually
offered, and it is deliberately a flat data table rather than a code path: a new
row surfaces in the config picker automatically, and `trackerSignalDef()` is the
only lookup. Each row declares its `label` and `unit` (what the picker shows),
`needsRef`/`refKind` (whether it must be pointed at something, and at what),
`filterFacets` (the keys the "any of…" option offers) and `scope`.

`scope: "server"` marks a signal that needs social data a single-user device
does not have — messages, reactions, stories. Those rows exist in the catalog
everywhere, but only resolve in hosted mode; a standalone device offers the
`"both"` rows and nothing breaks.

### Captured systems, and the one sanctioned mark

Some systems have no interaction to observe. You cannot infer that somebody went
to their Tuesday class or used the piano in the corner; there is no click to
count. Those systems are fed by the capture table (`activity_counter`), and
`CAPTURED_SYSTEMS` lists them: `rhythm`, `commitment`, `amenity`, `media`.

`MARKABLE_SYSTEMS` is a STRICT SUBSET of that list — `commitment` and `amenity`
only — and the distinction is load-bearing. `rhythm` and `media` are captured
automatically as a repository side-effect when the person marks a rhythm done or
watches an episode, so giving them a second, hand-driven write door through
`POST /tracker/mark` would double-count every one. The mark request is
add-only for the same reason: it records a doing, the counter never decrements,
and the delta defaults to +1.

## The daily goal

`Tracker.target` is an optional daily goal. It draws the heatmap's colour
ceiling and feeds the "you haven't hit this in N days" nudge — and once the
tracker is bound to a comparison it also resolves that member's completion
criterion, which is where the interesting rules come from.

### Absent, zero and negative are three different statements

- **Absent is "no goal of my own".** No heatmap ceiling, and inside a comparison
  the group's shared target becomes this member's criterion wherever the units
  allow it. An absent goal is therefore how somebody TAKES the group's number,
  not how they opt out of having one.
- **`0` is a goal OF zero** — an abstinence goal, "none today", a real thing to
  have set. It is stored, it travels, and it stops the shared default dead,
  because a member's own target is consulted alone. What it can never be is a
  DENOMINATOR: zero resolves to no goal for the criterion and draws no ceiling,
  so nothing is measured as a fraction of it.
- **A negative is neither.** Clamping one with `Math.max(0, …)` invents an
  abstinence goal the person never typed and, with it, a refusal of the group's
  default nobody asked for. Reject the input, so somebody who meant `5` and
  typed `-5` is told rather than silently given a goal.

A form must not blur absent and `0`. They are the two answers to different
questions ("do you have a goal?" and "what is it?"), and the second is only
reachable by asking the first.

### The goal is not private once the tracker is bound

A bound tracker's `target` and `unit` resolve that member's completion criterion
and travel to the comparison's audience, so a row reads "8 of 12 cups" to
everybody who can see the chart. That means editing the number from the ORDINARY
tracker form — a surface with no comparison anywhere in it — changes what a group
sees. It is a real consequence of a quiet edit, and a form that says nothing
about it will surprise somebody.

The traffic is one-way. A comparison's shared target is a DEFAULT that applies
when a member has none; nothing in a comparison writes back to a tracker, and
nothing on a tracker edits a comparison. The resolution rules themselves live
with `memberCriterion` in `comparisons.ts`.

## Editing a tracker

`UpdateTrackerRequest` patches meta and/or the series. `data`, when present,
REPLACES the series wholesale (the deletion-safe path above); meta fields MERGE,
so **an absent key leaves the stored value alone.**

That merge is why three fields are NULLABLE rather than merely optional —
`target`, `unit` and `signal`, the three things the editor lets somebody EMPTY.
`.optional()` alone cannot tell "I didn't touch this" from "I took this off":
both travel as an absent key, and the stored value outlives the gesture that
removed it. **Absent leaves it; `null` REMOVES it; a value replaces it.**

- **`target`** — `0` is never the eraser; it is a goal of zero. And because a
  bound tracker's goal travels to a comparison's audience, a goal that could be
  set but never removed would leave somebody permanently measured against a
  number they had stopped choosing.
- **`unit`** — free text next to the numbers, and what a comparison matches a
  member against (`sameUnit`). A stale unit left standing beside numbers it no
  longer describes changes who is measured how.
- **`signal`** — the field somebody reaches for by changing their mind about the
  whole tracker: "stop deriving this, I'll log it myself." A `derived` tracker's
  days are computed from the spec on every read, so the spec IS the series; a
  replacement is whole-object rather than a merge, so re-pointing a tracker from
  a group to inline sources leaves no stale `groupId` behind. Clearing the spec
  does not touch `source`, and setting `source` does not clear the spec: a
  server inferring one from the other would destroy a spec the caller never
  mentioned.

  Which means a `derived` tracker whose spec is cleared and left derived is a
  legal, reachable state — it simply derives an empty series, the same nothing
  it shows when a spec resolves to no sources. **The wire must accept the two
  changes in either order, or separately, and must not reject
  `{ signal: null }` on a still-`derived` tracker.** The editor sends both
  together only because it is the one surface showing both controls, and the
  editor's own validation — never a server check — is what stops somebody
  parking in that state.

Nullability is layered onto the create side's OWN field schemas
(`CreateTrackerRequest.shape.target.nullable()`), so a limit — the non-negative
bound, the string length — can never drift between the two doors.

### Seeding the form (the one that bites)

**A form built on `UpdateTrackerRequest` must SEED every nullable field from the
tracker it is editing.** `sveltekit-superforms` infers `null` as the default for
a nullable field — `zod4(UpdateTrackerRequest).defaults` is
`{ target: null, unit: null, signal: null }` — so a form initialised from the
bare schema submits a CLEAR for a goal, a unit and an ambient signal nobody
touched.

```ts
defaults({ target: tracker.target ?? null }, zod4(UpdateTrackerRequest));
```

Correct in both directions: it restates an existing goal, and for a tracker that
has none, `null` clears nothing.

**The seed goes FIRST.** `defaults(data, adapter, options?)` is the real
signature, and it is what every existing seeded call in this repo passes
(`defaults(seed(), zod4(…))`). Reversed, the second argument is read as
`SuperSchemaOptions` (`{ id?, defaults? }`), the seed is discarded, and the form
starts on the schema's own `{ target: null }` — precisely the silent clear this
section exists to prevent. `tsc` does reject the reversed call, but as a wall of
overload mismatches whose nearest-looking "fix" is the broken one.

The same seeding rule holds for every `Update*Request` in the package;
`UpdateTodoRequest` in `todos.ts` states the family rule in full.

## What a tracker is not

Trackers count; they do not judge. There is no streak, no red day, no "you're
behind", and the goal is a ceiling for a colour ramp rather than a bar to fail
against — the evidence review's §8 principle 10 traces specific harms to red
over-budget numbers and green under-budget ones alike.

One consequence deserves its own line, from §4.1: **tracking is a ratchet.**
Removing a counter drops engagement BELOW the never-tracked baseline, so a
tracker is not a feature to ship speculatively and deprecate later. Every
tracker in the product is one the person chose to create, and deleting one is
theirs to do.
