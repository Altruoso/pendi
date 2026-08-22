# Track A — reasoning lifted out of `packages/ts/app-core`

Each block below was deleted from a source file because it is durable design
reasoning that belongs in a maintained doc rather than in prose beside the code.
The merge agent folds these into the named target.

## Target: DESIGN.md § a new "A worked example: the availability graph"

(source: `packages/ts/app-core/src/lib/components/circles/availability-gantt.svelte`
— the constants block)

The graph is a 15-minute grid: 96 rows of 8px per day, three days at a view. Two
layers are drawn and never merged — a TINT for computed day-plan gaps (ambient
information; nobody did anything to produce it) and a BAR with a face for time
somebody set aside on purpose. Folding the second into the first would gloss over
the only thing on the graph that took intent.

The measured geometry, which the source now states only as constraints:

- **Tint ramp `ALPHA_MIN` 9 → `ALPHA_MAX` 30.** A floor rather than zero, because
  in a circle of eight a pure proportion paints one free person at 4%, and a cell
  you cannot see is the same as a cell that isn't there. A foreground mix, never
  literal white, so every theme reads.
- **`BAR_X` 14, `LANE_X` = `BAR_X + 20`, `LANE_PX` 13, `MAX_LANES` 5.** A day
  column is a third of the viewport on a phone, and five lanes plus their "+N"
  chip already reach its right edge, so there is no third column to move anything
  into.
- **The per-window × shares the first other person's lane, deliberately.** Its hit
  box is 24px (a 20px button inside 2px of bleed) standing 20px right of the bar,
  so its left edge lands exactly where the bar's 16px hit strip ends: every window
  keeps its whole stem, 18 of its face's 20px and 20 of the grip's 24px at ANY
  height — including the 8px a 15-minute window draws, where a × on the bar's own
  column swallowed the bar, the face, and every way of picking the window up. It
  cannot be nudged clear vertically instead, because two windows may sit 15
  minutes (8px) apart. 24px is under the 36px tap-target floor and is the largest
  box this surface can hold: the whole vocabulary here is a 16px bar on an 8px
  grid, so a target big enough to satisfy that floor would cover the bars it
  belongs to. Growing it vertically only looks free — the reveal band has to grow
  with it, and a wider band hands rows to the window ABOVE, which shrinks what is
  hittable on the tightest days rather than growing it.
- **`RESIZE_MIN_PX` 48, `GRIP_PX` 22.** Two targets share one bar: the face at its
  end (22px, centred there, so 11px of it lies back over the bar) and whatever
  body is left above it to grab for a move. That body is `h − 11`, so it runs out
  on a short bar — 5px at half an hour, none at 15 minutes. 48px, an hour and a
  half, keeps 37px of it. Below that the face stops being a resize grip and
  becomes a second place to grab the MOVE, with Alt+arrows doing the shortening; a
  grip that swallowed a short bar would take the move away instead, which is the
  worse trade.

### One × at a time

(source: same file, the `revealed` derivation)

At most ONE window offers its × at any moment, and that is what makes the button
placeable at all. The reveal tests STRICT containment first and NEAR second. The
near band grows a bar by the ×'s half height at each end, because the × hangs past
a short bar in both directions, and a reveal that stopped at the window's own rows
would switch off under the pointer as it travelled to the button it had just
offered. But grown bands OVERLAP when two windows sit 15 minutes apart, and taking
the first of those would hand the later window its neighbour's ×, 16px above it.

## Target: docs/WELLBEING_EVIDENCE.md § 4.2 — cross-reference to confirm

(source: `packages/ts/app-core/src/lib/pages/today.svelte`, `upNextLabels`)

No new content: the source now cites §4.2 rather than restating it. Worth
confirming §4.2 still carries the Tonietto & Malkoc Study 4 finding that a start
time ALONE is sufficient to cost real enjoyment — the "Up next" card's
register-resolved copy (a `window` block wears no clock, and "in 40 min" is a
start time in relative clothing) is built entirely on it.
