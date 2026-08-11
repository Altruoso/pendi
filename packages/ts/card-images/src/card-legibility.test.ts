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
import { contrastRatio } from "./color.js";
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

describe.each(APPEARANCES)("the reference card on $theme / $accent / $style", ({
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

describe("the accent mark", () => {
  // The adjustment must be the SMALLEST one that works, or it stops being the
  // person's accent. Where the raw accent already clears the bar it must be
  // handed back untouched.
  it("leaves an accent that already clears the floor exactly as it is", () => {
    const t = themeFor("dark", "clementine", "default");
    expect(t.mark).toBe(t.token("primary"));
  });

  it("moves one that does not, and only as far as it must", () => {
    const t = themeFor("sand", "honey", "default");
    const raw = t.rgba("var(--primary)");
    const paper = t.rgba("var(--background)");
    expect(contrastRatio(raw, paper)).toBeLessThan(MARK_MIN_CONTRAST);
    expect(t.mark).not.toBe(t.token("primary"));
    // Just over the line, not slammed to black.
    expect(contrastRatio(t.rgba(t.mark), paper)).toBeLessThan(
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
