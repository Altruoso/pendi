# Track D — relocations

Prose lifted out of `packages/ts/widgets/`, `packages/ts/ui/` and
`packages/ts/widget-sdk/` during the comment sweep. Each block names its target
document and section and is written as the paragraphs to fold in. Track D did not
edit `DESIGN.md` or anything under `docs/` itself.

## ⚠️ Block 1 is a HARD DEPENDENCY, not a nice-to-have

Three source files now cite **`DESIGN.md` §"How a widget spends its vertical
surplus"** by name, and that section does not exist until block 1 below is folded
in. If block 1 is dropped, those three pointers become dangling and must be
removed in the same change:

- `packages/ts/widgets/src/lib/impl/project/project.widget.svelte` (module header,
  and the three-groups comment on the body's outer `<div>`)
- `packages/ts/widgets/src/lib/impl/day-digest/day-digest.widget.svelte` (module
  header)
- `packages/ts/widgets/src/lib/impl/wellbeing/wellbeing.widget.svelte` (module
  header)

Every OTHER doc pointer in the territory resolves against the tree as it stands.
That was checked rather than asserted, and it is worth re-checking after the fold:
flatten wrapped comment lines, extract every `§"…"` pointer under
`packages/ts/{widgets,ui,widget-sdk}/src`, and resolve each against the real
`^#+ ` headings of `DESIGN.md` and every file in `docs/`. Note that a pointer's
quoted name often WRAPS across comment lines, so a plain single-line grep
under-reports — it finds 1 of the 4 sites listed above.

Current result: **40 pointers resolve; the only 3 unresolved are the files above.**
After block 1 lands it should be 43 and 0.

Blocks 2–5 are additive: nothing in the code depends on them landing.

---

## 1. `DESIGN.md` — NEW subsection under "## Widgets (the home board)"

Place it immediately after `### The tier ladder` and before `### The shared frame`,
so `### A worked example: the to-do plate` still closes the run. THREE widgets —
`project.widget.svelte`, `wellbeing.widget.svelte` and `day-digest.widget.svelte` —
had each written their own copy of this argument in their headers, in different
words, which is what makes it a document rather than a comment.

**After folding, re-run `pnpm --filter @pendi/ui test`.** `design-figures.test.ts`
parses DESIGN.md BY ANCHOR (`section(label, from, to)` matches literal opening and
closing phrases in the flattened document), so any edit to DESIGN.md can break it.
Its anchors all live in the Theme / colour half of the document and none of them
span the Widgets sections, so inserting here should be safe — but that is a
prediction, and the suite is how it gets checked. It was green (699/699) with this
section absent.

### How a widget spends its vertical surplus

A board box is nearly always taller than one widget's worth of facts, and where the
leftover height goes is a design decision, not a leftover. Rule 6 says fill the box;
it does not say _how_, and there are three wrong answers that all pass a naive fill
probe.

**Stretching one element** gives a 616 × 932 tower a single tinted rectangle 642px
tall around one line of text. **Anchoring two groups to the two edges**
(`justify-between` over `shrink-0` blocks) replaces that with a 600px hole — and
scores perfectly on any probe that measures the bounding box of the leaves, because
two edge-pinned lumps span it exactly. **Spreading flat children with
`justify-between`** fixes the hole and dissolves the composition instead: the
residual goes to every leaf equally, so a heading sits as far from its own list as
two unrelated facts sit from each other, which is the opposite of what § Layout asks
for.

So spend it in this order:

1. **Buy information with it first.** Gate the extra row, the second line, the queue
   on the room that is really there (`rowsIn`), never on the size token or a width
   flag. A 159 × 509 column has the height for the road ahead; a token-gated widget
   refuses it for being one cell wide.
2. **Buy bigger words with what is left.** One type ramp for the whole composition,
   and the rung chosen BY FITTING — the largest at which everything still fits whole,
   on **both** axes. Content is decided at the tier's own rung and held fixed, so
   growing the type can never cost a fact. Growth may buy bigger words; it may not
   buy them by cutting the datum, or a taller box at the same width shows _less_.
   Truncation a rung already has at its floor is rule 5 working as designed and never
   vetoes growth; truncation that growth CREATES is forbidden.
3. **Divide the air by the ROW, not into holes.** Every row and every gutter takes an
   equal `flex-grow` share of what is really left, so CSS divides the true remainder
   rather than a number the component predicted. A row's own share lands half above
   and half below its text, so a group boundary comes out at almost exactly twice an
   intra-group gap — the ratio § Layout asks for, arrived at rather than asserted.
   Weight the shares where two kinds of gap have to stay distinguishable (a gap
   between blocks larger than a gap between two rows of one block), and cap a single
   gap where past some width it stops reading as spacing and starts reading as the
   hole it was meant to remove. Whatever a cap refuses is centred around the whole
   stack, where it is margin, never pooled into one void inside the layout.

Two things never take the surplus. **A letterboxing SVG** — a ring, a donut — is the
same circle inside more air, which measures as filled (a probe takes an `<svg>`'s own
box as ink) and looks exactly as empty; cap it at square and spend the rest on the
rows. **A second column with a different number of rows in it** — an equal share
there is a different pitch, and two columns beating at two tempos is worse than one
centred block.

---

## 2. `DESIGN.md` — "### The tier ladder", append to the closing paragraph

One sentence, so the ladder's own doc says where the code now lives:

> The ladder itself is `@pendi/widget-sdk`'s `sizes.ts`, which carries the rule and
> cites this section rather than restating the table above.

---

## 3. `docs/COMPARISONS.md` — "## Two axes, and a percentage is never printed"

Append after the existing "**Fraction mode is all-or-nothing, and value mode is the
fallback.**" paragraph. This is `resolveAxis`'s argument, which the code now states
in four lines and points here for.

**The band's stamp chooses the axis and the series can only VETO it.** A renderer
resolving the axis conjoins the server's stamp with its own check that every DRAWABLE
member holds a usable goal; it can turn a fraction band into a value chart and never
the reverse. That asymmetry is what makes disagreeing with the server safe in exactly
one direction — vetoing a band the server stamped `fraction` costs nothing, while
promoting one the server did not would paint a value-space band's numbers as
normalised heights.

**A member with nothing to draw is not part of that vote.** Somebody whose bound
tracker was deleted has no days in the window, so counting them would let one deletion
hold an entire group on the raw axis forever — and there is nothing to gain for it,
because a member with no line cannot be mis-positioned by a goal they may not have.

**"Nobody drawable" resolves to `value`, and that is a decision rather than a
fallout.** Fraction mode is each contributor's days divided by their own goal, a
normalisation that did not and could not happen over an empty set, and the stamp's one
renderer-visible consequence would be a 1.0 "finished day" line with no finished day
under it.

**The two gates count different sets, and that is a live path rather than a defensive
one.** The API asks whether a member's bound TRACKER still exists; a renderer asks
whether they have DAYS. Days require a tracker that exists and could be read, so the
renderer's set is a SUBSET of the server's — which is what keeps the disagreement
one-directional. The two come apart on an entirely ordinary payload: everybody's
tracker live and carrying a goal, and nobody having logged inside the window. The
server stamps `fraction` on that quite correctly, and the chart still has nothing to
draw and reads `value`. Neither side is at fault: with no line on the plot the two
axes are indistinguishable, the band is undrawable in fraction mode anyway, and
`value` is the reading that declines to label a goal line on a chart where nobody has
a day.

---

## 4. `docs/COMPARISONS.md` — "## Two axes, and a percentage is never printed"

A second, shorter paragraph for the same section — the composition trap `resolveAxis`
now warns about in two lines at the point of the bite.

**The shared `target` is value-space only, and fraction mode must ignore it — including
inside the expression that computes the axis top.** This is the single most likely
composition bug in the feature: a fraction band whose `axisMax` is 1.25 meeting a raw
`target` of 12 takes the `max` of the two and returns an axis ten times too tall, on
which every member's finished day is drawn as a stub. In fraction space the floor is
`GOAL_HEADROOM_SCALE`, there is nothing raw to clear, and the resolved `target` is
null so no renderer can draw the line either.

---

## 5. `DESIGN.md` — "### Accent presets (`--primary`)" or the energy/kind colour
section, wherever the palette's own guarantees sit best

`comparison-palette.ts` kept the operative rules (no accent token; the hue-separation
contract on slot ORDER) and shed the measurement essay. The measured figures below are
not in DESIGN.md today; the ΔE table already there covers the plotted eight, but not
the hue-angle guarantees or the accent collision that picked the palette.

**No accent token may join `COMPARISON_PALETTE`.** `--chart-1` resolves to
`var(--primary)`, which follows `data-accent` — a free user choice — so a palette
containing it has no fixed hue at all. The collisions are exact rather than
theoretical: four of the seven accents share a hue angle with a `--kind-*` token (Sky
with `--kind-work` at 235°, Sage with `--kind-movement` at 150°, Lavender with
`--kind-rest` at 300°, and Clementine — the DEFAULT accent — with `--kind-break` at
55°). On Dawn and Light, Sky is `oklch(0.62 0.11 235)` and so is `--kind-work`: the
same three numbers, one colour. The dark families are no better, and for the opposite
reason to the obvious one — Sky's ~0.08 dark lift moves it to `--kind-work`'s own
lightness at `--kind-work`'s own hue, leaving the pair 0.0095 apart in OKLab on `dusk`
and `dark` and 0.0288 on `umber`, all three inside the 0.03 floor. Only `contrast` and
`sand` genuinely separate them (ΔE 0.142 and 0.101). So on five of seven themes a Sky
user comparing with a single friend — the most ordinary configuration the feature has
— would draw two lines in one colour.

**Slot ORDER is part of the contract.** Across every theme block, consecutive slots
stay at least 75° apart in hue (the tightest is `sand`'s connection 15° → rest 300°)
and the first four at least 80° apart pairwise (`sand`'s work 240° ↔ movement 160°),
which covers the common two- and three-member comparison. Past that the spread
necessarily tightens: eight hues over a 360° wheel average 45°, and by the eighth slot
the closest pair (`--leisure` 330° and `--kind-rest` 300°) is about 30° apart. Past
the eighth member the colours repeat, which is survivable only because the legend names
every member beside their swatch and an off-scale rail carries its own label.

**The palette names the `-mark` members, not the raw hues.** A series line is a
graphical object on the chart's own surface and owes 3:1 there, which the raw hues do
not pay — on Dawn, `--mind` measures 2.49 and `--leisure` 2.74 against the page. A mark
moves lightness only, so every hue-angle separation above survives intact; of the 56
theme × token pairings, 11 are corrected and 45 resolve to the identical colour.
