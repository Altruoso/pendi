// The allowance card, held to the billing layer's own refusals.
//
// Three of them have a documented history and are therefore tested rather than
// trusted: there is no reset date (the window slides), running out is never an
// upsell (the 429's client constant says so in as many words), and a free
// account's `exhausted: true` is an artefact of a zero budget rather than an
// exhaustion. Each of those is a sentence somebody could delete from a docblock
// without noticing; none of them can be deleted from here.
//
// Text renders as glyph paths, so word-level claims are made against `alt` —
// which is also what a text-only surface prints, and bot-core's floor requires
// it to stand alone. Geometry is read back out of the SVG.

import {
  type AppearancePrefs,
  DEFAULT_APPEARANCE,
  type UsageSummary,
} from "@pendi/types";
import { describe, expect, it } from "vitest";
import { PLAIN_LINE_BUDGET, plainLine } from "./cards/allowance.js";
import { allowanceCard, type AllowanceCardSpec } from "./cards/index.js";
import { renderCard } from "./render.js";
import { cardTheme } from "./theme.js";

const BUDGET = 10_000_000;

/** A metered spec that has used `used` of the standard budget. */
const spent = (
  used: number,
  patch: Partial<UsageSummary> = {},
): AllowanceCardSpec => ({
  entitled: true,
  usage: {
    tokensUsed: used,
    tokenBudget: BUDGET,
    periodDays: 30,
    exhausted: used >= BUDGET,
    ...patch,
  },
});

/** The free plan, exactly as the entitlement service builds it: not entitled,
 *  a zero budget, and therefore `exhausted: true` from minute one. */
const FREE: AllowanceCardSpec = {
  entitled: false,
  usage: { tokensUsed: 0, tokenBudget: 0, periodDays: 30, exhausted: true },
};

/** Complimentary access — metered, but with no ceiling. */
const UNCAPPED: AllowanceCardSpec = {
  entitled: true,
  usage: {
    tokensUsed: 4_000_000,
    tokenBudget: null,
    periodDays: 30,
    exhausted: false,
  },
};

/** Payments unconfigured, or a client on its own key / on-device. */
const UNMETERED: AllowanceCardSpec = { entitled: true };

/** satori emits a box as a `<path>` carrying its own width/height/fill, which
 *  is what makes the gauge's geometry readable rather than merely plausible. */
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

/** The gauge's fill, found by the one height only it has. */
function gaugeFill(svg: string, prefs: AppearancePrefs): number | undefined {
  const mark = cardTheme(prefs).mark.toLowerCase();
  return boxPaths(svg).find((p) => p.height === 12 && p.fill === mark)?.width;
}

describe("the allowance card", () => {
  // ── The rolling window has no reset, and the card may not invent one ───────

  // "No `resetsAt`: this is a rolling window, not a dated reset." Every state,
  // because the temptation is to add a date to exactly one of them.
  it("never names a date, a reset or a renewal", () => {
    for (const spec of [
      spent(0),
      spent(2_200_000),
      spent(BUDGET),
      FREE,
      UNCAPPED,
      UNMETERED,
    ]) {
      expect(allowanceCard.alt(spec)).not.toMatch(
        /reset|renew|expire|\d{4}-\d{2}-\d{2}|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i,
      );
    }
  });

  it("states the window as a length", () => {
    expect(allowanceCard.alt(spent(2_200_000))).toBe(
      "Pendi AI — 78% of your limit left, over the last 30 days.",
    );
  });

  // ── Running out is warm, and never an upsell ──────────────────────────────

  // The 429's own constant: "the client maps this to a warm 'limit reached'
  // state — NEVER an upsell (upselling an already-paying user is wrong)."
  it("never upsells anybody, spent or not", () => {
    for (const spec of [spent(BUDGET), spent(9_999_999), FREE, UNCAPPED]) {
      expect(allowanceCard.alt(spec)).not.toMatch(
        /upgrade|subscribe|buy|purchase|unlock|get pendi ai|paid plan/i,
      );
    }
  });

  it("says how a spent allowance comes back, without promising a moment", () => {
    expect(allowanceCard.alt(spent(BUDGET))).toBe(
      "Pendi AI — you have reached your limit for now. It frees up gradually over the next few days as your recent use rolls off.",
    );
  });

  // ── Free is not "0 left" ──────────────────────────────────────────────────

  // A free account carries `tokenBudget: 0`, which makes `exhausted` trivially
  // true because `0 >= 0`. Reading that as exhaustion would print "you have
  // used your whole allowance" at somebody who never had one — so `entitled`
  // is checked first, and this is what proves it still is.
  it("does not read a free account's zero budget as having run out", () => {
    const alt = allowanceCard.alt(FREE);
    expect(alt).toBe("Pendi AI — All of Pendi's planning, no AI.");
    expect(alt).not.toMatch(/0%|limit|reached|allowance left/i);
  });

  // `CardDefinition.size` never sees the theme, so a plain line's row is
  // reserved for the WIDEST face this package ships and every face pays for it.
  // Keeping the lines inside one line's worth is what stopped the free card
  // rendering a third of its height as empty space — and this is what stops a
  // later edit undoing that silently, because the clamp would truncate the
  // sentence rather than grow the card.
  it("keeps every plain line inside one line's worth", () => {
    for (const kind of ["uncapped", "unmetered", "off"] as const) {
      const line = plainLine(kind);
      expect(line.length, `${kind}: "${line}"`).toBeLessThanOrEqual(
        PLAIN_LINE_BUDGET,
      );
    }
  });

  it("draws no gauge for an account with no allowance", async () => {
    const card = await renderCard(allowanceCard, FREE, DEFAULT_APPEARANCE);
    expect(gaugeFill(card.svg, DEFAULT_APPEARANCE)).toBeUndefined();
  });

  // A spec that never says `entitled` has not said "no" — it has said nothing,
  // and this card is the one whose fields are all optional-looking enough for
  // that to pass silently. It matters beyond tidiness: `alt` throwing is the
  // ONLY spec validation the API's mint route has, so a card that accepted `{}`
  // would hand out a public URL drawing a confident "no AI" at somebody whose
  // client simply sent the wrong shape.
  it("refuses a spec that never says whether AI is on", () => {
    for (const bad of [{}, { note: "hello" }, "nope", 7, null, undefined]) {
      expect(() => allowanceCard.alt(bad as never)).toThrow();
    }
    // And still reads a real `false` as the answer it is.
    expect(allowanceCard.alt(FREE)).toBe(
      "Pendi AI — All of Pendi's planning, no AI.",
    );
  });

  // ── Unlimited and unmetered are different statements ──────────────────────

  // Nobody counting is not the same as counting with no ceiling, and a card
  // that collapsed them would tell a self-hosted user they have been granted
  // something.
  it("tells no ceiling apart from no meter", () => {
    expect(allowanceCard.alt(UNCAPPED)).toBe(
      "Pendi AI — No limit on your use.",
    );
    expect(allowanceCard.alt(UNMETERED)).toBe(
      "Pendi AI — Nothing is metered here.",
    );
    expect(allowanceCard.alt(UNCAPPED)).not.toBe(allowanceCard.alt(UNMETERED));
  });

  it("never claims a share it cannot compute", () => {
    for (const spec of [UNCAPPED, UNMETERED, FREE]) {
      expect(allowanceCard.alt(spec)).not.toMatch(/%/);
    }
  });

  // ── The share is clamped away from both ends ──────────────────────────────

  // Both directions are the `ensureContrast` mistake in another costume: a
  // number that is true of the arithmetic and false of what a person reads.
  it("never rounds a real remainder down to nothing", () => {
    // One token left of ten million is 0.00001%, and it is not "none left".
    expect(allowanceCard.alt(spent(BUDGET - 1))).toContain("1% of your");
  });

  it("never rounds a spent allowance up to untouched", () => {
    expect(allowanceCard.alt(spent(1))).toContain("99% of your");
  });

  it("says 100% only when nothing has been used", () => {
    expect(allowanceCard.alt(spent(0))).toContain("100% of your");
  });

  it("says 0% only when the allowance is actually spent", () => {
    // Spent reports the limit-reached line rather than a share, so a bare "0%"
    // can only come from the gauge — and the gauge is empty there.
    expect(allowanceCard.alt(spent(BUDGET))).not.toMatch(/0%/);
  });

  // ── The gauge and the numeral agree ───────────────────────────────────────

  // The fill is what is LEFT, so a reader glancing at a mostly-full pill beside
  // "78%" does not have to work out which quantity is which.
  it("fills the gauge with what is left, to scale", async () => {
    const inner = 360 - 2;
    // satori lays the fill out in fractional px and resvg rounds it to whole
    // ones, so a quarter of 358 is authored at 89.5 and emitted as 90. A pixel
    // of tolerance is the rasteriser's, not the layout's.
    const near = async (used: number, fraction: number) => {
      const card = await renderCard(
        allowanceCard,
        spent(used),
        DEFAULT_APPEARANCE,
      );
      const width = gaugeFill(card.svg, DEFAULT_APPEARANCE);
      expect(width).toBeDefined();
      expect(
        Math.abs((width as number) - inner * fraction),
      ).toBeLessThanOrEqual(1);
    };
    await near(BUDGET * 0.75, 0.25);
    await near(BUDGET * 0.1, 0.9);
    await near(BUDGET * 0.5, 0.5);
  });

  // A spent allowance draws an outlined, empty pill — visibly empty rather than
  // visibly absent. The 1% card is the control: same numeral length, one more
  // accent-filled box.
  it("empties the gauge when the allowance is spent", async () => {
    const empty = await renderCard(
      allowanceCard,
      spent(BUDGET),
      DEFAULT_APPEARANCE,
    );
    expect(gaugeFill(empty.svg, DEFAULT_APPEARANCE)).toBeUndefined();
    const sliver = await renderCard(
      allowanceCard,
      spent(BUDGET - 1),
      DEFAULT_APPEARANCE,
    );
    expect(gaugeFill(sliver.svg, DEFAULT_APPEARANCE)).toBeGreaterThan(0);
  });

  // ── Honest degradation ────────────────────────────────────────────────────

  // No gauge means no gauge row, not a gap where one would have been.
  it("is shorter when there is no gauge to draw", () => {
    expect(allowanceCard.size(UNMETERED).height).toBeLessThan(
      allowanceCard.size(spent(0)).height,
    );
  });

  it("carries the caller's line over its own", () => {
    const mine = "Take the week off — it will still be here.";
    expect(allowanceCard.size({ ...spent(BUDGET), note: mine }).height).toBe(
      allowanceCard.size(spent(BUDGET)).height,
    );
    // The spent state supplies its own line, so adding one does not grow the
    // card — it replaces what was already there.
  });
});
