// `cardTheme` collapses app.css's cascade into three merged layers. This checks
// that shortcut against the real algorithm, for every combination.
//
// It is the seam the whole package rests on — the generated table is only
// useful through this merge — and it was the one thing the table's own test did
// not cover: `theme-tokens.test.ts` pins each LAYER against the stylesheet and
// says nothing about what happens when they are stacked. The layers are
// disjoint today by an accident of how app.css is written, and the extractor's
// guards exist precisely because that kind of accident changes.

import {
  type AppearanceAccent,
  AppearanceAccent as Accents,
  type AppearanceStyle,
  AppearanceStyle as Styles,
  CONCRETE_APPEARANCE_THEMES,
  type ConcreteAppearanceTheme,
  DEFAULT_APPEARANCE,
  isDarkAppearanceTheme,
  resolveAppearancePrefs,
} from "@pendi/types";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { stylesheetCascade } from "@pendi/engine";
import { cardTheme } from "./theme.js";

const here = dirname(fileURLToPath(import.meta.url));
const cascade = stylesheetCascade(
  readFileSync(resolve(here, "../../ui/src/lib/app.css"), "utf8"),
);

/**
 * Tokens the browser computes that the three-layer merge deliberately omits.
 *
 * `--primary-mark` is a function of the theme AND the accent, and the generated
 * table has no two-axis layer to put it in: `ACCENT_TOKENS` is keyed by accent
 * and sampled on one theme each, so carrying it would hand a card drawn on Sand
 * the value app.css states for Dawn — wrong on five of the seven themes, and
 * wrong silently. The extractor drops it for that reason, and this is the same
 * decision seen from the other side.
 *
 * Nothing is lost by the omission: `CardTheme.markOf` derives the identical
 * correction from the theme actually in play, and `card-legibility.test.ts`
 * holds it to the same 3:1 floor app.css's own literals are held to. The set is
 * exact and must stay that way — every OTHER token still has to agree, which is
 * what makes this an omission rather than a hole.
 */
const NOT_CARRIED = new Set(["primary-mark"]);

const COMBINATIONS: {
  theme: ConcreteAppearanceTheme;
  accent: AppearanceAccent;
  style: AppearanceStyle;
}[] = CONCRETE_APPEARANCE_THEMES.flatMap((theme) =>
  Accents.options.flatMap((accent) =>
    Styles.options.map((style) => ({ theme, accent, style })),
  ),
);

describe("the three-layer merge", () => {
  it("covers every theme × accent × style", () => {
    expect(COMBINATIONS).toHaveLength(7 * 7 * 2);
  });

  it.each(
    COMBINATIONS,
  )("agrees with the real cascade on $theme / $accent / $style", ({
    theme,
    accent,
    style,
  }) => {
    const expected = cascade({
      theme,
      accent,
      style,
      appFont: "default",
      dark: isDarkAppearanceTheme(theme),
    });
    const t = cardTheme(
      resolveAppearancePrefs({ ...DEFAULT_APPEARANCE, theme, accent, style }),
    );

    // Every token the browser would compute, the merge must also give — and
    // give the same value. This is the direction that catches a layer being
    // dropped or shadowed by the wrong neighbour.
    for (const [name, value] of Object.entries(expected)) {
      if (NOT_CARRIED.has(name)) continue;
      expect(t.raw(name), `--${name} on ${theme}/${accent}/${style}`).toBe(
        value,
      );
    }
  });

  // …and the other direction: the merge must not invent a token the stylesheet
  // does not declare for this element, which is how a stale entry in one of the
  // three generated maps would survive unnoticed.
  it.each(COMBINATIONS)("invents nothing on $theme / $accent / $style", ({
    theme,
    accent,
    style,
  }) => {
    const expected = cascade({
      theme,
      accent,
      style,
      appFont: "default",
      dark: isDarkAppearanceTheme(theme),
    });
    const t = cardTheme(
      resolveAppearancePrefs({ ...DEFAULT_APPEARANCE, theme, accent, style }),
    );
    // `raw` is the only window onto the merged map, so probe it with the union
    // of every name any layer could contribute.
    for (const name of ALL_TOKEN_NAMES) {
      const mine = t.raw(name);
      if (mine === undefined) continue;
      // Aliases are a deliberate addition on top of the cascade — `@theme
      // inline` is a real block, just not one that targets `:root`.
      if (expected[name] === undefined && name.startsWith("color-")) continue;
      if (expected[name] === undefined && name.startsWith("sidebar")) continue;
      expect(mine, `--${name} on ${theme}/${accent}/${style}`).toBe(
        expected[name],
      );
    }
  });
});

/** Every custom-property name any theme, accent or style block can contribute. */
const ALL_TOKEN_NAMES: string[] = [
  ...new Set(
    CONCRETE_APPEARANCE_THEMES.flatMap((theme) =>
      Object.keys(
        cascade({
          theme,
          accent: "clementine",
          style: "neobrutalist",
          appFont: "default",
          dark: isDarkAppearanceTheme(theme),
        }),
      ),
    ),
  ),
];
