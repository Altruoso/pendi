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

### Token architecture (two independent axes)

shadcn tokens drive everything (`--background --foreground --card --popover --muted
--secondary --accent --border --input --ring --primary --destructive` …). Two
orthogonal axes on `<html>` so users mix freely:

1. **Theme preset** → neutral/surface tokens. `data-theme="dawn|dusk|light|dark"`.
   Dark-family themes also carry the `dark` class so Tailwind `dark:` variants work.
2. **Accent preset** → `--primary`, `--primary-foreground`, `--ring` only.
   `data-accent="clementine|sage|terracotta|sky|lavender|honey|slate"`. Any accent
   works on any theme; we verify AA for every pairing.

CSS lives in `packages/ts/ui/src/lib/app.css` as `:root[data-theme="x"] { … }` and
`:root[data-accent="y"] { --primary: … }` blocks, plus the Tailwind v4 `@theme inline`
mapping. The app root layout sets the attributes from the prefs store before content
renders (inline head script) to avoid a flash of the wrong theme.

### Theme presets (neutral/surface tokens)

| Preset                   | Surface                              | Ink (fg)                              | Feel           |
| ------------------------ | ------------------------------------ | ------------------------------------- | -------------- |
| **Dawn** (light default) | `oklch(0.965 0.012 75)` warm linen   | `oklch(0.30 0.02 60)` soft ink        | sunlit morning |
| **Dusk** (dark default)  | `oklch(0.24 0.012 70)` warm charcoal | `oklch(0.90 0.013 80)` warm off-white | calm evening   |
| Light                    | slate (shadcn light)                 | slate 950                             | clean, neutral |
| Dark                     | slate (shadcn dark)                  | slate 50                              | modern night   |

card/popover sit ~+0.015 L above surface; border/input are the surface hue at low
chroma; muted is surface −0.035 L. Keep chroma low (≤0.02) on neutrals so warmth reads
as comfort, not tint. Radius is generous (`--radius: 0.75rem`) — soft, friendly edges.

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
