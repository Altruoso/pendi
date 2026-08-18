// One person's appearance, resolved into something a card can draw with.
//
// A card body never touches the token table and never converts a colour. It
// asks this object, in the same vocabulary the Svelte components use —
// `t.token('kind-rest')`, `t.color('color-mix(in oklch, var(--kind-work) 45%,
// var(--color-primary))')` — and gets sRGB back. That is what keeps a card
// honest: the strings a card writes are the strings app.css and the chart
// models already speak, so a card cannot express a colour the app could not.

import {
  type AppearancePrefs,
  type AppearanceStyle,
  type ConcreteAppearanceTheme,
  isDarkAppearanceTheme,
  resolveConcreteTheme,
} from "@pendi/types";
import {
  ensureContrast,
  formatRgba,
  type Rgba,
  resolveColor,
  resolveRgba,
  type TokenLookup,
} from "@pendi/engine";
import { CARD_FONT_FAMILIES } from "./fonts.js";
import {
  ACCENT_TOKENS,
  STYLE_TOKENS,
  THEME_ALIASES,
  THEME_TOKENS,
} from "./theme-tokens.generated.js";

/** The browser default this package converts `rem` against. Cards are drawn at
 *  a fixed logical size, so there is no user font scaling to honour here. */
const ROOT_FONT_PX = 16;

function remToPx(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const n = Number.parseFloat(value);
  if (Number.isNaN(n)) return fallback;
  if (value.trim().endsWith("rem")) return n * ROOT_FONT_PX;
  if (value.trim().endsWith("px")) return n;
  return fallback;
}

export interface CardTheme {
  /** The appearance this was built from, unchanged. */
  readonly appearance: AppearancePrefs;
  /** The palette actually in effect — `system` already resolved. */
  readonly theme: ConcreteAppearanceTheme;
  readonly style: AppearanceStyle;
  /** True for the themes that carry `dark` on `<html>`. Cards use it for the
   *  judgement calls a token cannot make: how heavy a shadow, how much a hairline
   *  needs lifting off its surface. */
  readonly isDark: boolean;

  /** Evaluate any app.css colour expression to sRGB. */
  color(value: string): string;
  /** `color('var(--name)')`, for the common case. */
  token(name: string): string;
  /** The same value, unformatted — for a card that needs to compare or blend. */
  rgba(value: string): Rgba;
  /** The raw authored value, before colour resolution (e.g. to read `--radius`). */
  raw(name: string): string | undefined;

  /** `--radius`, in px, with the style axis applied. */
  readonly radius: number;
  /** The uniform edge width this style draws on a CONTROL — a chip, a swatch,
   *  a small tile. Containers take {@link CardTheme.containerEdge} instead. */
  readonly borderWidth: number;
  /**
   * The per-side edge of a container surface, in px.
   *
   * Not a single width, because the neobrutalist axis is defined by
   * DISPLACEMENT rather than by thickness: app.css gives a container at the
   * `rounded-xl`/`rounded-2xl` tier 2px on the near sides and **4px on the
   * right and bottom**, so the outline itself does what an offset shadow does
   * elsewhere. Drawing a uniform 2px instead is the recolour reading of the
   * style — a thicker line and tighter corners, with the one property that
   * makes it that style left out.
   *
   * It lives on the theme, not in a card, so the next card inherits the rule
   * instead of re-deciding it.
   */
  readonly containerEdge: {
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    readonly left: number;
  };
  /**
   * The colour of a card image's OUTER edge.
   *
   * Deliberately not `--border`. That token is tuned for a surface sitting on a
   * known `--background` inside the app; a card image is an opaque rectangle
   * dropped onto a surface this package cannot see and does not control, and at
   * Dawn's hairline (1.29:1 against white) the boundary of the picture simply
   * is not there. So the default style derives a stronger edge from the theme's
   * own foreground — the same composable move the neobrutalist axis makes, and
   * for the same reason — while neobrutalist keeps its own ink, which is
   * already heavier.
   *
   * `card-legibility.test.ts` holds it to 3:1 against the card's own background
   * in every theme, so the picture always reads as a bounded object.
   */
  readonly edgeColor: string;
  /**
   * The accent, as a MARK on this card's own surface.
   *
   * Reach for this for a bar, a dot, a big numeral — anything drawn IN the
   * accent on the card background. `token('primary')` stays the raw accent and
   * remains correct for a filled surface with `--primary-foreground` on top,
   * which is what app.css tunes it for.
   *
   * The difference is real and not defensive: the person picks a theme and an
   * accent independently, so the pair is a combination nobody hand-tuned, and
   * `--primary` on `--background` measures 1.73:1 for Honey on Sand. This is
   * that colour moved in lightness only — same hue, same chroma — until it
   * clears WCAG's 3:1 for a graphical object or large text. See
   * {@link ensureContrast}.
   */
  readonly mark: string;
  /**
   * Any **opaque** colour, moved in lightness only until it is legible as a
   * mark on this card's own paper. {@link CardTheme.mark} is exactly
   * `markOf('var(--primary)')`.
   *
   * **Opaque is a precondition, not a detail.** {@link contrastRatio} is
   * documented for two opaque colours and ignores alpha entirely, so a
   * translucent input is measured as though it were solid: `markOf` would hand
   * back `rgba(255,0,0,0.3)` untouched, reporting 3.597:1 for something that
   * composites over the card's paper at roughly 1.3:1. Nothing in this package
   * passes one today — every `--kind-*` and `--primary` value is opaque, and
   * app.css's translucent tokens are scrims rather than marks — but the
   * guarantee is about the argument, not about today's callers. Composite
   * against the background first, or do not use this.
   *
   * **The accent is not the only family that needs this.** The `--kind-*` hues
   * are tuned as soft block tints inside the app, where they sit under text and
   * beside an icon rather than carrying meaning alone; as a solid mark on
   * `--background` **6 of the 42 theme × kind pairings fall below 3:1**, all of
   * them on the two lightest themes and including the shipped default — Dawn's
   * `--kind-break` measures **2.49:1**, `--kind-movement` 2.65, `--kind-connection`
   * 2.74 and `--kind-personal` 2.76, with Light's break at 2.77 and movement at
   * 2.94. That is the same failure, on a different family, with the same remedy,
   * so it gets the same one function rather than a second hand-tuned table.
   *
   * Hue and chroma are preserved; see {@link ensureContrast}.
   */
  markOf(value: string): string;
  /** Font family names to put in a satori `style.fontFamily`. */
  readonly fonts: { readonly sans: string; readonly display: string };
}

/**
 * The floor a mark on the card surface has to clear.
 *
 * 3:1 — WCAG 2.2's non-text contrast bar for a graphical object, and its
 * large-text bar, which the readout numeral (28px semibold) sits above.
 */
export const MARK_MIN_CONTRAST = 3;

/**
 * How much of the theme's foreground the default style's outer edge carries.
 *
 * Chosen as the lowest value that clears 3:1 against the card background on
 * every one of the seven themes; the binding case is Dawn, whose paper and ink
 * are the closest pair in the system.
 */
const EDGE_FOREGROUND_MIX = 55;

/**
 * Build the drawing context for a person.
 *
 * The layering is app.css's own cascade, collapsed: theme palette, then the
 * accent's `--primary` family (light or dark depending on the theme's family,
 * which is why {@link isDarkAppearanceTheme} is a fact about the stylesheet and
 * not a preference), then the style's derived overrides last — the style has to
 * win because its `--border` is computed FROM the theme's `--foreground`.
 */
export function cardTheme(appearance: AppearancePrefs): CardTheme {
  const theme = resolveConcreteTheme(appearance);
  const isDark = isDarkAppearanceTheme(theme);
  const tokens: Record<string, string> = {
    ...THEME_TOKENS[theme],
    ...ACCENT_TOKENS[appearance.accent][isDark ? "dark" : "light"],
    ...STYLE_TOKENS[appearance.style],
  };
  const lookup: TokenLookup = (name) => tokens[name] ?? THEME_ALIASES[name];

  const families = CARD_FONT_FAMILIES[appearance.appFont];
  const neobrutalist = appearance.style === "neobrutalist";

  // One implementation for every family that gets drawn as a mark, so the
  // accent and the kind hues can never be corrected by two different rules.
  const markOf = (value: string): string =>
    formatRgba(
      ensureContrast(
        resolveRgba(value, lookup),
        resolveRgba("var(--background)", lookup),
        MARK_MIN_CONTRAST,
      ),
    );

  return {
    appearance,
    theme,
    style: appearance.style,
    isDark,
    color: (value) => resolveColor(value, lookup),
    token: (name) => resolveColor(`var(--${name})`, lookup),
    rgba: (value) => resolveRgba(value, lookup),
    raw: (name) => lookup(name),
    radius: remToPx(tokens.radius, 12),
    // app.css's neobrutalist axis doubles every `.border` to 2px; the default
    // style is Tailwind's hairline. Nothing else on the axis is a width.
    borderWidth: neobrutalist ? 2 : 1,
    // The 2/4/4/2 of app.css's container rule, or a plain hairline.
    containerEdge: neobrutalist
      ? { top: 2, right: 4, bottom: 4, left: 2 }
      : { top: 1, right: 1, bottom: 1, left: 1 },
    edgeColor: neobrutalist
      ? resolveColor("var(--border)", lookup)
      : resolveColor(
          `color-mix(in oklab, var(--foreground) ${EDGE_FOREGROUND_MIX}%, var(--background))`,
          lookup,
        ),
    mark: markOf("var(--primary)"),
    markOf,
    fonts: families,
  };
}
