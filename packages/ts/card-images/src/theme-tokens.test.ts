// The anti-drift mechanism, in one file.
//
// `theme-tokens.generated.ts` is a transcription of app.css, and every
// transcription rots. This test re-derives the table from the stylesheet on
// every run and fails when the two disagree, so the table cannot be stale while
// the suite is green. The SAME test regenerates it — `pnpm --filter
// @pendi/card-images tokens` sets UPDATE_TOKENS and the check turns into a
// write — which is why there is no separate generator script to fall out of
// sync with the checker.
//
// It compares parsed DATA rather than file text, deliberately: the committed
// file is formatted by biome, and a text comparison would fail the moment the
// formatter disagreed with the emitter about where a line wraps — a false
// failure that teaches everyone to distrust a true one.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AppearanceAccent,
  AppearanceFont,
  AppearanceStyle,
  CONCRETE_APPEARANCE_THEMES,
  DARK_APPEARANCE_THEMES,
} from "@pendi/types";
import { describe, expect, it } from "vitest";
import {
  type ExtractedTokens,
  extractTokens,
} from "./internal/extract-tokens.js";
import {
  ACCENT_TOKENS,
  FONT_STACKS,
  STYLE_TOKENS,
  THEME_ALIASES,
  THEME_TOKENS,
} from "./theme-tokens.generated.js";

const here = dirname(fileURLToPath(import.meta.url));
/** app.css, the source of truth, read from the sibling package's source. */
const APP_CSS = resolve(here, "../../ui/src/lib/app.css");
const GENERATED = resolve(here, "./theme-tokens.generated.ts");

function fresh(): ExtractedTokens {
  return extractTokens(readFileSync(APP_CSS, "utf8"));
}

/** Render the generated module. Key order is sorted so the output is stable. */
function renderModule(t: ExtractedTokens): string {
  const j = (value: unknown) => JSON.stringify(value, null, 2);
  return `// GENERATED FROM packages/ts/ui/src/lib/app.css — DO NOT EDIT BY HAND.
//
// Regenerate with \`pnpm --filter @pendi/card-images tokens\`. \`theme-tokens.test.ts\`
// re-derives this table from the stylesheet on every run and fails if the two
// have drifted, so editing this file by hand does not survive CI.
//
// Values are kept EXACTLY as app.css authors them — \`oklch(…)\`, \`var(…)\`,
// \`color-mix(…)\` and all. They are evaluated at render time by \`resolveColor\`
// in ./color.ts. Storing pre-converted hex here would be smaller and would also
// be a second, lossy source of truth: the accent lift, the style's derived edge
// and every \`var()\` a chart model emits all depend on which theme is active,
// which is a fact this table cannot bake in.

import type {
  AppearanceAccent,
  AppearanceFont,
  AppearanceStyle,
  ConcreteAppearanceTheme,
} from "@pendi/types";

/** One \`--token: value\` set, keyed WITHOUT the leading \`--\`. */
export type TokenMap = Readonly<Record<string, string>>;

/** Every concrete theme's palette, minus the accent-owned tokens. */
export const THEME_TOKENS: Readonly<Record<ConcreteAppearanceTheme, TokenMap>> =
  ${j(t.themes)};

/** Each accent's \`--primary\` family. The dark entry carries app.css's
 *  dark-family lift, which only three of the seven accents take. */
export const ACCENT_TOKENS: Readonly<
  Record<AppearanceAccent, { readonly light: TokenMap; readonly dark: TokenMap }>
> = ${j(t.accents)};

/** What a \`data-style\` layers on top of a theme. Theme-independent by design;
 *  the extractor refuses to emit a style whose value varies per theme. */
export const STYLE_TOKENS: Readonly<Record<AppearanceStyle, TokenMap>> =
  ${j(t.styles)};

/** Each \`data-app-font\`'s two family stacks, as authored. */
export const FONT_STACKS: Readonly<
  Record<AppearanceFont, { readonly sans: string; readonly display: string }>
> = ${j(t.fonts)};

/** The \`@theme inline\` aliases, which is how \`var(--color-kind-work)\` — the
 *  form a Tailwind-facing model emits — finds \`--kind-work\`. */
export const THEME_ALIASES: TokenMap = ${j(t.aliases)};
`;
}

describe("theme token table", () => {
  const extracted = fresh();

  if (process.env.UPDATE_TOKENS) {
    it("regenerates from app.css", () => {
      writeFileSync(GENERATED, renderModule(extracted), "utf8");
      expect(extracted.themeNames.length).toBeGreaterThan(0);
    });
    return;
  }

  it("matches app.css — themes", () => {
    expect(THEME_TOKENS).toEqual(extracted.themes);
  });

  it("matches app.css — accents", () => {
    expect(ACCENT_TOKENS).toEqual(extracted.accents);
  });

  it("matches app.css — styles", () => {
    expect(STYLE_TOKENS).toEqual(extracted.styles);
  });

  it("matches app.css — fonts and @theme aliases", () => {
    expect(FONT_STACKS).toEqual(extracted.fonts);
    expect(THEME_ALIASES).toEqual(extracted.aliases);
  });

  // The vocabulary in @pendi/types is what the API stores and the client writes.
  // A theme added to app.css and not to the enum is a person whose preference
  // cannot be saved; a theme in the enum with no block is a card rendered in
  // nothing. Both are silent, so both are asserted.
  it("agrees with the appearance vocabulary in @pendi/types", () => {
    expect([...CONCRETE_APPEARANCE_THEMES].sort()).toEqual(
      extracted.themeNames,
    );
    expect([...AppearanceAccent.options].sort()).toEqual(extracted.accentNames);
    expect([...AppearanceStyle.options].sort()).toEqual(
      Object.keys(extracted.styles).sort(),
    );
  });

  // `apple` is the one font value with no block in app.css of its own to find —
  // it IS a block, but the renderer cannot honour it (SF Pro lives on the
  // reader's device, not on a server), so it is asserted separately rather than
  // being allowed to slip through a set comparison.
  it("covers every app-font value the vocabulary offers", () => {
    for (const font of AppearanceFont.options) {
      expect(Object.keys(extracted.fonts)).toContain(font);
    }
  });

  // Which themes carry `.dark` decides which `--primary` a card resolves. The
  // list lives in @pendi/types because a caller needs it without this package;
  // app.css decides it. This is the seam where those two meet.
  it("agrees with DARK_APPEARANCE_THEMES", () => {
    expect([...DARK_APPEARANCE_THEMES].sort()).toEqual(extracted.darkThemes);
  });
});
