// The package points its own contrast checker at its own drawing.
//
// This file exists because of a specific failure: `contrastRatio` shipped as an
// export, was never called on anything this package draws, and an unlogged-day
// track went out at **1.05:1** — invisible — on the one theme app.css
// deliberately gives extra separation. A checker nobody points at the output is
// not a check, it is a utility.
//
// So every colour the reference card puts on its own surface is measured here,
// across every appearance a person can actually select, against WCAG 2.2 AA —
// which PRODUCT.md adopts as a floor rather than a target.
//
// Note the scope, because PRODUCT.md's accent sentence is an aspiration and not
// a current fact (DESIGN.md § "Accent presets" carries the measurements): what
// is enforced here is that THIS PACKAGE's drawing clears the floor, which is
// why the card reaches for `t.mark` and not for `--primary`. The app-wide token
// does not clear it yet, on either axis, and no test in this package can make it.
//
// A future card that reaches for a token without asking what it measures against
// the paper will trip these the moment it is added to the sweep below.

import {
  type AppearanceAccent,
  AppearanceAccent as Accents,
  type AppearanceStyle,
  AppearanceStyle as Styles,
  CONCRETE_APPEARANCE_THEMES,
  type ConcreteAppearanceTheme,
  DEFAULT_APPEARANCE,
  resolveAppearancePrefs,
} from "@pendi/types";
import { describe, expect, it } from "vitest";
import {
  allowanceCard,
  balanceCard,
  CARD_DEFINITIONS,
  type CardKind,
  progressCard,
  watchingCard,
} from "./cards/index.js";
import {
  contrastRatio,
  formatRgba,
  oklabDistance,
  quantise,
} from "@pendi/engine";
import type { CardNode } from "./node.js";
import { type CardDefinition, renderCard } from "./render.js";
import {
  ENGINE_NEED_ROWS,
  LAST_WATCHED_LABEL,
  WATCHING_FIXTURE,
} from "./test-fixtures.js";
import { type CardTheme, MARK_MIN_CONTRAST, cardTheme } from "./theme.js";

/** WCAG 2.2 AA for body text. The card's smallest type is 11px. */
const TEXT_MIN = 4.5;
/** WCAG 2.2 AA for a graphical object, and for large text. */
const GRAPHIC_MIN = 3;

const APPEARANCES: {
  theme: ConcreteAppearanceTheme;
  accent: AppearanceAccent;
  style: AppearanceStyle;
}[] = CONCRETE_APPEARANCE_THEMES.flatMap((theme) =>
  Accents.options.flatMap((accent) =>
    Styles.options.map((style) => ({ theme, accent, style })),
  ),
);

const themeFor = (
  theme: ConcreteAppearanceTheme,
  accent: AppearanceAccent,
  style: AppearanceStyle,
): CardTheme =>
  cardTheme(
    resolveAppearancePrefs({ ...DEFAULT_APPEARANCE, theme, accent, style }),
  );

describe.each(APPEARANCES)("the cards on $theme / $accent / $style", ({
  theme,
  accent,
  style,
}) => {
  const t = themeFor(theme, accent, style);
  // Both sides quantised to what a PNG stores — `token()` round-trips through
  // hex, so this measures shipped pixels rather than float intermediates.
  const paper = t.rgba(t.token("background"));
  const against = (value: string) =>
    contrastRatio(t.rgba(t.color(value)), paper);

  it("draws its title legibly", () => {
    expect(against("var(--foreground)")).toBeGreaterThanOrEqual(TEXT_MIN);
  });

  // The footer counts, the closing line, and the readout's caption. 11px and
  // 12px, so this is body text and takes the body-text floor.
  it("draws its secondary type legibly", () => {
    expect(against("var(--muted-foreground)")).toBeGreaterThanOrEqual(TEXT_MIN);
  });

  // The bars and the big readout. `--primary` raw fails this on real
  // settings — Honey on Sand is 1.73:1 — which is what `mark` exists for.
  it("draws its accent marks legibly", () => {
    expect(against(t.mark)).toBeGreaterThanOrEqual(MARK_MIN_CONTRAST);
  });

  // The unlogged-day slot and the goal reference line are both drawn in
  // muted-foreground; asserted separately from the type above because they are
  // graphical objects and would keep passing if the type floor ever moved.
  it("draws its empty slots and reference line legibly", () => {
    expect(against("var(--muted-foreground)")).toBeGreaterThanOrEqual(
      GRAPHIC_MIN,
    );
  });

  // The picture is dropped onto a surface this package cannot see, so its
  // boundary has to read against its own paper at minimum.
  it("bounds itself with a visible edge", () => {
    expect(against(t.edgeColor)).toBeGreaterThanOrEqual(GRAPHIC_MIN);
  });
});

/**
 * One representative spec per registered kind.
 *
 * Module scope, because two different sweeps below read it — what a card puts
 * on the paper, and what it can print. Typed as a mapped type over
 * `CARD_DEFINITIONS`, so adding a card without a fixture is a COMPILE error
 * rather than a silently skipped sweep.
 */
const FIXTURES: {
  [K in CardKind]: Parameters<(typeof CARD_DEFINITIONS)[K]["draw"]>[0];
} = {
  progress: {
    title: "Reading",
    unit: "pages",
    days: ["2026-08-03", "2026-08-04", "2026-08-05"],
    counts: { "2026-08-03": 22, "2026-08-05": 18 },
    goal: 25,
    note: "A line in Pendi's voice.",
  },
  allowance: {
    entitled: true,
    usage: {
      tokensUsed: 2_200_000,
      tokenBudget: 10_000_000,
      periodDays: 30,
      exhausted: false,
    },
  },
  balance: { tense: "today", rows: ENGINE_NEED_ROWS },
  watching: WATCHING_FIXTURE,
};

/**
 * The four allowance states, because the sweeps below are only as broad as what
 * they are handed and one fixture selects exactly one of them.
 *
 * The other three cards have a single drawn shape plus an empty branch; this one
 * has four genuinely different bodies, and three of them were never rendered by
 * any sweep in this file.
 */
const ALLOWANCE_STATES: Parameters<typeof allowanceCard.draw>[0][] = [
  FIXTURES.allowance,
  {
    entitled: true,
    usage: {
      tokensUsed: 10_000_000,
      tokenBudget: 10_000_000,
      periodDays: 30,
      exhausted: true,
    },
  },
  {
    entitled: true,
    usage: {
      tokensUsed: 4_000_000,
      tokenBudget: null,
      periodDays: 30,
      exhausted: false,
    },
  },
  { entitled: true },
  {
    entitled: false,
    usage: { tokensUsed: 0, tokenBudget: 0, periodDays: 30, exhausted: true },
  },
];

// ── Every card draws from the measured set, and only from it ────────────────
//
// The per-appearance sweep at the top measures FIVE colours, and its whole value
// rests on a claim nothing was checking: that those five are the only colours a
// card actually puts on its surface. A new card reaching for `--kind-rest`,
// `--destructive` or a raw `--primary` would draw something no assertion above
// has ever looked at, and every one of them would stay green.
//
// So this points the checker at the rendered SVG. The allow-list is PER CARD,
// not one widened set: adding `--kind-*` globally so the balance card could pass
// would have handed the same permission to every other card — loosening the
// guard in order to satisfy it.
describe("what the cards actually put on the paper", () => {
  /** The appearances that have historically been the hard ones, plus the two
   *  non-default axes. A card either reaches for an unmeasured token or it does
   *  not, so this needs breadth of STYLE and FONT more than of palette. */
  const SPOT_CHECKS: {
    theme: ConcreteAppearanceTheme;
    accent: AppearanceAccent;
    style: AppearanceStyle;
  }[] = [
    { theme: "dawn", accent: "clementine", style: "default" },
    { theme: "sand", accent: "honey", style: "default" },
    { theme: "contrast", accent: "slate", style: "default" },
    { theme: "umber", accent: "honey", style: "default" },
    { theme: "dark", accent: "lavender", style: "default" },
    { theme: "dawn", accent: "clementine", style: "neobrutalist" },
  ];

  /** satori's masks and clip paths are machinery — they are always `#fff` /
   *  `#000` and are never a colour anybody sees, so they are removed rather
   *  than allow-listed (allow-listing them would let a card draw real white
   *  text and pass). */
  function drawnColours(svg: string): string[] {
    const body = svg
      .replace(/<defs>[\s\S]*?<\/defs>/g, "")
      .replace(/<mask[\s\S]*?<\/mask>/g, "");
    return [...body.matchAll(/(?:fill|stroke)="([^"]+)"/g)]
      .map((m) => m[1].toLowerCase())
      .filter((v) => v !== "none");
  }

  const kinds = Object.keys(CARD_DEFINITIONS) as CardKind[];

  it("has a fixture for every registered card", () => {
    expect(Object.keys(FIXTURES).sort()).toEqual([...kinds].sort());
  });

  for (const kind of kinds) {
    for (const { theme, accent, style } of SPOT_CHECKS) {
      it(`${kind} draws only measured colours on ${theme}/${accent}/${style}`, async () => {
        const prefs = resolveAppearancePrefs({
          ...DEFAULT_APPEARANCE,
          theme,
          accent,
          style,
        });
        const t = cardTheme(prefs);
        // The allow-list is PER CARD, not one widened set. Adding `--kind-*`
        // globally so the balance card could pass would have handed the same
        // permission to every other card — loosening the guard in order to
        // satisfy it. Only the card that draws a family may name it.
        const allowed = new Set(
          [
            t.token("background"),
            t.token("foreground"),
            t.token("muted-foreground"),
            t.mark,
            t.edgeColor,
            // The balance card draws whatever hues the engine handed it, so its
            // extra permission is exactly its own rows' colours — corrected the
            // same way it corrects them.
            ...(kind === "balance"
              ? (FIXTURES.balance as { rows: { color: string }[] }).rows.map(
                  (r) => t.markOf(r.color),
                )
              : []),
          ].map((c) => c.toLowerCase()),
        );
        const definition = CARD_DEFINITIONS[kind] as CardDefinition<unknown>;
        const { svg } = await renderCard(definition, FIXTURES[kind], prefs);
        const used = [...new Set(drawnColours(svg))];
        expect(used.length).toBeGreaterThan(0);
        for (const colour of used) {
          expect(
            allowed.has(colour),
            `${kind} drew ${colour}, which no test in this file measures`,
          ).toBe(true);
        }
      });
    }
  }
});

// ── Every character a card prints has a glyph to print it with ──────────────
//
// This package ships the `@fontsource/*-latin-` subsets, and satori does not
// substitute a fallback face — a character outside the subset renders as a TOFU
// BOX, silently, in every theme at once. The balance card's footer shipped
// "per wake→sleep cycle" and drew "per wake□sleep cycle"; no colour assertion,
// size assertion or snapshot of a path count would ever have caught it, and it
// was found by looking at a PNG.
//
// So the copy is held to characters this package has actually SEEN render. The
// allow-list is deliberately short and grows only when somebody has looked at a
// sample containing the new character — an entry added on the assumption that a
// subset "probably" has it would restore exactly the hole this closes.
describe("what the cards can actually print", () => {
  /**
   * Verified by eye in `samples/`: the middle dot, the em dash, and the ONE
   * vulgar fraction `hoursish` can emit.
   *
   * `¼` and `¾` were in this set and are gone: `hoursish` snaps to half hours
   * and can never produce them, so nothing has ever rendered one and nobody has
   * looked at one. An entry here on the assumption that a subset "probably" has
   * the glyph restores exactly the hole this closes.
   */
  const VERIFIED_NON_ASCII = new Set([..."·—½"]);

  const unprintable = (s: string): string[] => [
    ...new Set(
      [...s].filter(
        (ch) => (ch.codePointAt(0) ?? 0) > 0x7f && !VERIFIED_NON_ASCII.has(ch),
      ),
    ),
  ];

  const kinds = Object.keys(CARD_DEFINITIONS) as CardKind[];

  /**
   * Every string a card genuinely draws, read out of the tree `draw` RETURNS.
   *
   * **Three rounds of this guard failed the same way: the checker kept reading a
   * COPY of the thing instead of the thing.**
   *
   *  - v1 swept `alt` and justified it with "`alt` mirrors the face of the
   *    card". It does not — `alt` composes its own sentence — so restoring
   *    `"per wake→sleep cycle"` at the drawn footer left every test green.
   *  - v2 had each card export the copy it draws. That export hard-coded its own
   *    SECOND copy of the literal, so the guard caught an ADDED bad character and
   *    missed a CHANGED one — which is precisely how the arrow shipped the first
   *    time. The same probe passed again.
   *
   * `draw` returns a `CardNode` tree whose text nodes carry their content in
   * `props.children`. Walking that reads what will actually be rasterised, so a
   * literal CHANGED in `draw` is seen as changed, which is what v1 and v2 both
   * missed.
   *
   * **What it is NOT: exhaustive over a card.** The walk is exhaustive within a
   * DRAWN BRANCH, and `drawnCopy` below is the list of branches — so it is
   * exactly the "list to keep in step" that an earlier version of this docblock
   * claimed did not exist. That claim was wrong and it hid two holes: a bad
   * character planted in the progress card's empty-window footer, or in the
   * watching card's "+N more" overflow footer, left the entire suite green,
   * because no spec here selected either branch. Both are covered now.
   *
   * So the rule for anyone adding a branch to a `draw`: add a spec that reaches
   * it. Nothing enforces that, and nothing can — a branch nobody names is a
   * branch nobody checks.
   */
  function drawnStrings(node: CardNode): string[] {
    const out: string[] = [];
    const visit = (n: CardNode): void => {
      const kids = n.props.children;
      if (typeof kids === "string") out.push(kids);
      else if (typeof kids === "number") out.push(String(kids));
      else if (Array.isArray(kids)) {
        for (const k of kids) if (k) visit(k);
      } else if (kids) visit(kids);
    };
    visit(node);
    return out;
  }

  const probeTheme = cardTheme(DEFAULT_APPEARANCE);
  const drawnFor = <S>(d: CardDefinition<S>, spec: S): string[] =>
    drawnStrings(d.draw(spec, probeTheme));

  /**
   * The branch list — ONE per kind, feeding BOTH sweeps below.
   *
   * **It is shared because keeping two of them in step is the bug.** Round 4
   * built a five-spec list for `draw` and left the `alt` sweep on a single
   * populated fixture, so three `alt` branches were unguarded: the empty-state
   * sentence, the `", and N more"` overflow clause — the twin of the very
   * `+${hidden} more` branch that round fixed on the draw side — and the
   * "nothing marked on your side" tail. A glyph planted in any of them left the
   * whole suite green. One list cannot drift from itself.
   */
  const SPECS: {
    [K in CardKind]: Parameters<(typeof CARD_DEFINITIONS)[K]["draw"]>[0][];
  } = {
    progress: [
      FIXTURES.progress,
      // The empty window draws its own readout, caption and footer — "all N
      // days still open" is reachable from no populated spec, and planting a
      // bad character there left the whole suite silent.
      { ...FIXTURES.progress, counts: {} },
    ],
    balance: [
      FIXTURES.balance,
      // The empty branch draws its own line, which no populated spec reaches.
      { tense: "past", rows: [] },
      { tense: "ahead", rows: [] },
    ],
    // Four genuinely different bodies; one fixture selects exactly one of them.
    allowance: ALLOWANCE_STATES,
    watching: [
      FIXTURES.watching,
      { ...FIXTURES.watching, people: [] },
      // A covered place with NO day falls back to a cover label, which no other
      // state draws — and with a viewer point present that label is the `past`
      // one.
      {
        ...FIXTURES.watching,
        people: FIXTURES.watching.people.map((p) =>
          p.point.kind === "covered" ? { ...p, point: { kind: "covered" } } : p,
        ),
      },
      // No viewer point at all: every row covers for want of a spot, which is
      // the ONLY state that draws the `unplaced` label — and the only one whose
      // `alt` reaches the "nothing marked on your side" tail.
      {
        ...FIXTURES.watching,
        people: FIXTURES.watching.people
          .filter((p) => !p.you)
          .map((p) =>
            p.point.kind === "covered"
              ? { ...p, point: { kind: "covered" } }
              : p,
          ),
      },
      // More people than the card draws — the only route to "+N more" on the
      // face and to ", and N more" in the alt.
      {
        ...FIXTURES.watching,
        people: Array.from({ length: 9 }, (_, i) => ({
          id: `user:person-${i}`,
          name: `Person ${i}`,
          joinedAt: `2026-07-0${i + 1}T10:00:00.000Z`,
          point: { kind: "open" as const, furthest: i },
          you: i === 0,
        })),
        // These are not the fixture's people, so the fixture's `viewerId` — by
        // definition the id of the person the `you` row belongs to — is not
        // theirs either. No mint route checks this: it compares `viewerId` to
        // the session and each row's `id` to who the minter may name, and never
        // the two to each other (a watcher legitimately has no `you` row at
        // all). So this is fidelity, not a gate — a fixture is a thing people
        // copy, and one that contradicts its own field's definition teaches the
        // contradiction.
        viewerId: "user:person-0",
      },
    ],
  };

  const drawnCopy: { [K in CardKind]: string[] } = {
    progress: SPECS.progress.flatMap((s) => drawnFor(progressCard, s)),
    balance: SPECS.balance.flatMap((s) => drawnFor(balanceCard, s)),
    allowance: SPECS.allowance.flatMap((s) => drawnFor(allowanceCard, s)),
    watching: SPECS.watching.flatMap((s) => drawnFor(watchingCard, s)),
  };

  it.each(kinds)("%s draws only characters the fonts carry", (kind) => {
    const offending = drawnCopy[kind].flatMap(unprintable);
    expect(
      [...new Set(offending)],
      `${kind} would draw a character with no glyph in the shipped subsets`,
    ).toEqual([]);
  });

  // `alt` is a SECOND surface, not a proxy for the first — a text-only platform
  // prints it and bot-core's floor makes it the complete answer — so it gets the
  // same branch list rather than one populated spec.
  it.each(kinds)("%s describes itself in the same characters", (kind) => {
    const definition = CARD_DEFINITIONS[kind] as CardDefinition<unknown>;
    const offending = (SPECS[kind] as unknown[]).flatMap((s) =>
      unprintable(definition.alt(s)),
    );
    expect(
      [...new Set(offending)],
      `${kind} would describe itself with a character the fonts lack`,
    ).toEqual([]);
  });

  /**
   * What this guard CANNOT cover. TWO things, and the first was missing.
   *
   * **1. Branches no spec in `SPECS` reaches — on EITHER surface.** The walk
   * sees only what those specs cause `draw` to emit, and the `alt` sweep only
   * what they cause `alt` to compose. A branch nobody names is unchecked on both.
   * Two `draw` branches were missed that way, and then three `alt` branches were
   * missed again because the two sweeps had separate lists. They share one now,
   * which removes the drift but not the burden: adding a branch still means
   * adding a spec, and nothing can enforce that.
   *
   * **2. Runtime copy, which is unfixable here.** Every string above is authored
   * in this package. None of the runtime copy is: `WatchingCardSpec.title` is a
   * catalog title, `people[].name` is a display name, `CycleNeedRow.label` and
   * `.amount` are the engine's, and every card's `note` is the caller's. A
   * Japanese media title tofus under the `-latin-` subsets and nothing here can
   * prevent it — the fix would be a font with the coverage, not an assertion.
   *
   * The mechanism does work on such a string, which is what this proves; it
   * simply has nothing to be pointed at until render time.
   */
  it("would catch a caller-supplied title it cannot actually guard", () => {
    const foreign = { ...FIXTURES.watching, title: "ダンジョン飯" };
    expect(unprintable(drawnFor(watchingCard, foreign).join(""))).not.toEqual(
      [],
    );
  });

  /**
   * The guard must survive the mutation that beat its last two versions.
   *
   * Not a re-statement of `unprintable`, which the case below already covers —
   * this asserts that the SWEEP reaches the footer literal at all, by finding
   * the exact string `draw` puts there. If somebody replaces that literal, this
   * fails and names it; if somebody deletes the footer, this fails too.
   */
  it("reads the balance footer straight out of the drawing", () => {
    expect(drawnCopy.balance).toContain("per wake-to-sleep cycle");
    expect(drawnCopy.allowance).toContain(
      "It frees up gradually over the next few days as your recent use rolls off.",
    );
    // The card's reading, which is deliberately shorter than the alt sentence —
    // see `reading()` in watching.ts.
    expect(drawnCopy.watching).toContain(`Last watched ${LAST_WATCHED_LABEL}`);
    expect(drawnCopy.watching).toContain("Past your spot");
  });

  // The checker has to be able to FAIL, or the four assertions above are
  // decoration. This is the exact string the balance card shipped with, and the
  // exact character that drew as a box.
  it("rejects the character that actually shipped broken", () => {
    expect(unprintable("per wake→sleep cycle")).toEqual(["→"]);
    expect(unprintable("per wake-to-sleep cycle")).toEqual([]);
    // And it does not reject the punctuation the cards legitimately use.
    expect(unprintable("Balance — 7h 20m · target 8h, 2½h")).toEqual([]);
  });
});

// ── The `--kind-*` family, measured like the accent before it ───────────────
//
// The balance card draws Pendi's signature colour language, and that family had
// never been pointed at this package's own paper. It does not clear the bar
// unaided: as a solid mark on `--background`, **6 of the 42 theme × kind
// pairings fall below 3:1**, all on the two lightest themes and including the
// shipped default — Dawn's `--kind-break` measures 2.49:1, `--kind-movement`
// 2.65, `--kind-connection` 2.74, `--kind-personal` 2.76, with Light's break at
// 2.77 and movement at 2.94.
//
// That is the same failure `--primary` has, so it gets the same remedy rather
// than a second hand-tuned table: `CardTheme.markOf`, lightness only.
describe("the kind family as a mark", () => {
  /** Every `--kind-*` app.css authors. Not just the four the balance card draws
   *  today, because the next card to reach for one must find it measured. */
  const KIND_TOKENS = [
    "kind-work",
    "kind-rest",
    "kind-movement",
    "kind-break",
    "kind-connection",
    "kind-personal",
  ];

  // The kind hues are theme-scoped and do not vary with the accent or the style,
  // so the honest sweep is over themes rather than all 98 combinations.
  describe.each(CONCRETE_APPEARANCE_THEMES)("on %s", (theme) => {
    const t = themeFor(theme, "clementine", "default");
    const paper = t.rgba(t.token("background"));

    it.each(KIND_TOKENS)("draws %s legibly once corrected", (token) => {
      expect(
        contrastRatio(t.rgba(t.markOf(`var(--${token})`)), paper),
      ).toBeGreaterThanOrEqual(MARK_MIN_CONTRAST);
    });
  });

  // The correction must be the SMALLEST one that works, or the kind language
  // stops being recognisable across surfaces — a rest hue that lands on a
  // different colour in a card than in the app is a worse bug than a dim one.
  it("leaves a kind hue that already clears the floor exactly as it is", () => {
    const t = themeFor("dusk", "clementine", "default");
    for (const token of KIND_TOKENS) {
      expect(t.markOf(`var(--${token})`), token).toBe(t.token(token));
    }
  });

  /**
   * The proof that the correction can actually FIRE — measured on a FIXTURE.
   *
   * This deliberately does not name a shipped `--kind-*` token. A test that
   * asserts a token app.css ships is below the contrast floor is a test that
   * forbids ever fixing that token: improving the stylesheet would turn this
   * green assertion red, for no reason anybody reading the failure would guess.
   * app.css now ships a `--kind-break-mark` clearing 3:1 precisely because that
   * was worth fixing.
   *
   * The behaviour under test belongs to `markOf`, not to the palette, so the
   * subject is a colour chosen to fail: `oklch(0.7 0.12 55)` is what Dawn's
   * `--kind-break` was when this failure was first measured at 2.49:1, and it
   * still measures that on Dawn's paper. Held here as a literal, it goes on
   * proving the corrector works no matter what the palette does next.
   */
  it("moves a colour that does not clear the floor, and only as far as it must", () => {
    const t = themeFor("dawn", "clementine", "default");
    const paper = t.rgba(t.token("background"));
    const FAINT_ON_DAWN = "oklch(0.7 0.12 55)";
    const raw = t.rgba(FAINT_ON_DAWN);
    expect(contrastRatio(raw, paper)).toBeLessThan(MARK_MIN_CONTRAST);
    const corrected = t.rgba(t.markOf(FAINT_ON_DAWN));
    expect(contrastRatio(corrected, paper)).toBeGreaterThanOrEqual(
      MARK_MIN_CONTRAST,
    );
    expect(contrastRatio(corrected, paper)).toBeLessThan(
      MARK_MIN_CONTRAST + 0.5,
    );
  });

  /**
   * Six kinds drawn beside each other are only tellable apart if they stay
   * distinct AFTER correction, and on Dawn four of them move at once — this is
   * the failure mode `markOf` itself could introduce.
   *
   * **Measured in OKLab, not by identity.** The first version asserted
   * `new Set(marks).size === 6`, which only fails on an exact byte collision
   * between two independently-authored hues — near-unfailable, since `markOf`
   * preserves hue and chroma and only ever moves lightness. That is a guard
   * that cannot bite. The floor is 0.03 against a measured worst pair of about
   * 0.075, so it has real headroom and would still catch a correction that
   * flattened two kinds toward each other.
   */
  it("keeps the six kinds far enough apart to tell apart, on every theme", () => {
    for (const theme of CONCRETE_APPEARANCE_THEMES) {
      const t = themeFor(theme, "clementine", "default");
      const marks = KIND_TOKENS.map((k) => ({
        k,
        rgba: t.rgba(t.markOf(`var(--${k})`)),
      }));
      for (let i = 0; i < marks.length; i++) {
        for (let j = i + 1; j < marks.length; j++) {
          expect(
            oklabDistance(marks[i].rgba, marks[j].rgba),
            `${theme}: ${marks[i].k} vs ${marks[j].k}`,
          ).toBeGreaterThan(0.03);
        }
      }
    }
  });

  // …and the measure itself must be able to fail, or the sweep above is
  // decoration: a colour is zero from itself.
  it("measures distinctness with something that can report zero", () => {
    const t = themeFor("dawn", "clementine", "default");
    const rest = t.rgba(t.markOf("var(--kind-rest)"));
    expect(oklabDistance(rest, rest)).toBe(0);
    expect(
      oklabDistance(rest, t.rgba(t.markOf("var(--kind-work)"))),
    ).toBeGreaterThan(0);
  });
});

describe("the accent mark", () => {
  // The adjustment must be the SMALLEST one that works, or it stops being the
  // person's accent. Where the raw accent already clears the bar it must be
  // handed back untouched.
  it("leaves an accent that already clears the floor exactly as it is", () => {
    const t = themeFor("dark", "clementine", "default");
    expect(t.mark).toBe(t.token("primary"));
  });

  /**
   * The same can-it-fire proof for the accent, on the same footing: a FIXTURE
   * rather than whatever accent app.css currently ships.
   *
   * `oklch(0.74 0.13 85)` is Honey, the value that measured 1.73:1 on Sand and
   * made this correction necessary — the worst pairing in the system. Naming it
   * as a literal keeps the proof pointed at `markOf` instead of at the palette,
   * so a future accent revision cannot break a test about the corrector.
   */
  it("moves a colour that does not clear the floor, and only as far as it must", () => {
    const t = themeFor("sand", "honey", "default");
    // Quantised on both sides, because that is the promise `ensureContrast`
    // actually makes: it searches on 8-bit values, since a PNG stores 8 bits
    // and a guarantee about a float nobody can display is not a guarantee.
    // Measured in float this same colour reads 2.9987:1 — the near-miss that
    // comment was written about.
    const paper = quantise(t.rgba("var(--background)"));
    const FAINT_ON_SAND = "oklch(0.74 0.13 85)";
    const raw = t.rgba(FAINT_ON_SAND);
    expect(contrastRatio(quantise(raw), paper)).toBeLessThan(MARK_MIN_CONTRAST);
    const corrected = t.markOf(FAINT_ON_SAND);
    expect(corrected).not.toBe(formatRgba(raw));
    expect(
      contrastRatio(quantise(t.rgba(corrected)), paper),
    ).toBeGreaterThanOrEqual(MARK_MIN_CONTRAST);
    // Just over the line, not slammed to black.
    expect(contrastRatio(quantise(t.rgba(corrected)), paper)).toBeLessThan(
      MARK_MIN_CONTRAST + 0.5,
    );
  });

  // Hue is the accent's identity. Honey must still be honey.
  it("keeps the hue it was given", () => {
    for (const { theme, accent } of APPEARANCES) {
      const t = themeFor(theme, accent, "default");
      const raw = t.rgba("var(--primary)");
      const mark = t.rgba(t.mark);
      const hue = (c: { r: number; g: number; b: number }) => {
        const max = Math.max(c.r, c.g, c.b);
        const min = Math.min(c.r, c.g, c.b);
        if (max - min < 0.02) return null; // achromatic (slate); no hue to keep
        let h: number;
        if (max === c.r) h = ((c.g - c.b) / (max - min)) % 6;
        else if (max === c.g) h = (c.b - c.r) / (max - min) + 2;
        else h = (c.r - c.g) / (max - min) + 4;
        return (((h * 60) % 360) + 360) % 360;
      };
      const a = hue(raw);
      const b = hue(mark);
      if (a === null || b === null) continue;
      const delta = Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
      expect(delta, `${theme}/${accent}`).toBeLessThan(12);
    }
  });
});

describe("the style axis", () => {
  // DESIGN.md states the neobrutalist container rule as DISPLACEMENT — 2px on
  // the near sides, 4px on the far ones — not as a uniform thicker line.
  it("carries the far-edge weight app.css specifies", () => {
    const plain = themeFor("dawn", "clementine", "default");
    expect(plain.containerEdge).toEqual({
      top: 1,
      right: 1,
      bottom: 1,
      left: 1,
    });
    const neo = themeFor("dawn", "clementine", "neobrutalist");
    expect(neo.containerEdge).toEqual({ top: 2, right: 4, bottom: 4, left: 2 });
    expect(neo.containerEdge.right).toBeGreaterThan(neo.containerEdge.left);
    expect(neo.containerEdge.bottom).toBeGreaterThan(neo.containerEdge.top);
  });
});
