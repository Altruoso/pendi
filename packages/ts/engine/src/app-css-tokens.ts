// Reading app.css the way a browser reads it, so code with no browser can still
// know what a theme looks like.
//
// **app.css stays the source of truth and this file is the only thing allowed to
// know that.** card-images reads the generated table
// (`theme-tokens.generated.ts`), never the stylesheet, and one parser serves both
// the generator and `theme-tokens.test.ts`'s verifier — so "the table is stale"
// and "the test passes" cannot both be true. @pendi/ui evaluates the same
// cascade to measure what each theme × accent pairing actually ships; two
// parsers would give the stylesheet two meanings.
//
// It evaluates the cascade rather than pattern-matching it — match each rule
// against a simulated `<html>`, order by specificity then source position, let
// later declarations win — because app.css never states a palette in one place:
// `light` inherits every kind/energy/lens hue from the bare `:root` block, and
// the accent blocks lift five of the seven accents on dark families. Reading it
// any other way is a manual cascade evaluation. A very small subset of CSS (see
// {@link parseRootSelector}), but within it the real algorithm.

/** One `--token: value` set, keyed WITHOUT the leading `--`. */
export type TokenMap = Record<string, string>;

/** The simulated `<html>` whose computed custom properties we want. */
export interface ElementState {
  theme?: string;
  accent?: string;
  style?: string;
  appFont?: string;
  /** Whether `<html>` carries the `dark` class, which the dark-family themes do. */
  dark: boolean;
}

interface Rule {
  /** Position in the stylesheet; the tie-breaker after specificity. */
  index: number;
  selectors: ParsedSelector[];
  decls: TokenMap;
}

interface ParsedSelector {
  /** Requires the `dark` class on the same element. */
  needsDark: boolean;
  /** `data-*` attributes the element must carry, exactly. */
  attrs: Record<string, string>;
  /** CSS specificity's MIDDLE column (class + attribute + pseudo-class count),
   *  the only one that varies among these selectors. */
  specificity: number;
}

export interface ExtractedTokens {
  /** Every concrete theme's full palette, EXCLUDING the accent-owned tokens. */
  themes: Record<string, TokenMap>;
  /** Each accent's `--primary` family, on a light and a dark family theme. */
  accents: Record<string, { light: TokenMap; dark: TokenMap }>;
  /** What a `data-style` adds on top of a theme. Theme-independent by design,
   *  which {@link extractTokens} proves rather than trusts. */
  styles: Record<string, TokenMap>;
  /** Each `data-app-font`'s two family stacks, as authored. */
  fonts: Record<string, { sans: string; display: string }>;
  /** The `@theme inline` aliases — `color-primary` → `var(--primary)` — which
   *  is how a `var(--color-kind-work)` written by a chart model resolves. */
  aliases: TokenMap;
  /** Themes whose rules carry `.dark`, sorted — the dark family read off the
   *  stylesheet rather than remembered. */
  darkThemes: string[];
  /** Every `data-theme` value app.css defines a block for, sorted. */
  themeNames: string[];
  /** Every `data-accent` value app.css defines a block for, sorted. */
  accentNames: string[];
}

/** The real cascade, as a function of the element's state. Exposed so
 *  `theme.ts`'s collapsed theme→accent→style merge can be CHECKED against the
 *  algorithm it shortcuts — those layers are disjoint only by an accident of how
 *  app.css is written today. */
export function stylesheetCascade(
  css: string,
): (state: ElementState) => TokenMap {
  const { rules } = collectRules(stripComments(css));
  return (state) => computeTokens(rules, state);
}

/** Strip `/* … *&#47;` comments so a token inside prose can't be parsed as a rule. */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** A compound selector on `:root`, or nothing. **Rejecting everything else is
 *  the load-bearing part**: app.css is full of rules like
 *  `:root[data-style='neobrutalist'] .border-input:not(…)`, and letting one
 *  through would import a control's border width into a theme's palette. */
function parseRootSelector(raw: string): ParsedSelector | null {
  const sel = raw.trim();
  const match = /^(\.dark)?:root((?:\[[a-z-]+='[a-z]+'\])*)$/.exec(sel);
  if (!match) return null;
  const needsDark = Boolean(match[1]);
  const attrs: Record<string, string> = {};
  let count = 1; // `:root` itself
  if (needsDark) count += 1;
  for (const attr of match[2].matchAll(/\[([a-z-]+)='([a-z]+)'\]/g)) {
    attrs[attr[1]] = attr[2];
    count += 1;
  }
  return { needsDark, attrs, specificity: count };
}

/** Split a declaration body on top-level `;`, so `oklch(… / 0.55)` survives. */
function parseDeclarations(body: string): TokenMap {
  const decls: TokenMap = {};
  let depth = 0;
  let start = 0;
  const pieces: string[] = [];
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === ";" && depth === 0) {
      pieces.push(body.slice(start, i));
      start = i + 1;
    }
  }
  pieces.push(body.slice(start));
  for (const piece of pieces) {
    const colon = piece.indexOf(":");
    if (colon === -1) continue;
    const name = piece.slice(0, colon).trim();
    if (!name.startsWith("--")) continue;
    decls[name.slice(2)] = piece
      .slice(colon + 1)
      .trim()
      .replace(/\s+/g, " ");
  }
  return decls;
}

/**
 * Walk the stylesheet's top level, collecting the rules that declare custom
 * properties on the root element, plus the `@theme inline` block.
 *
 * **At-rules other than `@theme` are skipped WHOLE, deliberately.** `@layer
 * base` holds a second `:root[data-theme='contrast']` block of scrollbar tints
 * and `@media`/`@utility` bodies nest further rules; none carry palette, and
 * descending would mean implementing layer precedence to reach the same answer.
 */
function collectRules(css: string): { rules: Rule[]; aliases: TokenMap } {
  const rules: Rule[] = [];
  let aliases: TokenMap = {};
  let selectorBuf = "";
  let i = 0;
  let index = 0;
  while (i < css.length) {
    const ch = css[i];
    if (ch === ";") {
      // A top-level statement (`@import …;`), not a block.
      selectorBuf = "";
      i++;
      continue;
    }
    if (ch !== "{") {
      selectorBuf += ch;
      i++;
      continue;
    }
    let depth = 1;
    let j = i + 1;
    while (j < css.length && depth > 0) {
      if (css[j] === "{") depth++;
      else if (css[j] === "}") depth--;
      j++;
    }
    const body = css.slice(i + 1, j - 1);
    const selectorText = selectorBuf.trim();
    selectorBuf = "";
    i = j;
    if (selectorText.startsWith("@")) {
      if (/^@theme\b/.test(selectorText)) {
        aliases = { ...aliases, ...parseDeclarations(body) };
      }
      continue;
    }
    const selectors = selectorText
      .split(",")
      .map(parseRootSelector)
      .filter((s): s is ParsedSelector => s !== null);
    if (selectors.length === 0) continue;
    const decls = parseDeclarations(body);
    if (Object.keys(decls).length === 0) continue;
    rules.push({ index: index++, selectors, decls });
  }
  return { rules, aliases };
}

/** Does any of a rule's selectors match the simulated element? */
function ruleSpecificity(rule: Rule, state: ElementState): number | null {
  let best: number | null = null;
  for (const sel of rule.selectors) {
    if (sel.needsDark && !state.dark) continue;
    let ok = true;
    for (const [attr, want] of Object.entries(sel.attrs)) {
      const have =
        attr === "data-theme"
          ? state.theme
          : attr === "data-accent"
            ? state.accent
            : attr === "data-style"
              ? state.style
              : attr === "data-app-font"
                ? state.appFont
                : undefined;
      if (have !== want) {
        ok = false;
        break;
      }
    }
    if (ok && (best === null || sel.specificity > best)) best = sel.specificity;
  }
  return best;
}

/** The custom properties computed on an element in the given state. */
function computeTokens(rules: Rule[], state: ElementState): TokenMap {
  const matched: { spec: number; index: number; decls: TokenMap }[] = [];
  for (const rule of rules) {
    const spec = ruleSpecificity(rule, state);
    if (spec !== null)
      matched.push({ spec, index: rule.index, decls: rule.decls });
  }
  matched.sort((a, b) => a.spec - b.spec || a.index - b.index);
  const out: TokenMap = {};
  for (const m of matched) Object.assign(out, m.decls);
  return out;
}

/** Tokens present in `next` that `base` does not have, or has differently. */
function diffTokens(base: TokenMap, next: TokenMap): TokenMap {
  const out: TokenMap = {};
  for (const [key, value] of Object.entries(next)) {
    if (base[key] !== value) out[key] = value;
  }
  return out;
}

/** The accent-owned tokens, which belong to `accents` and not to a theme. */
const ACCENT_TOKENS = ["primary", "primary-foreground", "ring"] as const;

/**
 * Tokens an accent block may legitimately declare that this extractor
 * deliberately does NOT carry.
 *
 * `--primary-mark` (see `ensureContrast`) is a function of the theme AND the
 * accent, while {@link ExtractedTokens.accents} is keyed by accent alone, so
 * storing it would hand a card drawn on Sand the value computed for Dawn —
 * silently. card-images derives its own with `CardTheme.markOf` instead.
 *
 * **This list stays EXACT and short: it is not an escape hatch.** A typo like
 * `--primary-marc`, or a genuinely new accent-owned colour, still throws.
 */
const ACCENT_DERIVED_TOKENS = ["primary-mark"] as const;

/** The two tokens a `data-app-font` block is allowed to move. */
const FONT_TOKENS = ["font-sans", "font-display"] as const;

/** A colour written out rather than derived: a hex literal or a colour FUNCTION
 *  CALL. The trailing `(` is what keeps `color-mix(in oklab, …)` — an
 *  interpolation space, and the derived form we want — from matching. */
const LITERAL_COLOR =
  /#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\(/i;

/**
 * Every axis narrower than a theme declares only the tokens it owns.
 *
 * A theme block is captured wholesale, so a new token in one simply appears. An
 * accent block is MINED for named tokens and an app-font block for two, so a
 * stray `--accent-tint` under `[data-accent='sage']` would land nowhere at all
 * and a card asking for it would throw on a colour the browser draws fine.
 * Failing here makes that a build error instead of a render-time 500.
 */
function assertAxisOwnsOnly(
  rules: Rule[],
  attr: string,
  allowed: readonly string[],
): void {
  const permitted = new Set<string>(allowed);
  for (const rule of rules) {
    if (!rule.selectors.some((sel) => sel.attrs[attr] !== undefined)) continue;
    for (const name of Object.keys(rule.decls)) {
      if (!permitted.has(name)) {
        throw new Error(
          `extract-tokens: a [${attr}] block declares --${name}, which this extractor does not carry (it mines only ${allowed
            .map((a) => `--${a}`)
            .join(
              ", ",
            )}). Either move the declaration to a theme block, or teach the extractor to carry it — leaving it here drops it silently.`,
        );
      }
    }
  }
}

/** The whole design system's colour, read out of app.css. **Throws rather than
 *  returning something plausible** when the stylesheet stops looking like
 *  itself: a table with one theme missing renders as somebody else's colours
 *  instead of as an error. */
export function extractTokens(css: string): ExtractedTokens {
  const { rules, aliases } = collectRules(stripComments(css));

  const themeNames = new Set<string>();
  const accentNames = new Set<string>();
  const styleNames = new Set<string>(["default"]);
  const fontNames = new Set<string>(["default"]);
  const darkThemes = new Set<string>();
  for (const rule of rules) {
    for (const sel of rule.selectors) {
      const theme = sel.attrs["data-theme"];
      if (theme) {
        themeNames.add(theme);
        if (sel.needsDark) darkThemes.add(theme);
      }
      if (sel.attrs["data-accent"]) accentNames.add(sel.attrs["data-accent"]);
      if (sel.attrs["data-style"]) styleNames.add(sel.attrs["data-style"]);
      if (sel.attrs["data-app-font"]) fontNames.add(sel.attrs["data-app-font"]);
    }
  }
  if (themeNames.size === 0 || accentNames.size === 0) {
    throw new Error(
      "extract-tokens: found no data-theme or data-accent blocks — app.css is not shaped the way this parser expects",
    );
  }

  assertAxisOwnsOnly(rules, "data-accent", [
    ...ACCENT_TOKENS,
    ...ACCENT_DERIVED_TOKENS,
  ]);
  assertAxisOwnsOnly(rules, "data-app-font", FONT_TOKENS);

  const themes: Record<string, TokenMap> = {};
  for (const theme of [...themeNames].sort()) {
    const all = computeTokens(rules, {
      theme,
      style: "default",
      appFont: "default",
      dark: darkThemes.has(theme),
    });
    for (const token of ACCENT_TOKENS) delete all[token];
    // With NO accent in the element state no `[data-theme][data-accent]`
    // override matches, so `--primary-mark` here is the `:root` identity — the
    // UNCORRECTED accent, the very value the token exists to replace.
    // `--kind-*-mark` is deliberately NOT dropped: a kind's correction depends
    // only on the theme's own paper, so a theme-keyed map states it exactly.
    for (const token of ACCENT_DERIVED_TOKENS) delete all[token];
    themes[theme] = all;
  }

  const accents: ExtractedTokens["accents"] = {};
  for (const accent of [...accentNames].sort()) {
    // One light-family theme and one dark, so the `.dark:root[data-accent]` lift
    // is captured where the stylesheet applies one.
    const pick = (state: ElementState): TokenMap => {
      const all = computeTokens(rules, state);
      const out: TokenMap = {};
      for (const token of ACCENT_TOKENS) {
        if (all[token] !== undefined) out[token] = all[token];
      }
      return out;
    };
    accents[accent] = {
      light: pick({ theme: "dawn", accent, style: "default", dark: false }),
      dark: pick({ theme: "dusk", accent, style: "default", dark: true }),
    };
  }

  // A style is colourless (DESIGN.md §Style), and it takes BOTH checks below.
  // Cross-theme agreement is necessary but nowhere near sufficient, because it
  // compares AUTHORED STRINGS: `--border: #000` is identical on all seven themes
  // and sails through. The literal-colour check is what enforces the rule.
  const styles: Record<string, TokenMap> = {};
  for (const style of [...styleNames].sort()) {
    let agreed: TokenMap | null = null;
    for (const theme of Object.keys(themes)) {
      const dark = darkThemes.has(theme);
      const base = computeTokens(rules, { theme, style: "default", dark });
      const withStyle = computeTokens(rules, { theme, style, dark });
      const delta = diffTokens(base, withStyle);
      if (agreed === null) agreed = delta;
      else if (JSON.stringify(agreed) !== JSON.stringify(delta)) {
        throw new Error(
          `extract-tokens: data-style='${style}' resolves differently on '${theme}' than on another theme, so it is theme-DEPENDENT. A style axis is structural, not chromatic — see app.css §"Style axis".`,
        );
      }
    }
    for (const [name, value] of Object.entries(agreed ?? {})) {
      if (LITERAL_COLOR.test(value)) {
        throw new Error(
          `extract-tokens: data-style='${style}' names a literal colour in --${name}: "${value}". A style must DERIVE its colours from the active theme (color-mix over var(--foreground)/var(--background)), or it stops composing with the other six themes — see DESIGN.md §Style.`,
        );
      }
    }
    styles[style] = agreed ?? {};
  }

  const fonts: ExtractedTokens["fonts"] = {};
  for (const font of [...fontNames].sort()) {
    const all = computeTokens(rules, {
      theme: "dawn",
      style: "default",
      appFont: font,
      dark: false,
    });
    fonts[font] = {
      sans: all["font-sans"] ?? "",
      display: all["font-display"] ?? "",
    };
  }

  return {
    themes,
    accents,
    styles,
    fonts,
    aliases,
    darkThemes: [...darkThemes].sort(),
    themeNames: [...themeNames].sort(),
    accentNames: [...accentNames].sort(),
  };
}
