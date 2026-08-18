// Reading app.css the way a browser reads it, so code with no browser can still
// know what a theme looks like.
//
// **app.css stays the source of truth. This file is the only thing allowed to
// know that.** `@pendi/card-images` reads the generated table
// (`theme-tokens.generated.ts`), never the stylesheet — and the table is
// regenerated and re-checked by `theme-tokens.test.ts`, which fails the moment
// app.css and the table disagree. That is the anti-drift mechanism in full: one
// parser, used by both the generator and the verifier, so "the table is stale"
// and "the test passes" cannot both be true.
//
// It lives in the engine because `@pendi/ui` needs the same reading for a
// different question: `token-contrast.test.ts` evaluates the cascade to measure
// what every theme × accent pairing ACTUALLY ships and holds it to its contrast
// floor. Two parsers would mean the stylesheet had two meanings.
//
// The alternative — transcribing thirty-odd colours per theme by hand — was
// rejected for the obvious reason and a less obvious one. app.css does not
// state a theme's palette in one place: `light` declares twenty surface tokens
// and inherits every kind/energy/lens hue from the bare `:root` block, and the
// accent blocks lift five of the seven accents on dark families and leave the
// other two alone. A transcription is therefore a manual CASCADE EVALUATION,
// which is exactly the kind of thing a person gets right once and never again.
//
// So this evaluates the cascade properly rather than pattern-matching it: match
// each rule against a simulated `<html>` element, order the matches by
// specificity and then by source position, and let later declarations win. It
// is a very small subset of CSS — the only selectors that survive
// {@link parseRootSelector} are compounds on `:root` with no combinator — but
// within that subset it is the real algorithm, not an approximation of it.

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
  /** Class + attribute + pseudo-class count — CSS specificity's middle column,
   *  which is the only one that varies among these selectors. */
  specificity: number;
}

export interface ExtractedTokens {
  /** Every concrete theme's full palette, EXCLUDING the accent-owned tokens. */
  themes: Record<string, TokenMap>;
  /** Each accent's `--primary` family, on a light and a dark family theme. */
  accents: Record<string, { light: TokenMap; dark: TokenMap }>;
  /** What a `data-style` adds on top of a theme. Theme-independent by design;
   *  {@link extractTokens} proves that rather than trusting it. */
  styles: Record<string, TokenMap>;
  /** Each `data-app-font`'s two family stacks, as authored. */
  fonts: Record<string, { sans: string; display: string }>;
  /** The `@theme inline` aliases — `color-primary` → `var(--primary)` — which
   *  is how a `var(--color-kind-work)` written by a chart model resolves. */
  aliases: TokenMap;
  /** Themes whose rules carry `.dark`, sorted. The dark family, read off the
   *  stylesheet instead of remembered. */
  darkThemes: string[];
  /** Every `data-theme` value app.css defines a block for, sorted. */
  themeNames: string[];
  /** Every `data-accent` value app.css defines a block for, sorted. */
  accentNames: string[];
}

/**
 * The real cascade, as a function of the element's state.
 *
 * Exposed so that `theme.ts`'s collapsed three-layer merge — theme, then
 * accent, then style — can be CHECKED against the algorithm it is a shortcut
 * for, across every combination, instead of being trusted because it happens to
 * agree today. The layers are disjoint only by an accident of how app.css is
 * currently written, and {@link extractTokens}'s own guards exist because that
 * kind of accident is exactly what changes.
 */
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

/**
 * A compound selector on `:root`, or nothing.
 *
 * Rejecting everything else is the load-bearing part. app.css contains a great
 * many rules like `:root[data-style='neobrutalist'] .border-input:not(…)` —
 * real rules, but ones that style a DESCENDANT and declare nothing about the
 * root element's custom properties. Letting one through would import a control's
 * border width into a theme's palette.
 */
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
 * At-rules other than `@theme` are skipped WHOLE. That is deliberate and not
 * laziness: `@layer base` contains a second `:root[data-theme='contrast']`
 * block declaring scrollbar tints, and `@media`/`@utility` bodies contain
 * further nested rules. None of them carry palette, and descending into them
 * would mean implementing layer precedence to get the same answer.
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
    // Found a block: find its matching close brace.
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
 * `--primary-mark` is the accent corrected to clear 3:1 on the active theme's
 * `--background` (see `ensureContrast`). Its value is a function of the theme
 * AND the accent, so app.css states it on compound
 * `:root[data-theme=…][data-accent=…]` selectors — which means it reaches this
 * guard through the `data-accent` half of the compound.
 *
 * It is not carried because {@link ExtractedTokens.accents} is keyed by accent
 * alone, sampled on dawn and dusk. Storing `--primary-mark` there would hand a
 * card drawn on Sand the value computed for Dawn — wrong on five of the seven
 * themes, and wrong silently. `@pendi/card-images` therefore derives its own
 * mark with `CardTheme.markOf`, which is per-theme correct by construction, and
 * `card-legibility.test.ts` holds the two to the same floor.
 *
 * This list stays EXACT and short on purpose. It is not a general escape
 * hatch: a typo like `--primary-marc`, or a genuinely new accent-owned colour,
 * still throws the way it always did.
 */
const ACCENT_DERIVED_TOKENS = ["primary-mark"] as const;

/** The two tokens a `data-app-font` block is allowed to move. */
const FONT_TOKENS = ["font-sans", "font-display"] as const;

/**
 * A colour written out rather than derived.
 *
 * Matches `#abc`, `rgb(`, `oklch(`, `lab(` and friends — a colour FUNCTION CALL
 * or a hex literal. It deliberately does not match the word `oklab` inside
 * `color-mix(in oklab, …)`, which is an interpolation space and not a colour,
 * because that idiom is exactly the derived form we want to allow.
 */
const LITERAL_COLOR =
  /#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\(/i;

/**
 * Every axis narrower than a theme declares only the tokens it owns.
 *
 * This is the guard that keeps {@link extractTokens}'s promise honest for the
 * axes whose extraction is a PICK rather than a full capture. A theme block is
 * captured wholesale, so a new token in one simply appears. An accent block is
 * mined for three named tokens and an app-font block for two — so a stray
 * `--accent-tint` under `[data-accent='sage']` was silently dropped on the
 * floor: absent from themes, accents, styles and aliases alike, and a card
 * asking for it would throw on a colour the browser draws perfectly well.
 *
 * Failing loudly here is the difference between "the table is incomplete" being
 * a build error and being a render-time 500 on somebody's card.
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

/**
 * The whole design system's colour, read out of app.css.
 *
 * Throws rather than returning something plausible if the stylesheet stops
 * looking like itself — an empty theme list, or a `data-style` that turns out
 * to carry a palette after all. A generator that silently produces a table with
 * one theme missing is worse than one that fails, because the missing theme
 * renders as somebody else's colours instead of as an error.
 */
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
    // A theme is computed with NO accent in the element state, so none of the
    // `[data-theme][data-accent]` overrides match and `--primary-mark` here is
    // always the `:root` identity, `var(--primary)` — i.e. the UNCORRECTED
    // accent, which is exactly the value the token exists to replace. Carrying
    // it would hand every card a mark that silently undoes the correction on
    // the 14 pairings that need it. It cannot be fixed by picking a better
    // sample either: the value is a function of BOTH axes and this map is keyed
    // by one, which is the same reason `pick` does not carry it per accent.
    // `--kind-*-mark` is deliberately NOT dropped: a kind's correction depends
    // only on the theme's own paper, so a theme-keyed map states it exactly.
    for (const token of ACCENT_DERIVED_TOKENS) delete all[token];
    themes[theme] = all;
  }

  const accents: ExtractedTokens["accents"] = {};
  for (const accent of [...accentNames].sort()) {
    // A light-family theme and a dark-family one, so the `.dark:root[data-accent]`
    // lift is captured for the five accents that take one and the other two
    // come back identical — which is exactly what the stylesheet says.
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

  // A style is meant to be colourless — DESIGN.md: "a style may not name a
  // color… anything in a style block that names a literal color is a bug", and
  // the edge is DERIVED from the active theme's own foreground.
  //
  // That needs BOTH halves, and the first draft shipped only one. Cross-theme
  // agreement is necessary — a style whose value varies per theme is dragging a
  // palette around — but it is nowhere near sufficient, because it compares
  // AUTHORED STRINGS: `--border: #000` is identical on all seven themes and
  // sails straight through. So the literal check is what actually enforces the
  // rule, and the agreement check now only claims what it can prove.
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
