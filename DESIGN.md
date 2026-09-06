# Design

Visual system for the Pendi clients (web + native). Built faithfully on the
shadcn-svelte token architecture (slate primitives, OKLCH), then warmed: Pendi
should feel like a sunlit table and a good notebook — **welcoming, warm, and comfy**,
while staying **calm and professional**. The day, not the chrome, carries the warmth.

Read alongside [`PRODUCT.md`](PRODUCT.md). Components are shadcn-svelte wherever one
fits; we don't hand-roll what shadcn already does well.

## The feeling

A companion that helps someone live a healthy, holistic, productive day. The surface
should lower the shoulders: soft warm light, generous space, rounded edges, gentle
motion. Encouraging, never pressuring (no streak-casino reds, no guilt). Professional
enough to trust with your real life — warm enough to want to open in the morning.

## Show, don't tell (copy)

The interface demonstrates; it never narrates its own mechanics. Do not explain to
the user what the app will do with an answer ("so Pendi talks to you like a person",
"so Pendi reads the weather into your day") — a person filling in a form is not
studying the product architecture, and copy like that reads as the backend leaking
into the UI. Let the result appear where it matters instead: the derived age shows
up beside the birth date, the sample day shows the weather, the chosen clock format
shows in every time on screen. A line of copy earns its place only when it helps the
user ACT — an instruction ("Drag the handles"), an expectation ("All optional. Skip
ahead any time."), a reassurance — one short line, never a lecture. If a sentence's
job is to justify the question, cut the sentence; if the question needs justifying,
question the question's placement instead.

## Theme

Default new-user theme is **Dawn** — warm linen/cream, the light of a good morning.
First visit honors the OS color-scheme: **light OS → Dawn**, **dark OS → Dusk** (a
warm, low-glare evening, not a cold black). After first visit the saved preference
always wins. Themes are a client-side choice; no account required.

### Token architecture (three independent axes)

shadcn tokens drive everything (`--background --foreground --card --popover --muted
--secondary --accent --border --input --ring --primary --destructive` …). Three
orthogonal axes on `<html>` so users mix freely:

1. **Theme preset** → neutral/surface tokens.
   `data-theme="dawn|dusk|light|dark|contrast|sand|umber"`. Dark-family themes
   (dusk, dark, umber) also carry the `dark` class so Tailwind `dark:` variants work.
2. **Accent preset** → `--primary`, `--primary-foreground`, `--ring`, plus the derived
   `--primary-mark`. `data-accent="clementine|sage|terracotta|sky|lavender|honey|slate"`.
   Every accent composes with every theme, but **do NOT assume a pairing is AA just
   because these tokens exist.** What holds is narrower and worth stating exactly:
   `--primary` under `--primary-foreground` is AA on all 14 accent × family pairings,
   and `--primary-mark` clears 3:1 on all 49 theme × accent pairings. What does NOT
   hold: **raw `--primary` drawn as a mark is still 2.72:1 on the default pairing**, so
   it is only legible where a surface has been moved onto `--primary-mark`; `--ring` is
   **unmeasured** and is 1.73:1 on Dawn × Clementine; and small accent TEXT owes 4.5:1,
   which no member of the family provides. Draw a mark with `--primary-mark` and a fill
   with `--primary`; see "Accent presets" below for where each is wired.
3. **Style preset** → how surfaces are DRAWN: edges and elevation, never color.
   `data-style="default|neobrutalist"`, absent when default (same convention as
   `data-app-font`). This is the one structural axis; see below.

CSS lives in `packages/ts/ui/src/lib/app.css` as `:root[data-theme="x"] { … }`,
`:root[data-accent="y"] { --primary: … }` and `:root[data-style="z"] { … }` blocks, plus
the Tailwind v4 `@theme inline` mapping. The app root layout sets the attributes from the
prefs store before content renders (inline head script) to avoid a flash of the wrong
theme.

### Theme presets (neutral/surface tokens)

| Preset                   | Surface                              | Ink (fg)                              | Feel             |
| ------------------------ | ------------------------------------ | ------------------------------------- | ---------------- |
| **Dawn** (light default) | `oklch(0.965 0.012 75)` warm linen   | `oklch(0.30 0.02 60)` soft ink        | sunlit morning   |
| **Dusk** (dark default)  | `oklch(0.24 0.012 70)` warm charcoal | `oklch(0.90 0.013 80)` warm off-white | calm evening     |
| Light                    | slate (shadcn light)                 | slate 950                             | clean, neutral   |
| Dark                     | slate (shadcn dark)                  | slate 50                              | modern night     |
| High contrast            | `oklch(0.97 0.005 90)` near-white    | `oklch(0.16 0.01 60)` near-black      | accessibility    |
| Sand                     | `oklch(0.90 0.03 92)` poster paper   | `oklch(0.24 0.02 65)` ink             | warm, poster-ish |
| Umber                    | `oklch(0.21 0.03 70)` burnt earth    | `oklch(0.92 0.03 88)` warm cream      | Sand after dark  |

**Umber is Sand's dark sibling, not a second Dusk.** Same warm pigment family (hue ~70)
and its foreground IS Sand's paper tone — ink and paper swapped. It carries visibly more
chroma than Dusk on every neutral (0.03 vs 0.012) so the two warm darks never read as
the same theme, and every semantic/energy/kind ink was tuned to meet or beat Dusk's own
contrast on **both** its ground and its darkest surface — a warmer theme must not be a
dimmer one. Adding a dark theme means touching every hardcoded dark roster, not just the
CSS: `DARK_THEMES` in the prefs store, the `dark` set in Storybook and the splash
harness, and the inline `const dark = …` check in **both** `app.html` boot scripts —
miss that last one and the theme paints its dark surfaces with light-mode `dark:`
variants for one frame on every cold load.

card/popover sit ~+0.015 L above surface; border/input are the surface hue at low
chroma; muted is surface −0.035 L. Keep chroma low (≤0.02) on neutrals so warmth reads
as comfort, not tint. Radius is generous (`--radius: 0.75rem`) — soft, friendly edges.

### Style presets (`data-style`) — the structural axis

**Neobrutalist is a vibe, not a color scheme.** It was briefly shipped as a theme, and
that was wrong: it dragged a sand palette along with it, so you could not have hard
edges on Dusk. It is now its own axis, orthogonal to both others — Neobrutalist × Dark,
Neobrutalist × High contrast and Soft × Sand are all real, selectable combinations.

**`--input` is deliberately left alone.** In shadcn that token does double duty — a
border color _and_ a fill (`bg-input`, 14 uses). Redefining it as ink turned an off
switch into a solid black pill and, on dark themes where the ink is chalk, washed every
field lighter than its own card. The style colors the `.border-input` **utility**
instead, which also reaches hand-rolled markup, while the fill keeps the theme's real
value. A token that means two things cannot be re-pointed at one of them.

**The rule that keeps it orthogonal: a style may not name a color.** The only palette
token it touches is `--border`, and it _derives_ that from the active theme
rather than declaring one — `color-mix(in oklab, var(--foreground) 88%, var(--background))`,
which lands near-black on a light theme and near-white on a dark one and measures
**9.1–16.8:1** against the surface across all six themes (Dawn 9.1, Dusk 9.5, Light 16.8,
Dark 14.1, High contrast 14.4, Sand 9.5). Mixing toward `--background` rather than using
alpha also keeps it **opaque**, which matters: Dark's own border is `oklch(1 0 0 / 10%)`,
and a translucent edge picks up whatever it is composited over. Anything in a style block
that names a literal color is a bug.

| Preset             | Edge                      | Elevation             | Radius    |
| ------------------ | ------------------------- | --------------------- | --------- |
| **Soft** (default) | 1px hairline              | soft blurred shadow   | `0.75rem` |
| Neobrutalist       | 2px ink, 2/4/4/2 on boxes | hard offset, blurless | `0.5rem`  |

The block must sit **after** every `[data-theme]` block and carry a `.dark:root[…]` twin:
the dark families declare `--border` at `.dark:root[data-theme='x']` (0,3,0), so the plain
`:root[data-style]` form (0,2,0) would lose to them on specificity alone.

**Check it in Storybook, not by eye in the app.** `Design system/Style axis` renders
every control that owns an edge on one screen; flip the **Style** toolbar against any
**Theme** and they must all change together. That sheet exists because the first cut of
this style silently missed half the control set — add a story row whenever a new
edge-owning primitive lands.

Neobrutalist ships five structural overrides, all scoped to
`:root[data-style='neobrutalist']` in `app.css` and inert everywhere else:

- **Ink borders at double weight.** Tailwind's width utilities are widened to 2px.
  Those override rules are **unlayered**, so they beat
  `@layer utilities` regardless of specificity — which is why the `border-*-0` cancels
  are restated alongside them, in Tailwind's own family order (all-sides → axis →
  per-side). Drop that and `border border-l-0` grows back the side it removed.
- **Container boxes weighted 2 / 4 / 4 / 2.** A static container carries double weight
  on its right and bottom, so the outline itself does what an offset shadow does for a
  floating panel — without the box drifting off its own shadow. That split is the
  style's depth rule: **elevation → offset shadow, static container → heavy far edge.**
  It is scoped by radius, which is this app's real container convention — every
  hand-rolled section box is `rounded-xl|2xl` + `border` (~290 of them) and not one
  shadcn control uses that tier, so buttons, inputs, chips and selects keep the even
  2px edge. (`Card`/`data-slot="card"` is currently used **zero** times; the ring
  override for it is future-proofing, not what you see on screen.) These rules carry
  two class selectors, which puts them a specificity step ABOVE the width-0 cancels —
  source order cannot save you here, so each side explicitly `:not()`s the classes that
  cancel it, or a container that removed a side grows it back at 4px.
- **Hard offset shadows.** `shadow-xs … shadow-2xl` become 2–8px offsets with no blur.
  They are written to `--tw-shadow`, not `box-shadow`, so a `ring-*` on the same
  element survives, and they keep the `--tw-shadow-color` fallback so `shadow-<color>`
  still recolors. The shadcn panels (card, dialog, popover, dropdown, select, sheet)
  draw their edge with `ring-1 ring-foreground/10`; that ring is re-pointed at the ink
  so panels don't stay hairline-soft under the one style that is about the edge.

  The ring alone still leaves a panel outlined and **flat**, though, and most panels only
  escape that by accident: sheet and dropdown-sub carry `shadow-lg`, popover/dropdown/
  select carry `shadow-md`, so the overrides above give them a hard offset for free.
  **`dialog-content` and `card` carry no shadow utility at all**, so their offset has to
  be created explicitly or they are the only panels the style misses — which is exactly
  how dialogs shipped looking un-styled. The dialog takes 4px (what `shadow-lg` maps to)
  specifically to match `sheet-content`: `ResponsiveModal` is a Dialog on desktop and a
  Sheet on phone, so different offsets would make the _same_ modal change weight across
  the breakpoint.

- **Controls that reserve a transparent edge get the ink.** shadcn's idiom for "this
  control only sometimes shows a border" is `border border-transparent`, colored by a
  variant — Button, Badge, Switch and Tabs trigger all do it, and Tabs list and
  ToggleGroup item carry no border at all. Under this style all of them read as _missed_
  unless the style reaches them, so it does: by `data-slot` (+ `data-variant`, which
  Button and Badge now expose the way `dropdown-menu-item` already did). The reserved
  cases are a **color** change only, so no geometry moves; Tabs list and ToggleGroup item
  additionally need the width created. `ghost` and `link` stay bare everywhere, and the
  Tabs `line` variant is excluded — it is an underline, and boxing it erases the variant.
  Both rules end in `:not(:focus-visible):not([aria-invalid='true'])`, which is an
  **affordance guard, not tidiness**: unlayered rules outrank `focus-visible:border-ring`
  and `aria-invalid:border-destructive`, and a visual style is never allowed to eat a
  focus indicator or an error state.
- **Controls get the hard offset too — an outline alone is not the style.** Containers
  take their displacement from the 2/4/4/2 edge and panels from `shadow-*`, which left
  buttons, inputs, selects, badges, avatars, toggle items and tabs lists merely
  _bordered_. They now also carry a `2px 2px 0` offset. Controls own no `shadow-*`
  utility to hook `--tw-shadow` into, so this writes `box-shadow` directly — and
  therefore **must restate Tailwind's composed chain** (`--tw-inset-shadow`,
  `--tw-inset-ring-shadow`, `--tw-ring-offset-shadow`, `--tw-ring-shadow`, then the
  offset). A bare `box-shadow` here deletes `focus-visible:ring-3` on every input and
  button in the app; verified a focused input renders the 3px ring _and_ the offset.
  Avatars are in this set and need their border **created** — they ship
  `rounded-full overflow-hidden` with no edge at all, so the nav account button was the
  one round thing the style never touched.
- **The Switch is resized, because the ink edge breaks its geometry.** Its track is
  hand-sized in fractional pixels around a _1px_ border (`h-[18.4px]` = 16.4px of room
  for a 16px thumb); at 2px the thumb spills out of its own track. The style gives the
  track back exactly the 2px the second border takes (`20.4×34`, `16×26`), which is not
  cosmetic — it preserves the travel arithmetic, since the thumb's
  `translate-x-[calc(100%-2px)]` only lands flush while inner width stays 30px/22px.
  The knob takes the ink too; a hard track around a soft dot is the giveaway that a
  switch was themed halfway. Any control sized in fractional px needs this check.
- **Surfaces that own no edge utility are tagged, not re-marked-up.** A chat bubble, the
  message composer and a slider track are surfaces by any reading, but they are
  hand-rolled and carry no `border` and no shadcn slot — so the style could never see
  them. (The _incoming_ bubble happened to have `border` and picked the style up, while
  the outgoing one, a bare tinted div, never could; that asymmetry is what "own messages
  don't look neobrutalist" actually was.) They get a `data-slot`
  (`message-bubble`, `message-composer`, `slider-track|range|thumb`) and the style opts
  them in, so **the default style stays pixel-identical**. Reach for this pattern for the
  next such surface — do not add a border to shared markup to make one style happy.
  The slider needs the same geometry care as the Switch: its track grows `h-2 → h-3` so
  the 2px edge eats the added height instead of halving the visible fill from 8px to 4px.
  Note the slider needs BOTH parts done: the thumb alone looks themed while the track
  still reads flat.
- **Anything at control radius with an all-sides border gets the offset, by rule.** After
  chasing accent swatches, chip rails and thumbnails one `data-slot` at a time, the
  displacement is applied generally to `:is(.rounded-md,.rounded-lg,.rounded-full):is(.border,.border-2)`.
  Slots remain for surfaces with no border at all (bubbles, composer, slider track).
  Three exclusions are load-bearing: **directional** borders (`.border-t`/`-b`/…) are
  dividers, and a divider with a drop shadow is a bug; **container radii** (xl/2xl)
  already carry displacement as the 2/4/4/2 edge and would get it twice; and
  `[data-variant='ghost'|'link']`, because Button/Badge reserve `border-transparent` on
  their base, so the general rule silently outlined the two chrome-less variants.
  **Disabled is not excluded.** It was, and that made the chat's send button — disabled
  whenever the draft is empty, i.e. most of the time anyone looks at it — the one control
  that read as unstyled. `disabled:opacity-50` already carries the dimming, and opacity
  fades an element's box-shadow with it, so a disabled control keeps the same edge
  language at half strength rather than dropping out of the style entirely.
- **Charts are EXEMPT from this style, deliberately.** Two attempts to give data
  drawings the edge language both failed on the same point: a per-segment outline reads
  as a second data series, and a hard `drop-shadow` on arcs and cutoff lines muddies the
  very marks a reader is measuring (it also ghosted every in-SVG `<text>` — the donut's
  centre readout printed twice). Squaring the caps was equally unwelcome on a ring.
  Charts therefore render **identically under either style**, and only the surfaces
  around them change. If one chart ever needs the treatment, give that chart its own slot
  and style it alone — do not reintroduce a blanket rule over `svg`.
- **Meters and timeline chips are surfaces, so they do take the edge.** The Vitality/Joy/
  Drive tracks (`data-slot="meter-track"`) grow 6px → 12px for the same reason the Switch
  and slider grew — a 2px edge on a 6px track leaves 2px of fill, making the bar read
  _thinner_ under the loud style than the quiet one. Timeline chips
  (`data-slot="timeline-chip"`, one renderer for weather/melatonin/easing-awake/markers)
  lose their translucency and backdrop blur: a chip the timeline shows through has no
  edge to speak of, and blur is the opposite of a flat poster surface.
- **A tighter radius** (`--radius: 0.5rem`) — crisper, not square. The edge and the
  offset carry the style; the corners stay friendly, because Pendi is loud here, not
  cold.

Sand, for its part, is **not** a relaxation of the color rules: every semantic ink and
every energy/kind hue was tuned to meet or beat Dawn's own contrast on its darker paper
(e.g. `--warning` 4.77:1 vs Dawn's 4.69:1), because these tokens are used as text and
icon, not only as chips. Louder must never mean fainter.

### Accent presets (`--primary`)

Default accent is **Clementine** — a warm, encouraging amber-orange that says "good
morning" without shouting. All selectable:

| Accent                   | `--primary` (light)    | note               |
| ------------------------ | ---------------------- | ------------------ |
| **Clementine** (default) | `oklch(0.68 0.16 55)`  | warm, hopeful      |
| Sage                     | `oklch(0.60 0.08 150)` | calm green         |
| Terracotta               | `oklch(0.58 0.13 40)`  | grounded, earthy   |
| Sky                      | `oklch(0.62 0.11 235)` | clear, gentle      |
| Lavender                 | `oklch(0.60 0.11 300)` | restful            |
| Honey                    | `oklch(0.74 0.13 85)`  | sunny              |
| Slate                    | `oklch(0.50 0.02 265)` | neutral / no-color |

`--ring` is the accent at ~0.55 alpha. On dark themes lift accent L by ~0.08 — a policy
that covers **five** of the seven: Clementine, Sage, Terracotta, Sky, Lavender. (Sky and
Lavender were the two it used to skip.) The other two carry no lift, and neither omission
is an oversight. **Honey** is already the lightest accent at L 0.74 and clears the mark
floor on every dark surface with room to spare — 7.12 on Dusk's ground, 6.38 on its card.
**Slate** is the achromatic accent with the least room to move, and a lift is not the
tool it needs: it is the one accent still short on a dark ground, so its dark-family
correction is a `--primary-mark` cell instead, which is why all three dark cells of that
table are Slate.

**`--primary-foreground` is a dark ink tuned to the accent's own hue, not a near-white.**
It was near-white, and that was the fill failure below. Honey always was a dark ink —
it was the one light-family accent that passed — and every dark-family lift already
pairs its accent with one, so this completes a pattern rather than inventing one. Each
ink keeps its accent's hue at low chroma, so a Sky button still reads blue.

**Both of `--primary`'s jobs were under-contrasted, and both are now fixed.** The
measurements below are the state BEFORE the fix, kept because they are the reason the
mark family exists; each line says where it landed.

- **As a mark on `--background`** (an icon, a dot, a bar, a numeral): of the 49
  theme × accent pairings, **11 fall below the 3:1 floor** for a graphical object or
  large text, including the shipped default. Dawn × Clementine is **2.72:1**; the
  range runs down to Sand × Honey at **1.72:1** (also Dawn × Honey 2.09, Light ×
  Honey 2.32, Contrast × Clementine 2.77, Contrast × Honey 2.13, Sand × Clementine
  2.25, Sand × Sage 2.83, Sand × Sky 2.65, Dusk × Slate 2.75, Umber × Slate 2.95).
  app.css overrides **14**, not 11, for two reasons: the mark family is guaranteed on
  `--card` and `--popover` too (Dark × Slate clears 3:1 on the ground at 3.35 and not
  on a card at 2.96), and each value carries a one-byte conversion allowance (Light ×
  Clementine and Sand × Lavender clear the bare floor and not the allowance).
- **As a fill under `--primary-foreground`** (the job the token is actually tuned
  for): **7 of the 14 accent × family pairings fall below 4.5:1**, which is the bar,
  because the dominant consumer is `Button` — `bg-primary text-primary-foreground` at
  `text-sm`, i.e. 14px. On the LIGHT family: Clementine **2.93:1** (the default
  accent, and low enough to fail even the 3:1 large-text floor), Sky 3.45, Sage 3.71,
  Lavender 4.00, Terracotta 4.39. On the DARK family: Sky 3.45 and Lavender 4.00.
  Honey (6.32) and Slate (5.66) clear it in both.

**The two axes do NOT pull in opposite directions on light paper.** An earlier version
of this document said they did — that a mark wants `--primary` darker while the fill's
contrast against a near-white ink gets worse with every step. Measured, that is
backwards: on light paper with a near-white ink, darkening the accent improves BOTH
(Dawn × Clementine goes mark 2.72 → 3.01 _and_ fill 2.93 → 3.24). The real rule is
that the two fight only when `--primary-foreground` sits on the SAME side of
`--primary` as the mark push travels — light paper with a dark ink (Honey), or dark
paper with a near-white one (Slate, Sky, Lavender on the dark family). Of the pairings
the mark rule moves, the fill improved on 5 and worsened on 7.

**Neither axis is repaired by moving `--primary`, and that is a deliberate choice.**
`--primary` is the colour the person picked. Darkening it until white text works would
repaint every button, ring, link and mark in the app to fix the contrast of some text
sitting on it — it was measured (Clementine would go L 0.68 → 0.571) and rejected as a
re-brand. So the things that sit against the accent move instead, by one rule:

- **The fill** lifts `--primary-foreground` — lightness only, smallest step — to
  **4.5:1**. Landed: Clementine 2.93 → 4.90, Sage 3.71 → 4.53, Sky 3.46 → 4.54,
  Lavender 4.00 → 4.51, Terracotta 4.39 → 4.50. Sky and Lavender additionally take the
  dark-family lift they were always missing (→ 5.90 and 5.26).
- **The mark** gets its own token rather than changing the accent: `--primary-mark`
  and `--kind-*-mark`, the same colour moved in lightness only by the smallest step
  that clears **3:1**. One rule for both families — `ensureContrast` in
  `@pendi/engine`, which `@pendi/card-images` also uses as `CardTheme.mark`.

**Where the two halves live, and why the line falls there.** The criterion is **who
needs the same answer**, not what kind of value it is: `@pendi/engine` takes a thing
when a NON-SVELTE consumer needs the identical assignment, because that consumer cannot
reach `@pendi/ui` and a second copy is the drift that repaints a card away from the app.

That is why the colour arithmetic is there — `ensureContrast`, the OKLab conversions,
the distance measure and the app.css cascade reader, all needed by `@pendi/card-images`,
which rasterises on a server. **It is not a rule about arithmetic**, and the engine
proves it: `cycleDonutModel` (`engine/src/cycle-donut.ts`) hands out bare token names —
`var(--kind-rest)`, `var(--kind-work)`, `var(--leisure)`, `var(--mind)` — because
`@pendi/bot-core`, which has no Svelte dependency, feeds them to `@pendi/card-images`.
Token strings live in the engine whenever that is what the criterion says.

Applied to the comparison feature it lands the other way. `COMPARISON_PALETTE`
(`ui/src/lib/internal/comparison-palette.ts`) has exactly two consumers, `@pendi/ui`'s
own chart and `@pendi/app-core`, and **both are Svelte packages** — so a subpath export
(`@pendi/ui/comparison-palette`) already gives them one copy, and moving it would buy
nothing while separating the list from the stylesheet that gives it meaning. Its
sibling `internal/activity-style.ts` settles it by force: it names the same `-mark`
family and imports twelve lucide components, so it can never leave a Svelte package at
all, and splitting one vocabulary across two packages is worse than either home. (Of
that file, only `KIND_ICON`/`GOAL_ICON` are used outside `@pendi/ui` — by
`app-core`'s `event-details.svelte`. `ENERGY_BORDER` and `KIND_CLASS`, the two
token-naming exports, have no consumer outside this package.)

`comparison-plot.ts` fails the criterion outright: its only consumer is
`comparison-chart.svelte` beside it, and it is view geometry — LayerCake scale
behaviour, pixel layout, English prose — not the planning science `@pendi/engine` is
scoped to.

**Use `-mark` whenever the colour is drawn ON a surface and carries meaning by
itself** — a dot, a bar, an icon, a rule, a plotted line, a big numeral. Keep
`--primary` and the raw `--kind-*` for a FILL with text on top, which is what they are
tuned for.

Wired in `@pendi/ui`: `section-header`'s icons; the plotted lines in `energy-curve`,
`pursuit-pace` and `sparkline`; `day-timeline`'s now-line, its dot, its rings on the
current/focused/dragged block and its focus pulse; `day-plan-calendar`'s today ring;
`layered-timeline`'s hover ring; `step-progress`, `progress` and `slider`'s fills and
thumb; `trial-timeline`'s step dot and icon; `switch`'s checked track; the Pendi
wordmark on the welcome splash; `info-hint`'s focus ring; **every full-alpha accent
stroke in `sleep-schedule-ring` and `clock-range-dial`** — the night crescent, the span
arc, the drag handles and the endpoint dots, all of which are solid strokes on a
`fill-card` face; and every series in `comparison-chart` (via `COMPARISON_PALETTE`,
which names the eight `-mark` hues). `cycle-summary`'s legend dot draws
`--kind-break-mark`, and `ENERGY_BORDER` draws the energy scale's `-mark` members.

**Still raw inside `@pendi/ui`, and each for a stated reason.** This list covers the
whole colour language, not just the accent — raw `--primary`, `--kind-*`, `--energy-*`,
`--leisure` and `--mind` alike. **Nothing left below is a solid, full-alpha mark on a
surface.** If you find one that is, it is an omission, not an exemption.

- **A fill with text on it**, which is the job `--primary` is tuned for: `slider`'s
  value bubble. It cannot take the mark — `--primary-foreground` on `--primary-mark`
  falls to 3.43 — which is why that one control draws both accents; see the note in
  `slider.svelte`.
- **Translucent tints and washes**, where the token never touches the surface directly:
  `bg-primary/10` and `/20` (`pill-tabs`, `weekday-picker`, `trial-timeline`,
  `tabs-trigger`, the timeline's hover and copy affordances), `bg-kind-*/15`
  (`activity-style`'s chip fills), `sleep-schedule-ring`'s `stroke-primary/20` sleep
  band, the timeline's `color-mix(… , transparent)` block edges and its `opacity-25`
  melatonin pattern. A mark token measured against a surface says nothing about a 15%
  wash OF that colour ON it — that is a question about the composited colour and needs
  its own measurement.
- **Small text**, which owes 4.5:1 that no mark provides — see the table below. This
  includes the kind-coloured chip labels (`activity-style`'s `text-kind-*`), not only
  the accent ones.
- **Decorative illustration tints**: `welcome-splash` and `loader` seed their spot
  colours from `var(--kind-…, var(--primary))`. These are washes inside a drawing that
  carries no information alone. (The splash's WORDMARK is a different matter and does
  draw the mark — 28px semibold is large text, so 3:1 applies.)
- **`--ring`**, the focus token, which is unmeasured and short — see above. Note this is
  the TOKEN: `info-hint`'s `focus-visible:ring-primary` drew the raw accent at full
  alpha, which is measurable and was short, and now draws the mark.
- **`--chart-1..5`**, whose only consumer is outside this package and draws them as
  translucent edges and washes; see the note in `app.css`.

**Outside `@pendi/ui` the colour-language hues are wired and `--primary` is not.**
`@pendi/app-core` now draws every kind hue that is a MARK from the mark family, in
both spellings — `var(--kind-…-mark)` and the Tailwind utility — and
`mark-tokens.test.ts` there sweeps its `.svelte` files and holds it that way, with a
single named hold-out (an 11px "Going" chip in `hangout-row.svelte`, small text, which
no member of the mark family can fix).

`--primary` in that package is still unaudited: **132 `text-primary` and 114
`bg-primary`** occurrences, against exactly one corrected `var(--primary-mark)`. Each
needs the same mark-or-fill judgement made at the point of use, and the sweep
deliberately does not cover them — `--primary` is tuned as a button FILL and has
legitimate uses as one, so a blanket conversion would be wrong. (Counting note: a
naive `text-primary` grep also catches the 19 `text-primary-foreground` sites and
reports 151. That token is the text drawn ON a primary fill, a different question with
a different floor, and it is not part of this backlog.)

**The floor is met on `--background`, `--card` and `--popover`** — not the page alone.
Every theme's card is lighter than its ground, which on a dark theme is the direction
that costs a lightened mark its contrast (Dusk × Slate: 2.75 on the ground, 2.46 on a
card).

**And it is met with a one-byte allowance**, which is the other reason the override
list is longer than the raw failure count. These values and every surface are authored
in `oklch()`; the browser converts them with CSS Color 4 gamut mapping while
`ensureContrast` uses a chroma-halving search, and nothing pins the two to the same
byte. A value sized to land exactly on 3.0 would ship under the floor if one channel
rounded the other way — invisibly, because the suite measures our conversion and not
the painted pixel. So each is sized to hold with both colours moved one byte toward
each other, which costs thousandths of a lightness step.

**Open: the marketing landing app solved the fill axis the other way, in light mode.**
`apps/pendi/landing` is deliberately self-contained — its own `app.css`, no workspace
deps, so Vercel can build that directory alone — and it never imports
`@pendi/ui/styles`. In LIGHT mode it took the route this work rejected: it darkened the
accent to `oklch(0.57 0.16 55)` and kept a near-white ink, measuring 4.56:1. The app
keeps the true Clementine at `oklch(0.68 0.16 55)` and inked it dark, at 4.90. So the
marketing CTA and the in-app button are two different oranges with **opposite ink
polarity** — but only in light mode. In DARK mode the two already agree: the landing
declares `oklch(0.76 0.15 60)` over a dark ink at 7.01:1, which is the app's own
dusk/dark Clementine and the same ratio to three figures. Both are accessible. Someone
should decide which one Clementine is in light mode — a product call, flagged rather
than taken.

Cost to the accent's identity stays small, which is the point: hue and chroma are
untouched, and **35 of the 49** accent pairings and **35 of the 42** kind pairings come
back byte-identical. Only a pairing that actually falls short is overridden.
`token-contrast.test.ts` (in `@pendi/ui`) enumerates every one of them and measures the
shipped token's ratio, so a NEW accent or kind inherits the guarantee instead of needing
a designer to re-check it. It also holds each set of hues that is read together apart in
OKLab against a 0.03 floor — the six kinds, the eight the comparison chart plots, and
the three energy levels; see the table below for each one's worst shipped pair. Pushing
two members of any of them toward one colour would pass every contrast number and
quietly destroy the colour language.

**The floor is 3:1, for graphical and large-text use only.** Small accent TEXT needs
4.5:1 and no member of the mark family provides it — a surface that wants
accent-coloured body copy must raise its own floor or not use the accent.

Where a colour-only label had no other cue, it was made a real fill rather than left
short: the timeline's "done" chip measured 2.89:1 at 11px with colour as its ONLY
difference from "skipped", and is now `bg-primary text-primary-foreground` at 4.90.

**The accent-coloured small text that remains is a known shortfall.** Each is measured
against the ground it actually sits on, because a tint under the label pulls that ground
toward it — the same mechanism that made the "done" chip a fill. On Dawn × Clementine:

| site                                               | ground          | measured      |
| -------------------------------------------------- | --------------- | ------------- |
| `button.svelte:19`, `badge.svelte:14` (`link`)     | page            | **2.72**      |
| `pill-tabs.svelte:144`, `weekday-picker.svelte:90` | `bg-primary/10` | **2.50–2.64** |
| `ui/tabs/tabs-trigger.svelte:22` (active)          | `bg-primary/20` | **2.28–2.39** |
| `day-plan-calendar.svelte` today numeral           | `bg-card`       | **3.26**      |

(The ranges are page-ground to card-ground; the numeral draws `--primary-mark` and so
clears the 3:1 mark floor, but not the 4.5:1 text one.) Each keeps a non-colour cue — an
underline, a tint, a ring, a filled pill — so none is a colour-only signal, which is why
they are listed rather than converted. Closing them means dropping the accent from the
text, and that is a component decision, not a token.

## Energy & kinds of time (Pendi's signature color language)

A day in Pendi is made of **blocks**, and blocks carry meaning by color — gently, never
loudly. Two semantic scales, both low-chroma and theme-aware (defined as tokens, e.g.
`--energy-high`, `--kind-rest`):

- **Energy** of a block: `low` (cool, restful), `medium` (neutral-warm), `high` (warm,
  bright). Used as a soft left-edge accent or tint on the block, so the shape of one's
  energy across the day is legible at a glance — and legible is measured, not assumed:
  the 4px edge (`ENERGY_BORDER`) is a graphical object and draws `--energy-*-mark`, not
  the raw scale, which is the faintest of the three families (`--energy-medium` is
  2.00:1 on Dawn, the faintest mark in the product). The correction fires on **Dawn and
  Light only** — the other five themes restate the scale at their own lightness, already
  clear 3:1, and so keep their raw values — and where it fires it also makes the scale
  **monotone in lightness**, low < medium < high. The base `:root` block those two
  inherit was the one place that was inverted: it declares L 0.70 / 0.75 / 0.72, putting
  `medium` above `high` and quietly contradicting the "high (warm, bright)" reading
  above. The five that restate it all declare `low < medium == high`, so none of them
  was ever inverted and none needed the repair. The three stay well apart throughout:
  on Dawn the pairwise separation goes 0.114 / 0.100 / 0.190 raw → 0.101 / 0.099 / 0.191
  corrected, so the worst erosion is 0.012, and the tightest shipped pair over all seven
  themes is Contrast's medium↔high at **0.084** — 2.8× the 0.03 floor
  `token-contrast.test.ts` now holds the scale to. Note the lightness axis is not where
  that separation lives: the three sit at 230°, 95° and 55°, and giving Dawn's `medium`
  its `low`'s exact lightness leaves the pair at 0.101, unchanged to three figures.
  Order is therefore its own guarantee and gets its own guard — the same file asserts
  `low < medium ≤ high` per theme, because a flatten that reversed the scale would leave
  every ratio and every separation above intact.
- **Kind of time**, all visually equal in legitimacy (holistic, not work-first):
  Work · Rest · Movement · Meal · Connection · Personal. Each has a calm hue + one
  lucide icon, one weight. Rest and movement are never visually lesser than work.

These are comfort cues, not alarms. No saturated reds for "behind"; a missed block reads
as neutral/past, never as failure.

**Drawn as a solid bar, a kind hue takes the same correction the accent does.** The
`--kind-*` values are tuned as soft block tints sitting _under_ text and beside an icon;
asked to carry meaning alone, **6 of the 42 theme × kind pairings fell below 3:1**, all
of them on **Light and Dawn** and including the shipped default — Dawn's `--kind-break`
at **2.49:1**, `--kind-movement` 2.65, `--kind-connection` 2.74, `--kind-personal` 2.76,
with Light's break at 2.77 and movement at 2.94. (Not "the two lightest themes": High
contrast's paper is lighter than Dawn's — 0.912 relative luminance against 0.895 — and
has no kind failure at all, because its whole palette was already tuned darker.) So each
has a `--kind-*-mark` sibling, produced by the _same_ `ensureContrast` rule as
`--primary-mark` — one rule for both families, never two hand-tuned tables. 35 of the 42
come back byte-identical; the seventh override, Light's `--kind-connection`, clears the
bare floor at 3.05 and not the one-byte conversion allowance.

**The two cross-budget lenses and the three energy levels take the correction too.**
None of the five is a kind of time — the lenses are character, and energy is a property
OF a block — but the rule is about the JOB, not the taxonomy, and all five are drawn as
graphical objects carrying meaning alone: `comparison-chart` plots the six kinds and two
lenses as series lines, and `ENERGY_BORDER` draws the energy scale as a 4px left edge on
every block in `day-timeline`, `layered-timeline` and `day-plan-calendar`.

They also fail hardest. Measured bare against Dawn's `--background`, the full ranking of
the eleven hues starts: `--energy-medium` **2.00**, `--energy-high` 2.32, `--energy-low`
2.37, `--mind` 2.4900, `--kind-break` 2.4902, `--kind-movement` 2.65, `--leisure` 2.74,
`--kind-connection` 2.74, `--kind-personal` 2.76 — then `--kind-rest` 3.12 and
`--kind-work` 3.21 clear it. So the faintest mark in the product is an energy level, and
`--mind` and `--kind-break` are a dead heat 0.0002 apart. Every one of the eleven has a
`-mark` sibling from the same rule; `COMPARISON_PALETTE` and `ENERGY_BORDER` name the
marks.

**Every ratio in this section is measured on the QUANTISED colour** — both sides
converted to sRGB and rounded to 8 bits per channel, which is what a screen actually
paints and what `token-contrast.test.ts` measures everywhere. The convention is stated
because it decides figures at the second decimal: unquantised, `--kind-personal` reads
2.77 rather than 2.76, and `--mind`/`--kind-break` are 0.0079 apart rather than the
0.0002 that makes them a dead heat at all. `design-figures.test.ts` re-derives this
whole section from `app.css` under that convention on every run.

Four of Dawn's six move at once, so the correction carries a second obligation the
contrast numbers cannot express: **hues read against each other must stay tellable
apart.** `token-contrast.test.ts` holds every pair inside a set to a minimum OKLab
distance of 0.03, because a palette in which break and connection have converged passes
every ratio check and has quietly stopped being a colour language. Three sets carry that
obligation — the groupings whose members a reader has to tell from ONE ANOTHER, which is
a narrower question than which hues happen to share a screen:

| set read together                    | worst shipped pair                    |
| ------------------------------------ | ------------------------------------- |
| the six kinds                        | **0.076** — Light, break ↔ connection |
| the eight `COMPARISON_PALETTE` plots | **0.066** — Contrast, work ↔ mind     |
| the three energy levels              | **0.084** — Contrast, medium ↔ high   |

Each is swept across all seven themes. The six kinds and the two lenses are both subsets
of the plotted eight, so any pair drawn together inside `comparison-chart` is covered by
that row; the energy scale overlaps neither and needs its own. The plotted set is read
off `COMPARISON_PALETTE` itself rather than listed a second time, so swapping a slot
moves the guard with it.

## Typography

- **UI font**: Inter with a system fallback (`Inter, system-ui, -apple-system,
"Segoe UI", sans-serif`). One family for chrome: nav, labels, buttons, metadata.
- **Display font** (`--font-display`, greetings + section titles only): a warm humanist
  serif — **Fraunces** (soft, optical, friendly) — to make the human moments (the
  morning greeting, a day's title) feel personal. UI stays Inter; display is a seasoning,
  not the body.
- Fixed rem scale, ratio ~1.2. Hierarchy by scale + weight (≥1.2 between steps).
  Numbers (times, durations) use tabular figures.
- **The font axis** (`data-app-font`) swaps both faces at once: `atkinson` and
  `opendyslexic` for accessibility, `apple` for SF Pro, and **`grotesk`** —
  Space Grotesk, the geometric grotesque whose slightly-wrong details (flat-topped `a`,
  angular `g`) are what the Neobrutalist style is built on. Self-hosted variable
  (300–700), one file for every weight.

  **The style does NOT set the typeface, and must not.** Pairing `grotesk` with
  Neobrutalist is the user's move, not the style's — if `data-style` seized
  `--font-sans`, choosing a visual style would silently overwrite the Atkinson or
  OpenDyslexic choice of the person who needed it to read at all. Legibility outranks
  vibe; the axes stay independent.

## Layout

- **Day-first.** The home surface is today's plan — a calm vertical timeline of blocks
  at a comfortable measure, with real whitespace. We do not wrap everything in cards;
  cards group only when an edge genuinely helps (a settings section, a block's detail).
  No nested cards.
- **Floating nav, not a top bar.** A floating pill anchored bottom-center (`fixed`,
  safe-area inset) holds the core controls (Today, Calendar, Reflect, Circle, Account).
  It floats over content, subtle elevation + border, ≥44px targets, keyboard-reachable,
  `aria-label`led.
- **Remove-empty chrome (hard rule).** A component renders only when it has something to
  do. An empty day shows a warm, inviting empty state (a line + a single CTA to plan),
  never a bare toolbar or "0 blocks." Loading uses skeletons shaped like blocks, not
  spinners.
- Spacing varies for rhythm (section gaps > intra-section gaps); avoid uniform padding.

## Widgets (the home board)

The board is the first thing someone sees after onboarding, and on a phone it is the
densest surface Pendi has. A widget is not a small page — it is a **glance**, with the
rest one tap away.

### Curating boards is a desk affordance

The switcher above the board — switch, rename, delete, "New view" — renders only on a
**desktop**: `(min-width: 1024px) and (pointer: fine)`. Phone and tablet get the active
board's name as plain text. The store already resolves which board a device shows from
its form factor and pins that choice per factor, so on a touch device the menu offers a
decision the device has already made. `pointer: fine` is the half that excludes a tablet:
an iPad in landscape is ≥1024px wide, so width alone reads it as a desk.

### The boxes are small, and they are known

The board (`@pendi/widgets`' `board.svelte`) is a gridstack of **square** cells
(`cellHeight = boardWidth / columns`) with an 8px margin — and gridstack insets a cell's
content on **all four sides**, so an n-cell span measures **`n × cell − 2 × margin`**
(`spanContentPx` in `@pendi/widget-sdk`), not `− margin`. Mobile dashboards are
**2 columns**. That gives the real content boxes a widget is handed — measured, not
guessed:

| board (device)                      | cols | cell | 1-span | 2-span | 3-span |
| ----------------------------------- | ---- | ---- | ------ | ------ | ------ |
| 280 (320 phone)                     | 2    | 140  | 124    | 264    | 404†   |
| 320 (360 phone)                     | 2    | 160  | 144    | 304    | 464†   |
| 350 (390 phone)                     | 2    | 175  | 159    | 334    | 509†   |
| 390 (430 phone)                     | 2    | 195  | 179    | 374    | 569†   |
| 632 (744 iPad mini portrait / Fold) | 2    | 316  | 300    | 616    | 932†   |
| 786 (834 tablet)                    | 4    | 196½ | 180.5  | 377    | 573.5  |
| 1152 (1440 desktop)                 | 7    | 164⅗ | 148.6  | 313.1  | 477.7  |

† a 2-column board clamps a 3-wide span, so on a phone that column is a **height** only.
Heights use the rounded cell (the board rounds `cellHeight`), so tablet/desktop rows are
181/378/575 and 149/314/479.

**The mobile band does not stop at 430.** `getDeviceType()` puts _every_ viewport under
768px on the 2-column mobile board, and the home page's `max-w-2xl px-5` caps the board at
**632**. So an iPad mini in portrait, an unfolded Fold, or any window dragged to 632–767px
is a MOBILE board whose 2×1 is **616 × 300** — bigger than a desktop 3×2. Two things
follow, and both are easy to get wrong: a `tile` there is 300 × 300 and rendering a
micro layout in it leaves 70% of the box dead (rule 6); and a 2:1 box is not a panel,
which is why `rich` carries an aspect ceiling (below).

**In edit mode subtract 26px of height** (`EDIT_PILL_PX` — the drag pill is `h-6` plus
`mb-0.5`). That is nearly a whole list row: the smallest box a widget is ever handed is
**124 × 98**, not 124 × 124, and a layout that only fits at rest overflows the moment the
user starts arranging the board.

**A 1×1 tile is 124–181px square on a phone** — and 300 square at the top of the mobile
band. Every layout decision starts from the measured pixels, never from the token.

**An overrun scrolls, it does not clip.** gridstack's own rule sets the cell to
`overflow-x: hidden; overflow-y: auto` and wins over anything the board's stylesheet
says, so a widget that is too tall grows a scrollbar inside its tile — the wellbeing
strip in the bug report, exactly. That is a rule-1 failure, not a fallback.

### Content rules (project law)

1. **Nothing clips, nothing scrolls-to-read, nothing wraps into a wall** — at any board
   width in the table above, at every size in `allowedSizes`. A scroll container is
   legitimate only for a genuinely unbounded list (to-dos, weather stretches) that
   already shows its top rows in full; never as the way a fixed block of chrome "fits".
2. **Information at a glance beats completeness.** At each size, rank the widget's
   facts and show the top N that fit **whole**. Fewer facts rendered fully beats more
   facts rendered clipped. "How many fit" has one answer, not eleven:

   ```ts
   const n = rowsIn(box, { reserve: myFixedChromeH });
   const shown = facts.slice(0, n);
   ```

   `reserve` is **everything else this body renders** — the add-input, the hero number,
   the donut, the footer, the section label. `box.h` is the WHOLE body, so a widget that
   passes it to a bare `rowsThatFit` budgets its chrome's height twice and re-introduces
   the overflow. Pass your own `rowPx` when a row is not a single line (a
   `TAP_MIN_PX` tap target is 36, not 16), and `gap: 0` for clamped text lines, which
   are one flow with nothing between them. Do not invent a fresh `bh > 200`.

3. **No explanatory copy on a tile.** Sentences that teach what the widget is for, why
   a number matters, or how the feature works do not belong on it. Keep the _datum_
   ("6½h planned of 8h"); cut the _gloss_ ("runs short of the target"). Empty states get
   one short line, not a pitch.
4. **Detail is one tap away, not on the tile.** Anything cut here is reachable by
   opening the widget (`onOpen` → its `detail` component) or its config. A fact with no
   detail surface to fall back to is a missing detail surface, not a reason to cram.
   **Today only `your-day` and `wellbeing` declare a `detail`** in `registry.ts`; the
   other nine (todos, media, tree, weather, motivator, make-room, day-digest, project,
   heatmap) have none, and their tile is the whole widget. So for those, in order:
   escalate the fact to a larger size, or route it into the widget's config surface if
   it is `configurable`, or drop it. Adding a detail component is a deliberate,
   separately-reviewed piece of work — not something to improvise mid-track — so say so
   in your report instead of inventing a tenth bespoke detail shape.
5. **Truncate, don't wrap.** Titles and labels get `truncate` **and** `min-w-0` on the
   flex parent (without the second one the first does nothing). Multi-line text uses
   `line-clamp-*`. A header must never wrap to a second line at 124px.
6. **Fill the box, don't float in it.** A layout that leaves a dead 40% and clips the
   rest is worse than one that scales. Measure the box, pick a layout, let the body grow.
7. **Tap targets stay ≥ 36px** (`TAP_MIN_PX`) on coarse pointers, even in compact
   layouts. If a **secondary** control can't fit at a size, **drop it** — never shrink it
   below that. **A dropped control is not a dropped capability:** it must still exist at
   a larger size, in the detail surface, or in the config. Removing the last path to an
   action at every size a phone can render is a regression, not a simplification — "AI is
   a feature, never a gate" also means a manual path never disappears (a to-do you can no
   longer add on a 2-column board is a bug, however tidy the tile looks).
8. **The primary action survives at every size, and stays visible.** Rule 7 licenses
   dropping _secondary_ controls only. The one thing a widget exists to let you **do**
   is present and discoverable at the smallest tile — a tracker you can't log to at 1×1
   is a broken tracker, not a compact one. Three specific things this forbids:
   - **An invisible tap target.** A bare text row that happens to be clickable is not a
     control. If the action is available, something visibly affords it.
   - **One gesture meaning two things with no visual difference.** A row that logs on a
     manual tracker and opens the detail on a derived one is a coin flip for the user.
   - **A primary action under `TAP_MIN_PX`.** If a tile can't hold the headline datum
     _and_ a real control, the control wins — the datum shrinks, moves, or goes.

   Deciding what the primary action _is_ takes one sentence ("a tracker exists to be
   logged to"). If a widget genuinely can't honour this at its smallest size, say so in
   review with the pixel budget that defeated you — never ship an invisible affordance.

9. **Warm and calm, still.** No guilt, no urgency, no streak pressure. Cutting copy must
   not leave the remainder clinical.

### The tier ladder

Layout is driven by the **measured box**, never the size token alone: the same `tile`
token is 124px on a 320 phone and 181px on a tablet. `contentTier(w, h)` /
`contentBox(w, h)` (`@pendi/widget-sdk`, re-exported from `@pendi/widgets`) is the one
calibration — don't re-invent per-widget magic numbers like `cw < 150`.

- **`nano`** (< 100 × 80) — smaller than any real board cell. One glyph.
- **`micro`** (< 224 square) — the real phone/desktop 1×1. **One headline fact**; the
  header is suppressed automatically.
- **`strip`** (≥ 224 wide, < 224 tall) — a single grid row. One horizontal row of facts.
- **`rail`** (< 224 wide, ≥ 224 tall) — a lean vertical stack of single-line rows.
- **`card`** (≥ 224 both) — the balanced 2×2. The standard view.
- **`rich`** (≥ 432 long side, ≥ 280 short side, **and long < 1.8 × short**) —
  panel/tower/canvas. Extras.

224 is the line between one cell and two: every measured 1-span is ≤ 181 (a 1920px
desktop reaches 217), the smallest 2-span is 264 — 238 once the edit pill takes its
26px. `rich` splits the real gap: the largest box that must stay `card` is the
320-phone tower at 264 × 404, the smallest that must reach `rich` is the 360-phone tower
at 304 × 464.

**`rich` also has an aspect ceiling** (`RICH_MAX_ASPECT`), because "the fullest view,
with extras" needs vertical room a banner does not have. Without it the 744-board 2×1 —
616 × 300, which clears both minimums — would paint the panel layout inside a 2:1 strip,
and so would every `wide`/`banner` widget at the top of the mobile band. The ceiling is
**1.8, not 2**: 2 would put the boundary inside the 26px the edit pill takes, so a
744-board `tall` would read `card` at rest (2.05) and `rich` while the user arranged the
board (1.97) — a shrinking box promoted to the biggest layout. The safe window is
(1.67, 1.96), bounded by the longest real panel and the shortest real 1×2; 1.8 sits in it
with ~8% clearance each side. `sizes.test.ts` pins the window, not just the number.

The price is one deliberate non-monotone edge: at a fixed short side, a growing long side
eventually demotes `rich` → `card` (464 × 304 is `rich`, 900 × 304 is `card`). That is
the intended reading — a 3:1 box is a banner however long it gets — and the test proves
no shipped board can reach it, at any span, in either mode, at any mobile board width
from 240 to 632.

**Ask the ladder about layout, never about an axis.** `rail` outranks `strip` (it can
stack rows) but it is the _narrowest_ box on the board, so `tierAtLeast(tier, 'strip')`
says "yes, there's width" inside 124px. Compare tiers with `tierAtLeast(tier, 'card')`
rather than by hand, and put every shape question to the BOX:

- **`box.wide` / `box.tall`** — "have I two grid cells across / down?" (`isWide(tier)` /
  `isTall(tier)` for a bare tier).
- **`box.aspect`, `box.landscape`, `box.portrait`** — "side by side, or stacked?"
  `landscape` is ≥ `ASPECT_LANDSCAPE` (1.4, i.e. 7:5) wider than tall, `portrait` is its
  reciprocal, and **both false means balanced** — a real answer, not a gap. One exported
  threshold, so nobody adds a twelfth: weather and your-day branched on `cw / ch > 1.9`,
  todos on `> 1.6`, wellbeing on `bw − donutPx > 150`, and the ladder answered none of
  them because `card` and `rich` each cover both orientations.

Pre-measure (`cw === 0`) falls back to `micro`, so a first paint can never be the frame
that overflows. When the token is known pass **`fallbackTierOf(size)`** — the token's
shape capped at `card`. Not `shapeOf(size)`: `shapeOf('tower')` is `rich`, and a tower is
placeable on a 2-column phone where it is really a 264 × 404 `card`, so the raw shape
paints the fullest layout inside the narrowest two-cell box on the board. `sizes.test.ts`
proves the capped fallback is never above the measured tier, on every board and token, in
view **and** edit mode.

### The shared frame

`@pendi/widgets`' `widget-shell.svelte` owns all of this: the measurement, tier-scaled
padding, a single-line header that suppresses itself at micro/nano (and drops its icon and
chevron on a narrow rail), and a body that fills. It paints no background of its own, so an
adopting widget sits pixel-identical beside one that hasn't adopted it yet. Opt-in — use
it wherever it removes code.

**It measures TWO boxes, and the difference matters.** The `ContentBox` it hands the body
carries the **body's** pixels (`w`/`h`/`aspect` — inside the border and padding, below the
header, so `box.h` goes straight to `rowsIn`) but the **cell's** tier and axis flags. The
ladder is calibrated against `n × cell − 2 × margin`; a tier derived from a body that has
already lost a border, two paddings and a header reads a whole tier or two low — a
320-phone `tall` came out `nano` and a desktop `panel` never reached `rich`, so a widget
obeying the documented ladder rendered one number inside a 98 × 356 box. `sizes.test.ts`
reconstructs the shell's chrome from its own exported constants (`shell-metrics.ts`) and
asserts the tier it hands `children` is the cell's, on every board and token, in both
modes.

**Who is the button.** `role="button"` around an interactive descendant is invalid ARIA,
and its keydown handler swallows the descendant's, because keydown bubbles — Enter on a
header control used to open the tile instead of pressing the control. WCAG 2.2 AA is a
floor (PRODUCT.md), so the shell decides structurally. Two decisions, kept apart:

- **The pointer target is always the whole tile.** A press anywhere in the frame that did
  not land on a control opens the widget, at every size. A header line is 16–20px and
  rule 7's floor is 36 — a tile whose only opener is that line is a 334 × 159 tap target
  reduced to 306 × 17 with the rest dead.
- **The ROLE moves, and only when a control is really there.** No control inside (no
  `action` rendered, or no header to render one in at micro/nano): the FRAME is the
  button — `role="button" tabindex="0"`, Enter and Space. An action renders: the frame
  keeps only its click and the **header** becomes a real `<button>` (icon + title +
  chevron), stretched to the header's full height and held to `TAP_MIN_PX` on a coarse
  pointer. The action is its SIBLING, so Tab reaches both and neither swallows the other.

**"Renders" means `actionFrom`, not `{#if}`.** A Svelte snippet prop is truthy whatever
its body emits, so the shell cannot see that your action dropped itself — it would take
`role="button"` off the tile to make room for nothing. Declare the gate
(`actionFrom="card"`) and let the shell apply it; `shellOpener`/`shellActionShows`
(`shell-metrics.ts`) are that decision as one testable table, and `shell-metrics.test.ts`
pins it.

Either way the opener is a real button and `onActivate` is keyboard-reachable, and pointer
and keyboard agree: **both** ignore an event that a control inside the tile owns (the
click checks `closest()` for a control, the keydown checks the event started on the frame
itself), so a checkbox in the BODY is pressed and the tile does not open, with a mouse
exactly as with Enter. A body with its own controls should still put the opener in
`action`, because the ARIA nesting is what is wrong, not just the key handling.

### A worked example: the to-do plate

`todos.widget.svelte` is the ladder applied end to end, and the tile to read before
writing a new one. It renders ONE list at every size and picks how much layout off
`box.tier`, with `box.wide` / `box.landscape` for the shape questions the ladder does not
answer:

- **`micro`** — the top of the LIST, plus a count line and the add control. What a plate
  is opened for is what is ON it, not how many: 106px of body (a 320 phone) holds two
  titles whole, 141px holds four. The shell suppresses its header here, so the count moves
  to the foot line, where it names the tile as well as counting it.
- **`strip`** — header plus as many single-line rows as fit, with the add control moved to
  a full-height column on the RIGHT. A landscape box has width to spare and 40px of height
  it very much does not: 264 × 124 takes four rows that way instead of two.
- **`rail`** — the same rows, now TAPPABLE wherever a `TAP_MIN_PX` checkbox still leaves a
  title worth reading, plus a full-width add button under them. The header cannot hold the
  add control here: a 98px body minus a 36px button leaves 56px of title (rule 7 — a
  control that does not fit MOVES, it does not disappear). A single-cell-wide row has no
  width for a subline, so it spends its height on a two- or three-line TITLE and its
  trailing 6px on the urgency mark: 83px of title is nine characters on one line and
  twenty on two.
- **`card`** — done to-dos join the list, each row gains its own menu (edit / focus /
  delete) and a chip, "+N more" says what did not fit, and the add and focus controls move
  into the shell header (16px there against 40px for a bottom bar), joined by a clear-done
  control wherever there is something finished to clear. Below `card` a done to-do gives
  way to an OPEN one and to nothing else: a plate with nothing open still lists what was
  finished, because the alternative is the widget showing six items at `card` and an
  empty-plate invitation one size down.
- **`rich`** — the same, with each row grown to carry its second line (the first two
  minutes, the next subtask) and the day's focus sessions in the foot.

**Past its deadline outranks the number the user gave it**, and keeps its 6px bar at every
size — including `card` and up, where the chips otherwise take the mark's slot. A P2 three
days late is more pressing than a P1 due next week, and on a tile that fits three rows the
ordering is the difference between seeing it and not. The BAR rather than red words is the
channel because `--destructive` as text measures 3.76 on a dusk card and 4.43 on a dawn
one, under WCAG 2.2 SC 1.4.3's 4.5 for the sizes a row sets; as a graphical object the same
colour needs 3:1 and clears it on every theme.

**Rows GROW to fill the leftover rather than leaving a dead 40%** (rule 6). A row's height
is `list ÷ rows shown`, clamped between the tier's floor and a ceiling past which a row is
only padding — and what a row RENDERS follows its height, TITLE FIRST: the title takes the
line boxes it NEEDS before a subline gets one, because the title names the task and a
subline is context about a task already identified. "Needs" is MEASURED, in the face and
at the width the row really has; a pass that books every line box that FITS reserves three
of them for a one-line title and leaves the sublines nothing.

**Past the ceiling the remainder is not left between the last row and the foot.** The list
ends where its rows end, and what neither the rows nor the foot can spend goes to the add
control, which grows into it as a drop zone — on a 300 × 932 column six capped rows leave
120px, which is a dead band as a gap and an invitation as a target. A plate always has
room for one more.

Four measured thresholds hold the rest of it up, and each is protecting something:

| constant                       | value            | what it protects                                                                                                                                                                            |
| ------------------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ROW_MAX_TAP` / `ROW_MAX_INFO` | 120 / 88         | Past these a row stops being a row: ~60px of air reads as unrelated bands. A tappable row may go further because past `ROW_SURFACE_PX` it wears a surface and reads as a card.              |
| `TITLE_MIN_PX`                 | `2 × TAP_MIN_PX` | The narrowest title still worth putting beside a checkbox — a row that keeps the control and prints "Send th…" has kept neither. Puts a 320-phone rail (58px of title) on the mark instead. |
| `SUB_MIN_PX`                   | `3 × TAP_MIN_PX` | The narrowest a row's SECOND line may be and still say a sentence. Two tap targets is not enough: it admits 77px at a 390 rail and 97px at a 430 column, each printing a fragment.          |
| `ROW_SURFACE_PX`               | 52               | Where a row grows `bg-muted/30` + `px-2` and a list of lines becomes a list of cards. Deliberately NOT the title's second-line threshold: at a 390 rail the rows are 46px and words win.    |

### The gallery harness

`pnpm --filter @pendi/widgets dev` serves a gallery at `/` that renders **every widget
at every size** inside boxes sized to the table above, wearing the production cell's own
chrome (`overflow-x: hidden; overflow-y: auto`, plus the edit-mode drag pill), so an
overrun scrolls there exactly as it does in the app. It carries a device switcher
(320 / 360 / 390 / 430 / **744** / tablet / desktop), theme and **font** switchers (the
app font axis — Atkinson and OpenDyslexic are materially wider than Inter, and "it fits"
is only a claim about the face it was measured in), and **board-state** toggles (empty
day, loading, past day, 24-hour, edit mode, and Showcase/Tree configured — those two have
two first-class layouts and the fixture resolves both) so the sparsest board — the one
right after onboarding — is reviewable.

It measures **both** ways a tile fails, because rule 1 and rule 6 are equally binding and
an overflow probe is blind to the second. A cell is outlined **red when content is
clipped**, **amber when it scrolls**, and **dashed blue when it underfills** — its content
reaching under 55% of the cell, the "dead 40%" failure. The probe waits for
`document.fonts.ready` and two frames, re-runs from a Mutation/Resize observer, and prints
`scanned N cells · X clipped · Y scrolls · Z underfilled · <time>` in the header, so a
screenshot always says whether it had actually scanned. Every control is a URL param too
(`?widget=todos&device=744&editing=1`). Dev-only — `src/routes` is outside the package's
published `files`.

The reference `WidgetShell` block at the top is the worked example to copy: its list
length comes from `rowsIn(box, { reserve })`, never from a tier flag, and both branches
let their content own the height instead of pinning a lump to one edge. It is audited on
the same bar as a real widget (`--widget __shell`).

### The audit script

```
node scripts/widget-audit.mjs --widget <id> [--out <dir>] [--widths 320,360,390,430,744,tablet,desktop]
```

Boots the gallery itself on an ephemeral port (so several agents can run it at once),
drives it in headless chromium, and for every (widget × width × size) writes a PNG and
reports every violation as a table, exiting non-zero while any remain. `--widget` omitted
audits everything. Also `--editing`, `--empty`, `--theme`, `--font`, `--unconfigured`.

It calls the **gallery's own probe** through a bridge on `window` rather than
re-implementing one — a script that disagreed with the page it screenshots would make both
worthless. Playwright comes from `apps/pendi/web`'s existing devDependency; if the browser
binary is missing it prints the exact `playwright install chromium` command rather than
failing obscurely.

**`fill` cannot see a void, so read `band` too.** `fill` is the union bounding box of the
painted leaves over the cell's area, which any two edge-pinned groups saturate by
construction: a `justify-between` stack scores 100% around a hole you could park a second
widget in, and `justify-between` over two `shrink-0` groups is the most natural way there
is to write a tile. So the probe also reports `band` — the tallest ink-free horizontal
strip as a fraction of cell height. Rule 3's "dead 40%" is the bar, and it applies whether
the void sits at an edge (which `fill` catches) or down the middle (which it cannot).
`band` is **reported, not enforced**: it landed mid-wave, and failing work on a criterion
it was never given would be its own kind of unfair. Treat anything over 40% as real.

## Scrolling (themed scroller + edge fades)

Scroll chrome is part of the theme, not the OS's. Both halves live in `@pendi/ui`'s
`app.css` and apply app-wide; never restyle either per surface.

- **One themed scrollbar, everywhere, by inheritance.** The base layer sets every
  scroller thin (`scrollbar-width` on `*`) with a faint foreground-tinted thumb on a
  transparent track (`scrollbar-color` on `html`, inherited), so the bar reads as part
  of the surface — warm on Dawn/Dusk — instead of the chunky OS grey. WebKit
  pseudo-element rules cover the Tauri WKWebView shells; the `contrast` theme raises
  thumb contrast (a faint tint is coziness that theme explicitly trades away). New code
  needs **no class** — do not add per-element scrollbar styling, and never reintroduce a
  `scrollbar-subtle`-style alias; the global rule IS the scrollbar.
- **Hiding the bar is reserved for compact rails.** Only decorative horizontal strips
  (chip rails, poster shelves, story rings, mini-bar charts) may hide it
  (`[scrollbar-width:none] [&::-webkit-scrollbar]:hidden`) — and a rail that hides its
  bar MUST carry `scroll-fade-x`, because the fade then becomes the only "there's more
  this way" affordance.
- **Overflowing content dissolves at the parent's edges; it never hard-clips.** Any
  region that scrolls inside the page gets the eased mask utilities: `scroll-fade-x`
  for rails/strips, `scroll-fade-y` for capped vertical lists (pickers, chat threads,
  bounded editors), `scroll-fade-r` when the start edge is anchored content that must
  stay legible at rest (a Gantt's label column, a right-anchored chart). Tune depth per
  region with `[--scroll-fade:8px…2rem]` (small for dense lists, larger for airy
  rails); cancel with `sm:scroll-fade-none` at a breakpoint where the region stops
  scrolling (a strip that becomes a grid).
- **The fade tracks the scroll; an edge with nothing behind it stays whole.** A rail at
  rest keeps its first chip's border, a thread at the top keeps the first message's
  crown, and a region that does not overflow wears no mask at all — the utilities do
  this themselves, so a region needs no per-site wiring. `scroll-fade-static` opts back
  out, for a box that is CLIPPED rather than scrolled (a scene panning under a
  transform), where both edges are cuts the whole time and the fade is a scrim over
  them.
- **Masks go on the inner scroller, never on the surface that owns the background.**
  A mask makes the element itself translucent at the edges — applied to a sheet, a
  sticky header, or any `bg-*`-carrying container it lets the page bleed through.
  Structure as: opaque wrapper holds the background, inner child scrolls and fades
  (see the reader's scope-chip row).
- **Viewport edges use scrims, not masks.** For page-level scroll on mobile/native,
  `edge-scrim-t`/`edge-scrim-b` overlay the safe-area insets so content fades into the
  surface under the status bar / home indicator instead of bleeding through them.

## Calendar & scheduling

Time is core, so we own the calendar rather than embedding a heavy third-party widget —
the same approach as the sibling project hazyquill.

- **Date engine**: [`@internationalized/date`](https://github.com/adobe/react-spectrum/tree/main/packages/%40internationalized/date)
  for all calendar math (timezone-aware, locale-aware, DST-safe). Never raw `Date`
  arithmetic for user-facing scheduling.
- **Primitives**: shadcn-svelte **Calendar** / **RangeCalendar** (which wrap bits-ui +
  `@internationalized/date`) for month pickers and range selection.
- **Composed views** live in `@pendi/ui` as presentational components driven by props
  (the apps wire data): a **month grid** (`day-plan-calendar.svelte`, modeled on
  hazyquill's `schedule-calendar`) showing blocks per day with the energy/kind color
  language, and a **day timeline** for the focused day. Keep them data-agnostic so
  hosted, self-hosted, BYOK, and on-device clients all reuse them. _Realized as
  `day-timeline.svelte` (the top→bottom day) + `energy-curve.svelte` (a bespoke vertical
  SVG of the predicted energy, aligned to the same time axis)._
- Month grid conventions: week starts Monday, today gets a soft `ring-primary` (never a
  loud fill), block chips are truncated with the kind's tint, a legend explains the
  colors. Past/missed blocks are muted, not alarming.

## Forms (every mutating surface)

AI is a feature, never a gate (PRODUCT.md principle 7): anything the
assistant can do has a manual form doing the same thing with the same
fields. Forms are first-class UI, not an afterthought —

- **Structured and complete**: a form exposes every field its LLM tool
  accepts (the tool and the form share one request type), with sensible
  defaults prefilled so the quick path is "open → glance → save".
- **Presets prefill, never commit**: tapping a suggestion/preset opens the
  form filled in, editable before save — and the created thing stays
  editable after (catalog data goes stale; the user's correction wins).
- **Warm labels over enum dumps**: selects speak Pendi ("Deep focus — the
  mind at work", "With people"), never raw `activityType` values.
- **Nature tags everywhere time is declared**: events, hobbies,
  commitments, pursuits all offer the same four-chip row (for me / with
  people / an obligation / leisure).
- **Reality is one tap away**: done / didn't-happen / skip-today live on
  the event itself; logging actuals never requires the assistant.

## Components

shadcn-svelte vocabulary, consistent across the app. Add via the CLI
(`pnpm --filter @pendi/ui add <component>`); don't hand-roll what shadcn covers. Every
interactive element ships default/hover/focus/active/disabled/loading states. Forms use
superforms + zod + formsnap with inline `Form.FieldErrors`. Create-actions use Dialogs;
destructive actions use AlertDialog. Toasts via sonner, warm and brief. Empty states
invite; they don't apologize. Icons: lucide, one weight.

## Motion

150–250ms, ease-out (quart/expo). Motion conveys state (a block settling into place,
the nav pill's hide/show, a gentle check on completion), never decoration. No page-load
choreography. Honor `prefers-reduced-motion` (everything degrades to static).

## Persistence

A single client-side prefs store (`localStorage`, key `pendi_prefs`) holds
`{ theme, accent, density, … }`, applied to `<html>` data-attributes as early as
possible (inline head script) to avoid a flash of the wrong theme. No account required;
choices carry over when someone signs up, and (future) optionally sync to the account
for cross-device once a backend prefs field exists.
