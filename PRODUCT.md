# Product

## Register

product

## Users

One person at the center, sometimes with the people they share life with.

- **The planner** — someone trying to live a fuller, healthier, more intentional day. They don't want another taskmaster; they want a companion that understands their energy and rhythms and helps them shape a day worth living. They plan in the morning over coffee, glance through the day, and reflect at night. They may run Pendi entirely solo — bring-your-own-key or fully on-device — and never create an account.
- **The circle** — a friend group, partners, or family who plan some of life together. They share availability, co-plan blocks, and gently keep each other accountable, on the company-hosted backend or one they self-host together. Collaboration is opt-in and never the price of entry.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the connectivity modes that serve both.

## Product Purpose

Pendi helps a person build a day tuned to them — one that balances work, rest, movement, connection, and the things that actually matter to them. It learns energy and rhythm and proposes a day, then gets out of the way while they live it. Success is when someone closes the app and goes and has a good day, and comes back because Pendi felt like it was on their side — not because a streak guilted them into it.

It is a wellbeing companion that happens to be excellent at scheduling, not a productivity tool that bolts on wellness.

## Brand Personality

Warm, calm, and quietly capable. The feeling of a sunlit kitchen table, a good notebook, and a friend who believes in you. Encouraging without being saccharine; professional without being cold. It speaks plainly and kindly, celebrates small wins, and never nags, shames, or manufactures urgency. Confident enough to suggest less. A companion, not a coach with a whistle.

## Anti-references

- **Gamified productivity casinos** — streak counters, coins, guilt-trip notifications, red badges, "you broke your streak." Pressure dressed up as motivation. We reject all of it.
- **Hustle-culture / grindset** apps — optimization for its own sake, 4am-club aesthetics, productivity-as-worth.
- **Cold enterprise calendars** — dense grids, corporate blue, every pixel a meeting. Capable but joyless.
- **Generic SaaS dashboards** — stat-card grids, gradient hero metrics, KPI worship.
- **"AI-made" sameness** — purple gradients, glassmorphism for its own sake, chrome that shows off instead of serving.

## Design Principles

1. **The day is the protagonist.** The plan — the actual shape of someone's day — gets the focus and the space. Chrome recedes. Every element earns its pixels or it's removed.
2. **Tuned to the person, gentle by default.** Pendi proposes; the person decides. Suggestions are soft, reversible, and reflect the user's stated energy and rhythm. Never prescriptive, never pushy.
3. **Encourage, never pressure.** Progress is shown with warmth, not scorekeeping. No streaks-as-leverage, no guilt, no manufactured urgency. Missing a block is a normal part of a human day.
4. **Calm and uncluttered.** Spacious, warm, legible. Power arrives progressively, not as a wall of controls. Nothing renders that has nothing to do.
5. **Comfort without an account.** Themes, density, and preferences work fully logged-out, persist in the browser/device, and carry over if someone signs up. You shouldn't need an account — or a connection — to make Pendi feel like home.
6. **Holistic, not just productive.** Rest, movement, meals, and connection are first-class kinds of time, visually as legitimate as work. A good day is balanced, not maximally packed.
7. **AI is a feature, never a gate.** Every capability has sensible defaults and a manual form path; the LLM is an optional accelerator that fills the same forms faster — talking to it is never the only way to do something. Prefilled data (exam catalogs, suggestions, classifications) only ever prefills an editable form; the user's edit wins and stays editable later. The product must be complete and useful with zero AI keys configured.

   _Carve-out — Pendi's system bio._ Pendi keeps its own evolving _understanding_ of the user (a narrative + notes it authors from conversation, shown in Life › You as "Pendi's read on you"). This is the one capability with no manual "fill it in" form, because the user is not its author — it is Pendi personalizing itself. That is not a gated user capability: the user loses no feature (every line stays visible and fully editable/deletable, which is how "the user's edit wins" is honoured here), and the structured fields Pendi offers to fill from that conversation — wake/sleep, meals, social battery, focus style — all keep their manual forms. It is also the single chat mutation exempt from the pre-commit confirm gate, because it changes no plan and no canonical field.

## Accessibility & Inclusion

Target WCAG 2.2 AA as a floor.

- Full keyboard operability, semantic landmarks, AA contrast on every theme/accent pairing we ship. **Partly aspiration, and the split is worth knowing.** The accent as a FILL is now AA on all 14 accent × family pairings (it was 7 of 14 short, the default at 2.93:1), and a derived `-mark` family clears the 3:1 graphical floor on all 49 theme × accent pairings and all 77 theme × hue pairings across the eleven hues of the colour language — six kinds, two lenses, three energy levels. Still short, and tracked: **raw `--primary` and raw colour-language hues drawn as marks** remain 2.00–2.72:1 on the default pairing wherever a surface has not been moved onto its `-mark` — done throughout `@pendi/ui` (`DESIGN.md` lists the exemptions exhaustively), and in `@pendi/app-core` done for the colour-language hues (a test there sweeps for the raw hue on a mark and holds it), still open for raw `--primary`, which that package draws at 132 `text-primary` and 114 `bg-primary` sites that each need a mark-or-fill judgement; **small accent text** owes 4.5:1 and no member of the mark family reaches it, measuring 2.28–2.72 depending on the tint beneath it; and **`--ring`** is unmeasured, at 1.73:1 on Dawn × Clementine. See DESIGN.md § "Accent presets" for the figures and the exact wiring.
- **Visible focus is an aspiration for the accent ring specifically.** `--ring` is the accent at ~0.55 alpha, and the `ring-ring/50` idiom composites it further; against Dawn's paper that measures 1.30:1. Focus is always _present_ and keyboard-operable, but the indicator does not yet meet WCAG 2.2's 3:1 non-text bar on every pairing.
- Respect `prefers-reduced-motion` and `prefers-color-scheme` (first visit only, until a preference is saved).
- Calendar and time controls are operable by keyboard and screen reader (built on `@internationalized/date` + bits-ui, which carry the a11y semantics).
- Warm themes never trade contrast for coziness; we verify legibility, not just vibe.
