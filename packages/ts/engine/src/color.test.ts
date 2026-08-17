import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractTokens } from "./app-css-tokens.js";
import {
  contrastRatio,
  formatRgba,
  oklchToRgba,
  resolveColor,
  resolveRgba,
  type TokenLookup,
} from "./color.js";

// Read from the stylesheet itself rather than from `@pendi/card-images`'
// generated table: that package depends on THIS one, so importing its table
// here would invert the dependency. The parser lives beside the colour code
// now, so app.css is directly readable.
const APP_CSS = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../ui/src/lib/app.css",
);
const THEME_TOKENS = extractTokens(readFileSync(APP_CSS, "utf8")).themes;

const lookup: TokenLookup = (name) =>
  ({
    ...THEME_TOKENS.dawn,
    primary: "oklch(0.68 0.16 55)",
    "color-primary": "var(--primary)",
  })[name];

describe("oklch → sRGB", () => {
  // Clementine is the one colour in this system with an independently known
  // answer. `0xe1791b` is what `oklch(0.68 0.16 55)` was converted to by hand,
  // outside this package, when the Discord adapter first hard-coded its embed
  // edge — so landing on it proves the conversion against a value nobody here
  // chose, which is the whole point of pinning it.
  //
  // **The adapter no longer holds this value**, and that is not drift: it now
  // derives its palette from app.css and lifts three accents to a contrast
  // floor against Discord's own chrome, clementine among them. The anchor here
  // is the historical hand conversion, not whatever the adapter currently
  // draws, so nothing about this test follows that palette. Do not "repair" it
  // by copying the adapter's new constant — that value is deliberately NOT
  // `oklch(0.68 0.16 55)`, so it would fail on every channel, and the only way
  // to make it pass would be to loosen the one externally-anchored check this
  // package has.
  it("reproduces the hand conversion of Clementine done outside this package", () => {
    const hex = formatRgba(oklchToRgba(0.68, 0.16, 55));
    const [r, g, b] = [1, 3, 5].map((i) =>
      Number.parseInt(hex.slice(i, i + 2), 16),
    );
    const [er, eg, eb] = [0xe1, 0x79, 0x1b];
    expect(Math.abs(r - er)).toBeLessThanOrEqual(2);
    expect(Math.abs(g - eg)).toBeLessThanOrEqual(2);
    expect(Math.abs(b - eb)).toBeLessThanOrEqual(2);
  });

  it("is monotonic in lightness", () => {
    const dark = resolveRgba("oklch(0.2 0.05 55)", lookup);
    const mid = resolveRgba("oklch(0.5 0.05 55)", lookup);
    const light = resolveRgba("oklch(0.9 0.05 55)", lookup);
    expect(dark.r).toBeLessThan(mid.r);
    expect(mid.r).toBeLessThan(light.r);
  });

  it("keeps hue when a colour has to leave the gamut", () => {
    // Absurd chroma at a red hue must stay red, not clip into some other hue.
    const c = resolveRgba("oklch(0.6 0.9 25)", lookup);
    expect(c.r).toBeGreaterThan(c.g);
    expect(c.r).toBeGreaterThan(c.b);
    expect(c.r).toBeLessThanOrEqual(1);
  });

  it("carries an alpha slash through, in both notations", () => {
    expect(resolveRgba("oklch(0.68 0.16 55 / 0.55)", lookup).a).toBeCloseTo(
      0.55,
      3,
    );
    expect(resolveRgba("oklch(1 0 0 / 10%)", lookup).a).toBeCloseTo(0.1, 3);
  });
});

describe("var()", () => {
  it("dereferences a token", () => {
    expect(resolveColor("var(--kind-rest)", lookup)).toBe(
      resolveColor("oklch(0.64 0.08 300)", lookup),
    );
  });

  it("follows a chain through the @theme inline alias", () => {
    expect(resolveColor("var(--color-primary)", lookup)).toBe(
      resolveColor("oklch(0.68 0.16 55)", lookup),
    );
  });

  it("uses the fallback when the token is absent", () => {
    expect(resolveColor("var(--nope, oklch(0.5 0 0))", lookup)).toBe(
      resolveColor("oklch(0.5 0 0)", lookup),
    );
  });

  it("throws rather than guessing at an unknown token", () => {
    expect(() => resolveColor("var(--nope)", lookup)).toThrow(/--nope/);
  });
});

describe("color-mix()", () => {
  // The exact expression `cycleDonutModel` emits for a project block. If this
  // stops resolving, the balance ring loses one of its six segments — and it
  // would lose it silently, as a black wedge.
  //
  // Note what it is NOT asserted to be. `in oklch` interpolates POLAR
  // coordinates, and these two operands are a blue (hue 235) and the default
  // accent's orange (hue 55) — 180° apart, so the mix travels round the wheel
  // through a third hue and its sRGB channels are deliberately not between the
  // endpoints'. A browser does the same thing. An "it should be between them"
  // assertion here would be testing an intuition about rectangular spaces
  // rather than the behaviour app.css actually asked for.
  it("resolves the project colour the cycle donut actually emits", () => {
    const value =
      "color-mix(in oklch, var(--kind-work) 45%, var(--color-primary))";
    const mixed = resolveRgba(value, lookup);
    expect(mixed.a).toBe(1);
    expect(formatRgba(mixed)).not.toBe(
      resolveColor("var(--kind-work)", lookup),
    );
    expect(formatRgba(mixed)).not.toBe(resolveColor("var(--primary)", lookup));
    expect(formatRgba(mixed)).toMatch(/^#[0-9a-f]{6}$/);
  });

  // In a rectangular space the intuition does hold, and that is worth pinning
  // separately so the polar case above cannot be read as "mixing is arbitrary".
  it("stays between the operands when the space is rectangular", () => {
    const mixed = resolveRgba(
      "color-mix(in srgb, oklch(0.2 0 0) 50%, oklch(0.8 0 0))",
      lookup,
    );
    const dark = resolveRgba("oklch(0.2 0 0)", lookup);
    const light = resolveRgba("oklch(0.8 0 0)", lookup);
    expect(mixed.r).toBeGreaterThan(dark.r);
    expect(mixed.r).toBeLessThan(light.r);
  });

  // The neobrutalist edge, which app.css derives rather than names — this is
  // what makes the style axis composable with every theme.
  it("derives the neobrutalist edge from the theme's own foreground", () => {
    const edge = resolveRgba(
      "color-mix(in oklab, var(--foreground) 88%, var(--background))",
      lookup,
    );
    const fg = resolveRgba("var(--foreground)", lookup);
    const bg = resolveRgba("var(--background)", lookup);
    expect(contrastRatio(edge, bg)).toBeGreaterThan(7);
    // Nearer the ink than the paper, as 88% says.
    expect(Math.abs(edge.r - fg.r)).toBeLessThan(Math.abs(edge.r - bg.r));
  });

  it("mixes with transparent by premultiplying, so the colour survives", () => {
    const c = resolveRgba(
      "color-mix(in srgb, var(--background) 75%, transparent)",
      lookup,
    );
    const bg = resolveRgba("var(--background)", lookup);
    expect(c.a).toBeCloseTo(0.75, 3);
    // Not dragged a quarter of the way to black.
    expect(c.r).toBeCloseTo(bg.r, 3);
    expect(c.g).toBeCloseTo(bg.g, 3);
    expect(c.b).toBeCloseTo(bg.b, 3);
  });

  it("fills in an omitted second weight", () => {
    const explicit = resolveColor(
      "color-mix(in oklab, oklch(0.9 0 0) 30%, oklch(0.2 0 0) 70%)",
      lookup,
    );
    const implied = resolveColor(
      "color-mix(in oklab, oklch(0.9 0 0) 30%, oklch(0.2 0 0))",
      lookup,
    );
    expect(implied).toBe(explicit);
  });
});

describe("the notations app.css and satori also use", () => {
  it("reads hex and rgb", () => {
    expect(resolveColor("#e1791b", lookup)).toBe("#e1791b");
    expect(resolveColor("#abc", lookup)).toBe("#aabbcc");
    expect(resolveColor("rgb(225, 121, 27)", lookup)).toBe("#e1791b");
    expect(resolveRgba("rgba(0, 0, 0, 0.5)", lookup).a).toBeCloseTo(0.5, 3);
  });

  it("formats a translucent colour as rgba(), which satori understands", () => {
    expect(resolveColor("oklch(0 0 0 / 0.5)", lookup)).toBe(
      "rgba(0, 0, 0, 0.5)",
    );
  });

  it("refuses a value it does not understand", () => {
    expect(() => resolveColor("hotpink", lookup)).toThrow(/unsupported/);
  });
});

describe("every token in every theme", () => {
  // A colour that fails to resolve is invisible until a card ships with a black
  // wedge in it, so the whole table is walked rather than a sample of it.
  it("resolves to a real colour", () => {
    for (const [theme, tokens] of Object.entries(THEME_TOKENS)) {
      const themeLookup: TokenLookup = (name) =>
        ({
          ...tokens,
          primary: "oklch(0.68 0.16 55)",
          "primary-foreground": "oklch(0.99 0.012 75)",
          ring: "oklch(0.68 0.16 55 / 0.55)",
        })[name];
      for (const [name, value] of Object.entries(tokens)) {
        if (name.startsWith("font-") || name === "radius") continue;
        expect(
          () => resolveColor(value, themeLookup),
          `${theme} --${name}: ${value}`,
        ).not.toThrow();
      }
    }
  });
});
