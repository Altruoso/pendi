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
  type Rgba,
  resolveColor,
  resolveRgba,
  type TokenLookup,
} from "./color.js";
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
  /** The edge width this style draws, in px. */
  readonly borderWidth: number;
  /** Font family names to put in a satori `style.fontFamily`. */
  readonly fonts: { readonly sans: string; readonly display: string };
}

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
    borderWidth: appearance.style === "neobrutalist" ? 2 : 1,
    fonts: families,
  };
}
