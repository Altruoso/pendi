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
2. **Accent preset** → `--primary`, `--primary-foreground`, `--ring` only.
   `data-accent="clementine|sage|terracotta|sky|lavender|honey|slate"`. Any accent
   works on any theme; we verify AA for every pairing.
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

`--primary-foreground` is a near-white tuned warm to the accent; `--ring` is the accent
at ~0.55 alpha. On dark themes lift accent L by ~0.08. Every accent must clear AA on its
theme's surface for text/icon use.

## Energy & kinds of time (Pendi's signature color language)

A day in Pendi is made of **blocks**, and blocks carry meaning by color — gently, never
loudly. Two semantic scales, both low-chroma and theme-aware (defined as tokens, e.g.
`--energy-high`, `--kind-rest`):

- **Energy** of a block: `low` (cool, restful), `medium` (neutral-warm), `high` (warm,
  bright). Used as a soft left-edge accent or tint on the block, so the shape of one's
  energy across the day is legible at a glance.
- **Kind of time**, all visually equal in legitimacy (holistic, not work-first):
  Work · Rest · Movement · Meal · Connection · Personal. Each has a calm hue + one
  lucide icon, one weight. Rest and movement are never visually lesser than work.

These are comfort cues, not alarms. No saturated reds for "behind"; a missed block reads
as neutral/past, never as failure.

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
