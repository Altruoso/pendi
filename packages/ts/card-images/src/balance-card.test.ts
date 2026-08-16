// The balance card, held to the tone rules that govern quotas.
//
// Every assertion here corresponds to a sentence somebody could delete from a
// docblock without noticing: the tense is strict and lives in the words rather
// than the geometry; falling past a ceiling is "an honest day, not a failing
// one" and must not be drawn as a state; and the rows are the engine's, in the
// engine's order, with the engine's own numbers.
//
// Text renders as glyph paths, so word-level claims go through `alt` — which is
// also what a text-only surface prints.

import type { CycleNeedRow } from "@pendi/types";
import { DEFAULT_APPEARANCE } from "@pendi/types";
import { describe, expect, it } from "vitest";
import { balanceCard, type BalanceCardSpec } from "./cards/index.js";
import { renderCard } from "./render.js";
import { ENGINE_NEED_ROWS } from "./test-fixtures.js";
import { cardTheme } from "./theme.js";

/** Real `cycleDonutModel(...).needRows` output — `test-fixtures.ts` records
 *  what an invented one got wrong. Obligations is deliberately OVER its
 *  ceiling: the state most at risk of being drawn as a failure. */
const ROWS: CycleNeedRow[] = ENGINE_NEED_ROWS;

const SPEC: BalanceCardSpec = { tense: "today", rows: ROWS };

/** satori emits a box as a `<path>` carrying its own width/height/fill. */
function boxPaths(
  svg: string,
): { width: number; height: number; fill: string }[] {
  const out: { width: number; height: number; fill: string }[] = [];
  for (const tag of svg.match(/<path\b[^>]*>/g) ?? []) {
    const w = /\bwidth="([\d.]+)"/.exec(tag);
    const h = /\bheight="([\d.]+)"/.exec(tag);
    const f = /\bfill="([^"]+)"/.exec(tag);
    if (w && h && f) {
      out.push({
        width: Number(w[1]),
        height: Number(h[1]),
        fill: f[1].toLowerCase(),
      });
    }
  }
  return out;
}

/** The need bars, found by the one height only they have. */
const bars = (svg: string) => boxPaths(svg).filter((p) => p.height === 10);

describe("the balance card", () => {
  // ── The tense is words, never geometry ──────────────────────────────────

  // docs/GOALS.md fixes three tenses and the reflection seam enforces them
  // against the model as Rule One. Nothing in the codebase draws a partial day,
  // and this card must not invent one — a cycle in progress is its full shape,
  // described in the present continuous.
  it("says each tense in its own words", () => {
    expect(balanceCard.alt({ ...SPEC, tense: "today" })).toContain(
      "how today is holding",
    );
    expect(balanceCard.alt({ ...SPEC, tense: "past" })).toContain(
      "how that cycle held",
    );
    expect(balanceCard.alt({ ...SPEC, tense: "ahead" })).toContain(
      "how this cycle plans to hold",
    );
  });

  it("draws the same picture whatever the tense", async () => {
    const [today, past, ahead] = await Promise.all(
      (["today", "past", "ahead"] as const).map((tense) =>
        renderCard(balanceCard, { ...SPEC, tense }, DEFAULT_APPEARANCE),
      ),
    );
    // Identical geometry: only the caption glyphs differ, so the bars and ticks
    // must be identical between them.
    expect(bars(past.svg)).toEqual(bars(today.svg));
    expect(bars(ahead.svg)).toEqual(bars(today.svg));
    expect(balanceCard.size({ ...SPEC, tense: "past" })).toEqual(
      balanceCard.size(SPEC),
    );
  });

  // ── Past a ceiling is not a state ───────────────────────────────────────

  // "past the ceiling — an honest day, not a failing one". The bar must be the
  // same colour whether the cycle sits under its ceiling or over it, so this
  // renders the same row twice and compares the drawn ink.
  it("colours an over-ceiling row exactly like an under-ceiling one", async () => {
    const under: BalanceCardSpec = {
      tense: "today",
      rows: ROWS.map((r) =>
        r.ceilingMode ? { ...r, value: 300, amount: "5h · ceiling 8h" } : r,
      ),
    };
    const [a, b] = await Promise.all([
      renderCard(balanceCard, SPEC, DEFAULT_APPEARANCE),
      renderCard(balanceCard, under, DEFAULT_APPEARANCE),
    ]);
    const fills = (svg: string) =>
      [...new Set(bars(svg).map((p) => p.fill))].sort();
    expect(fills(b.svg)).toEqual(fills(a.svg));
  });

  it("never says anything that reads as a failure", () => {
    for (const tense of ["today", "past", "ahead"] as const) {
      expect(balanceCard.alt({ ...SPEC, tense })).not.toMatch(
        /fail|short of|behind|missed|overdue|warning|alert|streak|should have|only \d|!/i,
      );
    }
  });

  // ── The rows are the engine's ───────────────────────────────────────────

  // The order is the engine's editorial one and is never sorted by value — a
  // chart that reordered itself by how well each need did would rank a person's
  // own hours against each other.
  it("draws the rows in the order it was given", () => {
    const alt = balanceCard.alt(SPEC);
    expect(alt.indexOf("Sleep")).toBeLessThan(alt.indexOf("You time"));
    expect(alt.indexOf("You time")).toBeLessThan(alt.indexOf("Social"));
    expect(alt.indexOf("Social")).toBeLessThan(alt.indexOf("Obligations"));
  });

  // `cycleDonutModel` omits the Social row entirely when the user's target is 0,
  // because that "is a valid choice and is respected in silence". A card that
  // rebuilt rows from `QuotaReport` would draw it back; this one cannot.
  it("draws exactly the rows it was handed, and no others", async () => {
    const three = ROWS.filter((r) => r.label !== "Social");
    const card = await renderCard(
      balanceCard,
      { tense: "today", rows: three },
      DEFAULT_APPEARANCE,
    );
    expect(bars(card.svg)).toHaveLength(3);
    expect(card.alt).not.toContain("Social");
  });

  // The engine already formatted every reading; reformatting them here would be
  // a second opinion that could only disagree.
  it("prints the engine's own readings verbatim", () => {
    const alt = balanceCard.alt(SPEC);
    for (const row of ROWS) expect(alt).toContain(row.amount);
  });

  // `src` is VALUE provenance — where the number on the bar came from — and
  // `cycleDonutModel` emits only "measured", "logged" or null.
  //
  // "yours"/"suggested" ARE legitimate `CycleNeedRow` values: `plans.ts`
  // documents all four on the field and `needs-bars.svelte` renders them. But
  // nothing in the app ever SETS them — `balance-section.svelte` writes those
  // words as prose on the target line, and only the two `.stories.svelte` files
  // pass them as `src`. So they describe TARGET provenance, a fixture carrying
  // them is not engine-shaped, and an earlier one mixed the two axes into a
  // single column where adjacent rows meant different things.
  //
  // The rows here are hand-written, NOT derived — deriving them was tried and
  // reverted (see `test-fixtures.ts`), so this assertion is part of what bounds
  // the trust rather than a consequence of it.
  it("says which number is speaking", () => {
    const alt = balanceCard.alt(SPEC);
    expect(alt).toContain("measured");
    expect(alt).toContain("logged");
    expect(alt).not.toContain("suggested");
    expect(alt).not.toContain("yours");
  });

  // A ceiling and a target are the same mark on the card, so the difference has
  // to survive in words.
  it("tells a ceiling apart from a target in words", () => {
    const alt = balanceCard.alt(SPEC);
    expect(alt).toContain("Obligations 9h · ceiling 8h (a ceiling)");
    expect(alt).toContain("Sleep slept 7½h of 8h");
    expect(alt).not.toContain("Sleep slept 7½h of 8h (a ceiling)");
  });

  // ── Geometry ────────────────────────────────────────────────────────────

  // One shared scale across every row, so the bars are comparable to each other
  // rather than each being a proportion of its own target.
  it("draws every row against one shared scale", async () => {
    const card = await renderCard(balanceCard, SPEC, DEFAULT_APPEARANCE);
    const widths = bars(card.svg).map((p) => p.width);
    const [sleep, you, social, obligations] = widths;
    // Values are 450 / 90 / 120 / 540, so the widths must be in that ratio.
    expect(obligations).toBeGreaterThan(sleep);
    expect(sleep).toBeGreaterThan(social);
    expect(social).toBeGreaterThan(you);
    expect(sleep / obligations).toBeCloseTo(450 / 540, 1);
    expect(you / sleep).toBeCloseTo(90 / 450, 1);
  });

  // Both references are dashed, and a dash is a claim only the vector settles:
  // satori drops the `borderStyle` shorthand and draws solid without complaining.
  it("actually dashes every target and ceiling", async () => {
    const card = await renderCard(balanceCard, SPEC, DEFAULT_APPEARANCE);
    // Four rows, each with a target or a ceiling.
    expect(card.svg.match(/stroke-dasharray/g) ?? []).toHaveLength(4);
  });

  it("draws no tick for a row with neither target nor ceiling", async () => {
    const plain: CycleNeedRow[] = [
      {
        label: "Mind engaged",
        color: "var(--kind-work)",
        value: 300,
        amount: "5h",
      },
    ];
    const card = await renderCard(
      balanceCard,
      { tense: "today", rows: plain },
      DEFAULT_APPEARANCE,
    );
    expect(card.svg.match(/stroke-dasharray/g) ?? []).toHaveLength(0);
  });

  // ── Legibility of the kind family ───────────────────────────────────────

  // The card must draw the CORRECTED hue, not the raw token, or Dawn's lightest
  // kinds ship below 3:1. `kind-break` on Dawn is the worst pairing at 2.49:1.
  it("draws the corrected kind hue, not the raw token", async () => {
    const t = cardTheme(DEFAULT_APPEARANCE);
    const raw = t.token("kind-break").toLowerCase();
    const corrected = t.markOf("var(--kind-break)").toLowerCase();
    expect(corrected).not.toBe(raw);
    const card = await renderCard(
      balanceCard,
      {
        tense: "today",
        rows: [
          {
            label: "Breaks & easing",
            color: "var(--kind-break)",
            value: 120,
            amount: "2h",
          },
        ],
      },
      DEFAULT_APPEARANCE,
    );
    const fills = bars(card.svg).map((p) => p.fill);
    expect(fills).toContain(corrected);
    expect(fills).not.toContain(raw);
  });

  // ── Honest emptiness ────────────────────────────────────────────────────

  // The shipped words, and never a bare count of what is not there.
  it("meets an empty cycle warmly", async () => {
    const empty: BalanceCardSpec = { tense: "today", rows: [] };
    expect(balanceCard.alt(empty)).toBe(
      "Balance, how today is holding — nothing planned yet.",
    );
    expect(balanceCard.alt(empty)).not.toMatch(/\b0\b/);
    const card = await renderCard(balanceCard, empty, DEFAULT_APPEARANCE);
    expect(bars(card.svg)).toHaveLength(0);
  });

  // Rows that exist but hold nothing yet are the same story, not a chart of
  // four empty bars.
  it("treats all-zero rows as an empty cycle", () => {
    const zeroed = ROWS.map((r) => ({ ...r, value: 0 }));
    expect(balanceCard.alt({ tense: "past", rows: zeroed })).toContain(
      "nothing planned yet",
    );
  });

  it("is shorter when there is nothing to chart", () => {
    expect(balanceCard.size({ tense: "today", rows: [] }).height).toBeLessThan(
      balanceCard.size(SPEC).height,
    );
  });
});
