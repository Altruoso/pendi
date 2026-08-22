# Pendi — Tracker Comparisons (shared metrics, the band, and the axis)

How Pendi lets two friends, or the members of a circle, watch one metric side by
side without turning it into a scoreboard. This is the design document behind
`packages/ts/types/src/comparisons.ts` (the entity, its members and its DTOs) and
`packages/ts/types/src/robust-stats.ts` (the median/MAD family the chart is drawn
from). The types state their contracts in a line or two and point here; the
arguments — why the band is per-viewer, why nothing is paid out at the goal line,
why a median rather than a mean, how the tie margins were calibrated — live in
this file.

## What a comparison is

A comparison is a **named metric** — "Water", "Gym visits" — that a group agrees
to watch together. Each **participant** binds ONE of their OWN trackers to it,
and that is what keeps a comparison from being a window into anybody's tracker
list: the only series that ever leaves a person's account is the single one they
picked, and it only reaches people whose invitation they already accepted.

Not everyone in one contributes. A member is either a **participant** or a
**watcher** (`ComparisonMemberKind`), so sharing does not have to be a trade: you
can let a friend see how your water is going and ask them to keep you honest,
without asking them to put a tracker in. One participant and several watchers is
a whole comparison, not a half-built one — nothing may treat a one-line chart as
an error, an empty state, or a comparison waiting to become real.

**A second feature inherits all of this.** "Watching together" — one TITLE two
people follow side by side — reuses this consent model exactly, importing
`ComparisonScope`, `ComparisonMemberStatus`, `ComparisonMemberKind`,
`ComparisonRole`, `InviteToComparisonRequest` and the two kind predicates rather
than declaring its own. [`WATCHING-TOGETHER.md`](WATCHING-TOGETHER.md) argues only
what differs there (the title identity, the position-not-pace shape, the
discovery consent); everything below is the shared half, so a change to it
changes both.

### Four decisions everything downstream inherits

1. **The audience is keyed by an enum, never a field per kind.** One `scope`
   discriminant plus ONE `audienceId` — not `friendUserId` AND `circleId` and a
   third one when the next audience arrives. Same shape as
   `AddAvailabilityGrantRequest`, which models this exact circle-or-person axis
   over one `targetId`; the field is named for the audience here because
   `target` on this entity is already the shared daily goal, and two fields a
   letter apart meaning "which circle" and "how many glasses" is a collision
   waiting for somebody who never read this. Adding an audience is a new enum
   value and a service branch; it is not a schema change here, in the row, in
   the index, or in the purge.
2. **Declining or leaving DELETES the member row**, exactly as `friendship`
   does. There is no `declined` status to keep, because a record of who said no
   is a thing the product has no use for and the person who said it never asked
   to leave behind.
3. **A friend-scope comparison is readable only while the friendship is live and
   accepted**, re-checked on EVERY read rather than trusted from the member row
   — the same consent model open-hours availability already uses. Two people who
   unfriend each other must stop seeing each other's daily logs at once, and an
   "accepted" membership row is not evidence that the relationship it was
   granted under still exists. Enforcement belongs to the API; this is the rule
   it enforces.
4. **Watching is opted into, exactly as contributing is.** A watcher binds
   nothing and appears in no series, but they got there by ACCEPTING an
   invitation, not by being handed a link — receiving somebody's daily numbers
   is a thing the receiver says yes to, and there is no other door in. The
   status machine is identical for both kinds; only the binding requirement
   differs.

### Participants and watchers

`ComparisonMemberKind` is keyed by an enum so a third arrangement is a VALUE
rather than a schema change, the same rule `ComparisonScope` follows.

- **participant** — binds one of their own trackers, appears in
  `ComparisonMemberSeries`, and their days are part of `ComparisonBand`. Every
  member that existed before watchers did is one of these, which is why an
  ABSENT kind reads as `participant` everywhere (`isComparisonParticipant`).
- **watcher** — binds nothing, appears in no series, and contributes nothing to
  the band or to any statistic drawn from it. They accepted an invitation to
  SEE, and that acceptance is the whole of their consent.

**The one direction that moves is watcher → participant**, by binding a tracker,
which is always the member's own act and needs no promotion step. The reverse is
deliberately not offered: everybody else agreed to a side-by-side arrangement
with a known set of people contributing, and quietly stopping while carrying on
reading changes that arrangement for all of them without anyone being asked. It
is also the exact shape this feature must never take — watching people who are
still logging for you. Someone who no longer wants to contribute leaves, which
costs nothing and is honest.

A participant whose tracker is DELETED has not downgraded: they stay a
participant with an empty series, the same as a participant who logged nothing.
Absence is absence, here as everywhere else in the feature. A watcher never
carries a bound tracker, and anything carrying one is a participant — every
write path that binds sets the kind in the same statement, so the two cannot
drift apart.

**Kind is not the same axis as role.** `role` is who may rename, retarget,
invite and delete; `kind` is who is in the numbers. They are independent by
construction, and neither implies the other.

## Who may act: stewardship, not authorship

`ComparisonRole` answers whether the VIEWER may act on the comparison — rename
it, move or clear its goal line, invite, delete. Acting on your OWN row (bind,
rebind, leave) needs no role at all and nobody's approval, and no one else's
binding is ever yours to change. That is not the same as unconditional, and both
conditions sit on a different axis from `role`:

- **Binding needs an ACCEPTED row.** An unanswered invitation is refused, because
  binding writes `kind: participant` in the same statement as the tracker, and a
  PENDING row is still recording what was OFFERED — overwriting it would take the
  watcher door away from somebody who was invited to watch, making a member whose
  days are on show out of a person who never agreed to be seen. Refusing costs
  them nothing: binding never touches `status`, so a pending bind would have left
  them exactly as pending, out of every series. The one act that settles the
  arrangement is accepting, and `AcceptComparisonRequest` carries a `trackerId` of
  its own — so the door to offer somebody still holding an invitation is accept,
  which joins and binds together, never bind first.
- **Leaving is refused to whoever CREATED it.** They delete instead, mirroring
  circles. This is the one affordance gated on `TrackerComparison.owner` and NOT
  on `role`, and the difference is visible: `role` reads `owner` for whichever
  member is currently STEWARD, so a Leave button hidden on `role === 'owner'`
  vanishes for an heir — exactly the person the server does let leave. Gating on
  the creator is the point. An heir never asked to look after this, and cornering
  them into "delete it or stay forever" would be a worse trap than the one
  stewardship exists to undo; when they go, stewardship simply moves on.

So the rule in the rest of this section — decide from `role`, never from `owner`
— is about acting on the COMPARISON. Leaving is the exception, in both
directions, and it is the only one.

**`owner` on the role enum is STEWARDSHIP, and the steward is not the author
forever.** Who STARTED the comparison is `TrackerComparison.owner`, which is
historical and never reassigned. Stewardship is DERIVED on every read: normally
the creator, but once they stop being a live member (they left the circle, or
the friendship lapsed) it falls to the earliest-joined live accepted member,
ties broken by user id. Deriving rather than persisting keeps it reversible — a
creator who rejoins is steward again — and stops a comparison outliving its
creator as a fixture nobody can rename or delete.

So a client decides whether to offer the edit form from its OWN member row's
`role`, never from `TrackerComparison.owner`. Gating on the creator field is
wrong in both directions: a creator who left the circle cannot edit, and an heir
who never created it can. Nor is `owner` ATTRIBUTION — "started by" or "invited
you" off that field can credit somebody who left long ago. Name people from the
member rows.

**The server projects `owner` ONLY onto the requesting user's own member row**,
and only when that user is the current steward; every other row says `member`.
So searching the member list for "the one whose role is owner" finds either you
or nobody, and "may I act **on the comparison**?" is exactly: does MY OWN row say
`owner`. Not "may I leave?" — that one reads `owner` on the comparison, per the
exception above, and an action menu that gates every item on `role` hides Leave
from the heir it is meant for.

That confinement is a privacy decision. If the flag rode on whichever member is
steward, a viewer who is accepted and live and can see no steward anywhere would
learn one exists and is hidden from them — and only a block hides a live
accepted member. Confined to the viewer's own row, its absence says the same
thing to everybody: you are not the steward. The cost is that no surface can
render "Sam looks after this", which a product that refuses to rank its members
can afford.

## Everything here is per-viewer

`ComparisonMember` is a per-viewer projection, not the stored row. The server
fills it in differently depending on who is asking, and TWO fields differ:

- **`trackerId`** — populated only on the viewer's own row. Another member's
  tracker id is not the viewer's business: it addresses a record in that
  person's private tracker list, and handing it out would turn a shared metric
  into a handle on the account behind it. The viewer needs their own id to
  render "you are comparing your Water tracker" and to pre-select the rebind
  picker; nobody needs anyone else's.
- **`role`** — see above.

**`kind` is expressly NOT one of them, and must not become one.** Anyone whose
days are in this chart is owed the knowledge of who receives them; a watcher the
participants cannot see is precisely the shape this feature exists to avoid. So
every member the viewer may see at all carries their real kind.

`hasBound` is the other thing other members legitimately need: it is the
difference between "Sam logs nothing" and "Sam hasn't picked a tracker yet", and
a chart that cannot tell those apart quietly accuses somebody. Read `kind`
first, though — for a WATCHER it is always false and carries no such meaning,
and rendering "hasn't picked a tracker yet" at them invents a wait nobody is in.

**WHICH ROWS are present is per-viewer too.** A member the viewer may not see —
because a block stands between them, or because that member's own consent has
lapsed — is absent entirely, and nobody is told which of the two it was.

### The band is per-viewer, so a cache key that omits the viewer is a leak

`ComparisonBand` is computed over exactly the series the viewer receives.
Participants hidden from the requesting viewer contribute nothing to it — a
block has to stop the numbers, and letting a blocked person's days scale the
axis would leak them through the axis. Two people can therefore see different
centres, different band edges and a different `axisMax` for the same comparison
and window, and both are correct. **Nothing may cache a band per (comparison,
window) as though it were canonical, or hand one viewer's band to another.**

Watchers contribute nothing either, because they have no days. Adding a watcher
to a comparison cannot move the centre, the band edges or `axisMax`: the chart's
shape is a function of who LOGS, never of who is looking at it.

## Units and goals: the completion criterion

The comparison's own `unit` and `target` describe the SHARED metric — the name
everyone sees, and an optional shared daily goal. Participants may each have
named their own tracker something different, and may each have set a target of
their own.

**Unit and goal travel together, always, and that pairing is the whole shape of
the thing.** A number is only meaningful in the unit it was stated in: 12 is not
a goal, 12 cups is. `memberCriterion` returns the two as one value, which is
what makes it unrepresentable to pair one person's litres with another person's
twelve. Its four rules, in order:

1. **The unit is the member's own, falling back to the shared one.** Absent when
   neither names one. A blank label counts as absent exactly as it does in
   `sameUnit` — otherwise a tracker with an empty unit would take the shared
   target while displaying no unit at all.
2. **A member who set a target on their own tracker is measured against it**,
   and the shared default is not consulted at all. A target of ZERO resolves to
   NO goal: an abstinence or reduction goal is a real thing to have set and
   cannot be a denominator. (`todayReference` in app-core already takes that
   stance on the shared one.)
3. **Otherwise the shared default applies, IF the units are compatible.** A
   tracker that explicitly names a different unit gets no fallback, because "3
   of 12 litres" built from a 12 that meant cups is a lie told in the product's
   own voice.
4. **A DELETED tracker is a member with nothing of their own**, and falls
   through rules 1–3 with vacuous compatibility: they get the shared default,
   which is exactly what every member got before criteria were resolved per
   person.

It is pure, total, and never throws: every branch has a defined answer, and an
absent goal is a first-class one rather than a failure. A member with no goal is
not left out of the drawing for it — the whole chart drops back to value mode
instead.

`sameUnit` decides compatibility, and only ever to answer whether one side's
NUMBER may be used as the other side's denominator. It is case-insensitive and
trimmed, because "Cups", "cups" and " cups " are one unit typed three ways and
stranding somebody over a capital letter would be a refusal with nothing behind
it. Only exact-after-normalisation counts as the same: nothing here knows that
"l" is "litres" or that a cup is 240ml, and guessing at either would be worse
than admitting it does not know. **ABSENT on either side is COMPATIBLE, and a
blank label is absent** — somebody who never named a unit has not contradicted
the group's, they have simply not said. The refusal it exists for is much
narrower than "not identical": it is a tracker that explicitly names a DIFFERENT
unit from the comparison's.

The separation runs BOTH ways, and neither direction writes anything. The shared
target never overwrites the private goal anybody set for themselves — it is the
number the group agreed to look at, not an edit to anyone's tracker — and a
member's private goal never becomes anybody else's either.

### Clearing the shared target removes the DEFAULT, and a form must not promise more

`UpdateComparisonRequest` is a merge: an omitted key keeps what is stored, and
`null` clears. `target` matters most. A group that decides to stop measuring
itself against a number is making the healthiest move available to it, and a
shared goal that can be set but never removed turns a thing they chose into a
thing they are stuck with. `target: null` clears it; `target: 0` is a goal of
zero, which is a different statement and not the eraser.

But since a member's own tracker target wins for that member, clearing the
shared one only affects people who had none of their own: they lose their
criterion and their row goes back to a bare number. Everybody with a personal
target keeps their "8 of 12", and in a group where every contributor has one,
clearing this changes nothing anybody can see — the chart stays in fraction mode
and the 1.0 line does not move. "Stop measuring ourselves against a number" is
no longer in the steward's power to do on anybody's behalf, which is the right
way round: a goal somebody set for themselves is not a thing another member gets
to delete.

### Binding a tracker shares its unit and its target, not only its numbers

Binding once sent only the tracker's daily numbers. It now also sends its UNIT
and its TARGET, resolved into that member's completion criterion and delivered
to everybody in the comparison as `ComparisonMemberSeries.unit` and `.goal` — so
the audience reads "8 of 12 cups", not a bare 8.

That widening is deliberate: a number ALREADY being shared is worse without its
unit than with it. An audience receiving "3" every day and unable to be told it
is litres has been handed something worse than the unit, not something smaller.
What still never leaves its owner's account is the tracker's NAME and its id —
what crosses is what the numbers MEAN, never which private record produced them.

It is still a widening, and a person choosing a tracker should be able to see it
in the form rather than discover it in the chart. Every door into contributing
is the same door: `CreateComparisonRequest.trackerId`, `AcceptComparisonRequest`
and `BindComparisonTrackerRequest` all share the same thing, and all three
should say so. **And it does not stop at those forms** — the bound tracker's
`unit` and `target` are editable from the ordinary tracker form, which has no
comparison context in it at all, so changing a goal there changes what a group
sees.

## Two axes, and a percentage is never printed

`ComparisonAxis` is the one axis question, keyed by an enum so a third reading
is a value rather than a second flag.

- **value** — the raw metric, everybody on one axis. Honest only when everybody
  is counting the same thing, which is the case the comparison's own `unit` and
  `target` were written for.
- **fraction** — each contributor's days divided by their OWN daily goal, so 1.0
  is a finished day whatever it is measured in, and eight of twelve cups sits at
  exactly the height three of eight litres does.

**Fraction mode is all-or-nothing, and value mode is the fallback.** It applies
only when the drawn set is non-empty AND every drawable member has a resolved
goal. Somebody who has set none is not dropped from the picture so that the
others can have a tidier axis — the whole chart falls back to values instead,
and nobody is exiled for not having a goal.

**Whichever is in force, a PERCENTAGE IS NEVER PRINTED — not in a row, a
tooltip, an axis rail, a band label, a marker or a text alternative.** The
fraction is geometry and only geometry: how tall a bar is, where a line sits.
Every number a person reads stays raw and in its owner's own unit. This is the
load-bearing refusal of the whole shape — mixed units are exactly what makes
ranking impossible, and a printed "120%" is precisely what would put "Sam's at
120%, you're at 40%" back on the screen. Pendi shows progress with warmth rather
than scorekeeping; a percentage is the scoreboard sneaking in through the axis.

### Nothing is paid out for reaching the goal line

Crossing 1.0 changes no colour, adds no marker, sets no completed state, and
unlocks no check, tick or flourish. A reached goal is drawn exactly as an
approached one, and the line is a reference the eye uses, never a threshold the
interface rewards.

This is what makes a shared axis of goal-fractions safe at all, and the argument
is worth having in front of you before somebody adds the tick. Fractions
equalise people whose goals are wildly different sizes: somebody whose goal is
two glasses draws a bar as tall for two glasses as somebody whose eight-glass
day draws for eight. (As tall, never FULL — at their goal a bar reaches the 1.0
line, which is 80% of the axis or lower, and the headroom above it is the whole
of `GOAL_HEADROOM_SCALE`.) That is only harmless because the height buys nothing
and every printed number stays raw and in its owner's own unit — "2 cups" next
to "8 cups" is legible, and a reader can see for themselves what each person's
day was. Pay something out at the line and the small goal becomes the winning
move: the group is now ranked by who set the most reachable target, which is
both a leaderboard and an incentive to aim lower.

A finished/unfinished visual state is the same thing wearing a friendlier face.
It is a per-person verdict rendered to everybody else in the comparison, and it
is precisely what `aboveAxis` refuses to be. DESIGN.md sanctions "a gentle check
on completion" elsewhere in the product, and that is right where a person is
looking at their OWN day alone — it does not carry into a surface where other
people are reading it.

### The band is computed in fraction mode, and deliberately not drawn

In raw space the shaded band says "what most people log" — an amount, with no
virtue attached to being inside it. Normalised, the same shading says "how far
through their own day most people get", which is a follow-through distribution,
and "my days land below the band" is exactly the characterisation the
no-low-side-flag rule exists to prevent. The 1.0 goal line does the band's
reference job there. The band is still COMPUTED, because the trimming is what
stops one wild day setting `axisMax` — computed, and not rendered.

## The statistics: why median and MAD

`robust-stats.ts` is the median/MAD family, pure and dependency-free, exported
through `@pendi/types` so the API (which computes a comparison series) and the
chart (which draws it) can never answer "what is typical here" two different
ways.

**Why not a mean and a standard deviation.** Both are dragged by the very values
a comparison is most likely to contain. Four friends log twelve glasses of water
and one logs twenty: the mean moves to 13.6 and the standard deviation inflates,
so the twenty looks ordinary, the axis stretches to fit it, and everybody's
twelve is drawn as the floor of the chart. The median does not move at all, and
the MAD only notices the twenty as the distance it actually is. That is the
whole reason the module exists — the shared picture has to stay legible for the
people who are NOT the extreme.

### The decision rule has two branches, and the second is the common case

`outlierFlags` is the only function that decides anything.

- **Real spread (MAD > 0)** — Iglewicz & Hoaglin's modified z-score, cut off at
  3.5. Source: NIST/SEMATECH e-Handbook of Statistical Methods §1.3.5.17,
  "Detection of Outliers". `[12, 11, 13, 200]` goes down this branch.
- **A tie majority (MAD = 0)** — equivalently, and exactly rather than
  approximately, a strict majority of the sample sit on the median. That is not
  a rare degeneracy here, it is the normal shape of a small comparison, and the
  published mean-deviation fallback cannot serve it: that score works out to
  `1 / (1.253314·p)`, where `p` is the fraction of the sample that deviates, so
  it is blind to HOW FAR the deviation goes. Twelve, twelve, two hundred scores
  the same 2.39 as twelve, twelve, thirteen, and no amount of extra data moves
  it — three members logging 12 a day and one logging 200 a day for a month
  still scores 3.19 and flags nobody, leaving an axis of 220 and everybody's
  twelve drawn at 5% of the chart. So this branch measures the distance
  directly: a value more than `TIE_RELATIVE_MARGIN` away from the shared value,
  with a small absolute floor so one glass versus two is never a finding.
  `[12, 12, 12, 12, 20]` and `[12, 12, 200]` both flag their odd value;
  `[12, 12, 13]` flags nothing.

`modifiedZScores` still implements the textbook rule including its fallback,
because it is a named, citable statistic — but nothing should DECIDE anything
from its MAD = 0 branch, for the reason just given: nobody who makes up more
than about 22.8% of the sample can ever clear 3.5 however extreme they are.

**The seam between those two branches is real, and a verdict near it is worth
less than one far from it.** `[8, 8, 8, 8, 13]` flags the 13: the majority tie
exactly, so the tie branch runs and 13 is more than half again past 8.
`[8, 7, 9, 8, 13]` does not flag it: one glass of jitter in the majority puts
the MAD at 1, which sends the same sample down the z branch, where 13 scores
3.37 against a 3.5 cut-off. Same story, opposite answers, and the tie branch is
the more eager of the two.

That discontinuity is inherent to Iglewicz–Hoaglin — a rule that switches
estimator when the MAD hits zero has a seam wherever the MAD hits zero, and this
module inherited it rather than introducing it. It is written down because a
reader deciding how much to trust a marginal flag needs to know that a sample
sitting on the seam could have gone either way, and that the confident cases (a
200 among 12s; a quiet week) are nowhere near it.

The flags are symmetric on purpose: an unusually LOW value is flagged too. That
is the correct maths, and the place to decide what a person may be TOLD about
themselves is the wire shape, not the statistics.

### Absence is not zero

**Only positive values reach these functions, and nothing in the module can tell
absence from zero.** An un-logged day is absence, not a measured zero: a 0 left
in the sample is treated as a value, and among a group logging twelve it is far
enough from the median to be flagged — branding somebody who simply has not
logged yet as the odd one out. Callers filter to `> 0` FIRST. There is
precedent: the tracker heatmap's `stats()`
(`packages/ts/widgets/src/lib/impl/heatmap/cells.ts`) has always computed over
the positive days for exactly this reason.

The same rule runs all the way up the wire. `ComparisonMemberSeries.counts` maps
a local day to that day's value, and an ABSENT day is an UN-LOGGED day. Nothing
may back-fill the gaps with zeros: that turns "I did not record this" into "I
did none of this", which is both false and unkind, and it drags every centre
toward the floor.

### Which sample the feature feeds in

Stated because two readings draw materially different charts:

- `robustBand` takes the per-(participant, day) CLOUD of positive values across
  every accepted PARTICIPANT and the whole window. `ComparisonBand` and
  `ComparisonOutlierPoint` both come from that one call. Banding the
  participants' _typicals_ instead would draw a different chart, and three
  surfaces guessing separately would draw three of them.
- A participant's own summary is compared against the resulting band
  (`typical > axisMax`), not scored against the other participants. There is no
  second outlier verdict over their typicals: a per-person label is the one
  thing this module must not hand a social feature, so the wire carries only the
  drawing fact, `ComparisonMemberSeries.aboveAxis`.

- The **Today rows** feed a third sample, and it is deliberately neither of the
  above. A row is drawn against its own member's resolved goal
  (`memberCriterion`); where that member has none, the reference is the MEDIAN of
  the `typical` values of the members whose unit is compatible with theirs
  (`sameUnit`), themselves included, **one vote per person**. `band.center`
  arrives in the same response and is not a shortcut to it: the band medians the
  per-(participant, day) cloud, which weights a person by how often they log, so
  somebody logging twenty every day among people logging six sporadically pulls
  the centre toward twenty and leaves this reference at six. One vote per person
  is the right sample for a surface that draws one ROW per person — otherwise the
  most prolific logger quietly sets the scale everybody else's morning is read
  against, which is the ranking the surface exists to avoid.

That electorate is per-unit because the units genuinely differ: an all-members
median over a comparison where three people count cups and one counts litres is
a number in no unit at all. **Compatibility is not transitivity**, and that is
deliberate — a member who names no unit is compatible with everybody, so the cups
row and the litres row can each count them and neither counts the other. Each row
asks its own question and gets its own honest answer; there is no partition to be
consistent with, and inventing one would mean deciding on somebody's behalf which
camp their blank label joined. A member who is the only speaker of their unit
gets their own typical, which falls out of the electorate rather than being a
special case. A `typical` of 0 is absence and is filtered out of every electorate
including its owner's, so a row with no reference is one that already reads
"Nothing yet".

`MIN_OUTLIER_SAMPLE` is 3 because with two numbers each sits exactly as far from
their shared median as the other does, so ANY flag is arbitrary — one of two
friends would be declared unusual purely by being the larger. It bounds the
SAMPLE, not the comparison: a two-person comparison feeds a month of both
people's days into one cloud, sixty-odd values rather than two, so a friend's
enormous Saturday is clamped and marked there exactly as it would be in a
circle.

### One constant does not survive the crossing between the axes

The statistics are identical in value and fraction mode; what changes is what a
DISTANCE means. `TIE_ABSOLUTE_FLOOR` is two RAW UNITS — a dimension, not a pure
number — and in fraction space that reads as twice anybody's entire day, a floor
nothing clears, which silently un-flags the very sample it was calibrated for.

The developer's own twenty-among-twelves normalises to `[1, 1, 1.67]`: a
distance of 0.67 against a floor of 2, so nothing is flagged, the axis stretches
to 1.837 to cover the 1.67, and everybody who simply finished their day is drawn
at 54% of a chart whose goal line was meant to sit at 80%. That is precisely the
failure the module exists to prevent, reintroduced by carrying a units-bearing
constant across a change of units.

So the floor is a parameter (`RobustBandOptions.tieAbsoluteFloor`) and fraction
mode passes `TIE_ABSOLUTE_FLOOR_FRACTION`. It is not a preference knob;
`fractionBand` is its only intended caller, and a caller that passes neither
knob gets exactly the behaviour it always had. `TIE_RELATIVE_MARGIN` is
dimensionless and carries over untouched.

### How the tie margins were calibrated

**`TIE_RELATIVE_MARGIN = 0.5`** — half again past the shared value. The number is
calibrated to a specified case, not derived from legibility. The requirement of
record is "if someone logs 20 glasses of water, and others all have 12, the
outlier should display separately" — so 20-versus-12 is the boundary that must
separate, and 20/12 is 1.67×. Any margin at or above 0.667 stops flagging it. A
larger cut-off was considered and rejected for exactly that reason: 2.5× would
read better as "obviously extreme", and it would fail the case the feature was
asked for.

Be clear about what this cut-off is NOT doing, because the why-not-a-mean
argument does not reach it. Legibility is why the mechanism exists — it is what
stops a 200 among 12s flattening everybody — but at 1.67× nothing is flattened:
twelve against an axis that stretched to hold the twenty is 60% of the height,
55% once headroom is added, which is a perfectly readable chart. At this margin
the flag is not rescuing anyone's bar; it is a statement that one person's day
is a different kind of day. That is a product judgement, and the product owner
made it.

It is relative rather than absolute because the branch has no spread to scale by
— the whole majority sits on one number — and a fixed distance would mean wildly
different things for glasses of water and minutes of practice.

**`TIE_ABSOLUTE_FLOOR = 2`** — the smallest absolute distance that branch will
ever act on, whatever the relative margin works out to. Where the shared value
is one or two, half again is a difference of a single unit, and one glass versus
two is noise, not a finding about a person.

**`TIE_ABSOLUTE_FLOOR_FRACTION = 0.25`** — the same floor for a sample already
divided by each contributor's own goal, where 1.0 is a finished day: a quarter
of one's own day apart is noise, more than that is a finding. A quarter rather
than a re-derivation of the raw floor, because there is nothing to re-derive —
two glasses, two minutes and two visits have no fixed size in goal-fractions.
What survives the change of units is what the floor is FOR: stopping the
relative margin from acting where the shared value is so small that half again
of it is nothing. In fraction space that is a group whose ordinary day lands far
below their goals — everybody around 0.3, where the relative margin alone would
make 0.5 the odd one out for having a slightly better week. Above a shared value
of 0.5 the relative margin is the larger of the two and this constant never
binds at all, which covers every group roughly finishing its days — including
the `[1, 1, 1.67]` above, where the margin is 0.5 and the 1.67 is flagged on
distance exactly as its raw form is.

### `GOAL_HEADROOM_SCALE`: a floor, not a clamp

`GOAL_HEADROOM_SCALE = 1.25` is the FLOOR on a fraction-mode axis top, and so
the LOWEST the goal line can sit: at 1.0 of 1.25 it is 80% of the height,
leaving a fifth of the chart for the ordinary overshoot above it.

**A floor, not a clamp, and the difference is the whole argument.** Nothing at or
below 1.25× a person's own goal is ever drawn off-scale, so somebody who
reliably lands at 105–115% keeps their entire line; past that the axis still
grows to cover whatever the band judges ORDINARY, by the same headroom rule
value mode uses, and only the extraordinary is clamped with a marker. Clamping
at exactly 1.0 was the alternative and it costs that person their line and hands
them a badge most days — scorekeeping about one member dressed up as chart
furniture, which is the reading `ComparisonOutlierPoint` already refuses.

**So "the goal line sits at 80%" is the FLOOR CASE, not the rule, and three
surfaces are going to read that figure.** The axis is
`max(1.1 · h, GOAL_HEADROOM_SCALE)` for `h` the largest ORDINARY value, so the
line sits at `1 / max(1.1·h, 1.25)` of the height and DESCENDS as a group
routinely overshoots:

| ordinary day         | goal line at |
| -------------------- | ------------ |
| at or under the goal | 80%          |
| 2× the goal          | 45%          |
| 3× the goal          | 30%          |
| 10× the goal         | 9%           |

Read `1 / axisMax`; never assume 80%. That descent is intended, and pinning the
line at 80% regardless would be worse in exactly the way the floor-not-clamp
decision rejected: it would mean the axis stops at 1.25 whatever people log, so
a group whose ordinary day is twice their goals has every one of its members
clamped and marked, every day. Better a low line and everybody's real shape than
a tidy line and a chart of badges. It also mirrors value mode, where `axisMax`
has always grown to fit the ordinary values and let `target` fall where it falls
— one rule, two units.

**ONE constant, shared rather than restated.** The Today rows' bar headroom IS
this export — `todayBar` in app-core's `comparison-view.ts` imports it — so a
meter row and a chart line cannot drift apart about where "my whole day" sits.
That is why it is exported at all: two literals typed to agree on the day they
are written are still two things somebody can move one of, and a row and a line
giving different answers to one question on the same screen is the failure this
prevents by construction rather than by vigilance.

**One shared NUMBER, deliberately not one shared geometry**, and the two surfaces
read it differently on purpose. A row's track is its own reference times this
scale, so its tick is pinned at `v / (v · 1.25)` — 80% of every row, whatever
that row's denominator is, which is what lets a column of PERSONAL denominators
still line up. The chart's axis is a FLOOR of this scale that grows past it to
cover whatever the band judges ordinary, so its goal line STARTS at that same
80% and descends by the table above. The two agree in the floor case and
separate when a group routinely overshoots — which is the axis doing its job,
not a misalignment to be repaired. Same headroom, one fixed and one a floor; do
not "fix" either into the other.

### What the band is, and what it is not

`robustBand`'s `axisMax` covers every ORDINARY value plus headroom, and
deliberately not the outliers — that is the entire point. `hasOutliers` asks
specifically whether anything sits ABOVE `axisMax`, which is not the same
question as "did anything get flagged": an unusually LOW value is inside the
axis already and needs no special drawing. `low`/`high` are the smallest and
largest ORDINARY values — real observations, never a MAD-derived interval, which
could otherwise paint a band across values nobody logged. `center` is the median
of the WHOLE sample, the same reference the flags were judged against;
recomputing it on the survivors would leave the chart centred on one number
while the outlier verdicts were decided by another.

`fractionBand` is the same band over a sample the CALLER has already normalised
(using `memberCriterion` to resolve each member's own goal) and filtered to
positive values. Its two knobs are recalibration rather than preference:
`minSpan` is `GOAL_HEADROOM_SCALE`, so the goal line is on the chart even when
nobody has come near it — an axis fitted to a group who all logged a third of
their day would otherwise put 1.0 off the top — and `tieAbsoluteFloor` is
`TIE_ABSOLUTE_FLOOR_FRACTION`. There is deliberately no `target`: in fraction
space the goal IS 1.0 for everyone, and `minSpan` already puts the axis above
it. Passing the comparison's shared target through would be a raw number on a
normalised axis, which is the exact confusion the `axis` stamp exists to
prevent.

**`aboveAxis` needs no second statistic.** The median is scale-equivariant, so
`median(raw)/g` and `median(raw/g)` agree **up to floating-point rounding** for
one member's own goal `g`: their `typical` divided by their own goal IS their
typical in fraction space, and comparing that against `axisMax` asks exactly the
question value mode asks.

Not an exact identity, and stated that way on purpose — division does not
distribute over the midpoint average an EVEN-length sample takes, so the two can
land one ULP apart (`[25, 7]` at `g = 0.3` gives 53.333333333333336 one way and
53.33333333333334 the other). Immaterial at the scale of a chart, and it costs
nothing to be exact about which computation is authoritative: it is
`median(raw)/g` — the member's own `typical`, already on the wire, divided by
their own `goal`. Anything recomputing the median over normalised values is
answering the same question a second way and may disagree in the last bit, so a
verdict that lands within an ULP of `axisMax` could flip. **Divide the
`typical`; do not re-median.**

## Drawing rules the wire shape cannot enforce

Four things a renderer has to get right and the types cannot make it.

**Join `comparison.members` to `series` on `userId`, never by index.** The first
is everybody in the comparison, watchers included; the second is the
participants alone. Expect members with no series at all. Equal length proves
nothing, and that is the trap worth spelling out: the two arrays are sorted by
`joinedAt` with DIFFERENT tiebreakers — members by display NAME, series by USER
ID — and the series is additionally capped at fifty while the member list is
not. So two people who joined in the same instant can sit in opposite orders in
arrays of identical length, and an index zip then prints one person's name over
another person's numbers. It long predates watchers: it is reachable in any
comparison at all. (The two do come out exactly as long whenever every member
the viewer can see is an accepted, BOUND participant and there are no more than
fifty of them — the settled state of an established comparison, and still not
permission to zip. A pending invitee, an accepted participant who has not picked
a tracker yet, and the fifty-first participant each break it with no watcher
anywhere in sight; a comparison is BORN in two of those states.)

**Group `outlierPoints` BY MEMBER before drawing, never iterate them flat.**
Where a member's `aboveAxis` is true, their points are not a scatter of separate
exceptions — they are THAT MEMBER'S OFF-SCALE SERIES, and must be drawn once, as
one series, labelled with their real number. Draw them individually and the
person the feature was built to show separately gets about thirty "beyond the
chart" badges a month, which is scorekeeping about one member dressed up as
chart furniture. Someone who logs twenty glasses a day among people logging
twelve is not having thirty exceptional days; they are having their ordinary
days, higher up. Points belonging to a member whose `aboveAxis` is FALSE are the
other case, and there the per-day marker is right: a genuinely unusual day for
someone whose typical day fits on the axis.

**`aboveAxis` is a drawing instruction, not a verdict about a person.** The
statistics are symmetric and correctly so, but the low tail is NOT surfaced on
the wire: there is nothing to clamp at the bottom of a chart, so the only thing
a renderer could do with a low flag is characterise somebody, and the only
characterisation that fits is "behind". A member logging less than everyone else
gets a shorter bar, which is the whole of what the data says, and no badge. It
is FALSE by construction for a member who logged nothing — `typical` is 0 and 0
is never above the axis.

**A member with no logged days still appears**, with empty `counts`, `typical: 0`
and `total: 0`. They are part of the comparison, and leaving them out would read
as having left it. What they are never part of is a verdict.

## Where the code lives

| Symbol                                                                                                                                          | File                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `TrackerComparison`, `ComparisonMember`, `ComparisonScope`, `ComparisonRole`, `ComparisonMemberKind`, `ComparisonMemberStatus`                  | `packages/ts/types/src/comparisons.ts`  |
| `CreateComparisonRequest`, `UpdateComparisonRequest`, `BindComparisonTrackerRequest`, `AcceptComparisonRequest`, `InviteToComparisonRequest`    | same                                    |
| `ComparisonMemberSeries`, `ComparisonBand`, `ComparisonAxis`, `ComparisonOutlierPoint`, `ComparisonSeriesResponse`                              | same                                    |
| `sameUnit`, `memberCriterion`, `isComparisonParticipant`, `isComparisonWatcher`                                                                 | same                                    |
| `median`, `medianAbsoluteDeviation`, `meanAbsoluteDeviation`, `modifiedZScores`, `outlierFlags`                                                 | `packages/ts/types/src/robust-stats.ts` |
| `robustBand`, `fractionBand`, `RobustBandOptions`                                                                                               | same                                    |
| `MODIFIED_Z_THRESHOLD`, `MIN_OUTLIER_SAMPLE`, `GOAL_HEADROOM_SCALE`, `TIE_RELATIVE_MARGIN`, `TIE_ABSOLUTE_FLOOR`, `TIE_ABSOLUTE_FLOOR_FRACTION` | same                                    |
