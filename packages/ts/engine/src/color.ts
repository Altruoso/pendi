// Turning what app.css says into a number something can fill with.
//
// Pendi's colour language is written in OKLCH, and the pure chart models emit
// their colours as CSS strings — `cycleDonutModel` hands back
// `var(--kind-rest)` for sleep and
// `color-mix(in oklch, var(--kind-work) 45%, var(--color-primary))` for a
// project block. Those strings are the models' actual output, not a stand-in
// for one, so anything that cannot evaluate them cannot draw the donut without
// a second colour table that would immediately disagree with the app's.
//
// Hence this file: `var()` dereferencing, `oklch()`, `color-mix()` and the
// ordinary sRGB notations, evaluated to sRGB. It is a small, closed subset —
// exactly what app.css and the chart models use — and it throws on anything
// outside it rather than guessing, because a colour that silently resolves to
// black is a bug nobody sees until it ships.
//
// **It lives in the engine because two packages need the same answer.**
// `@pendi/card-images` resolves these strings to rasterise a card on a server,
// and `@pendi/ui` measures them to prove app.css's own tokens clear their
// contrast floors. {@link ensureContrast} in particular is the ONE correction
// rule behind both the accent and the `--kind-*` family; a second copy of it
// beside the stylesheet is precisely the drift this package exists to prevent.
//
// Everything here is pure and framework-free.

/** sRGB with gamma applied, channels 0-1, plus straight (non-premultiplied) alpha. */
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** Look a custom property up by name (no leading `--`), or return undefined. */
export type TokenLookup = (name: string) => string | undefined;

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);

// ── OKLab ⇄ sRGB ────────────────────────────────────────────────────────────
// Björn Ottosson's matrices. sRGB transfer function, not the linear-light
// approximation: the difference is visible at the lightnesses Pendi's themes
// actually use (0.24 for Dusk's background, 0.97 for Contrast's paper).

const srgbToLinear = (c: number): number =>
  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;

const linearToSrgb = (c: number): number =>
  c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;

/** Perceptual coordinates. Exported because "are these two marks far enough
 *  apart to tell apart" is a question only a perceptual space can answer, and a
 *  test re-deriving the matrices would be a second copy of them. */
export interface Oklab {
  L: number;
  a: number;
  b: number;
}

function oklabToLinearRgb(lab: Oklab): { r: number; g: number; b: number } {
  const l = (lab.L + 0.3963377774 * lab.a + 0.2158037573 * lab.b) ** 3;
  const m = (lab.L - 0.1055613458 * lab.a - 0.0638541728 * lab.b) ** 3;
  const s = (lab.L - 0.0894841775 * lab.a - 1.291485548 * lab.b) ** 3;
  return {
    r: 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    b: -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  };
}

function linearRgbToOklab(rgb: { r: number; g: number; b: number }): Oklab {
  const l = Math.cbrt(
    0.4122214708 * rgb.r + 0.5363325363 * rgb.g + 0.0514459929 * rgb.b,
  );
  const m = Math.cbrt(
    0.2119034982 * rgb.r + 0.6806995451 * rgb.g + 0.1073969566 * rgb.b,
  );
  const s = Math.cbrt(
    0.0883024619 * rgb.r + 0.2817188376 * rgb.g + 0.6299787005 * rgb.b,
  );
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

const inGamut = (rgb: { r: number; g: number; b: number }): boolean =>
  rgb.r >= -1e-4 &&
  rgb.r <= 1 + 1e-4 &&
  rgb.g >= -1e-4 &&
  rgb.g <= 1 + 1e-4 &&
  rgb.b >= -1e-4 &&
  rgb.b <= 1 + 1e-4;

/**
 * OKLCH to sRGB, reducing chroma rather than clipping channels when the colour
 * does not fit.
 *
 * Clipping each channel independently is the cheap answer and it shifts hue:
 * a saturated orange whose red channel clips reads as a different orange, and
 * Pendi has a whole theme (`sand`) built on deliberately high chroma. Halving
 * the chroma toward the same lightness keeps the hue and only spends what has
 * to be spent, which is what a browser does too.
 */
export function oklchToRgba(L: number, C: number, H: number, alpha = 1): Rgba {
  const rad = (H * Math.PI) / 180;
  const toRgb = (chroma: number) =>
    oklabToLinearRgb({
      L,
      a: chroma * Math.cos(rad),
      b: chroma * Math.sin(rad),
    });
  let linear = toRgb(C);
  if (!inGamut(linear)) {
    let lo = 0;
    let hi = C;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(toRgb(mid))) lo = mid;
      else hi = mid;
    }
    linear = toRgb(lo);
  }
  return {
    r: clamp01(linearToSrgb(linear.r)),
    g: clamp01(linearToSrgb(linear.g)),
    b: clamp01(linearToSrgb(linear.b)),
    a: clamp01(alpha),
  };
}

/** sRGB to OKLab. Alpha is dropped — these are coordinates for an opaque
 *  colour, exactly as {@link contrastRatio} assumes. */
export const rgbaToOklab = (c: Rgba): Oklab =>
  linearRgbToOklab({
    r: srgbToLinear(c.r),
    g: srgbToLinear(c.g),
    b: srgbToLinear(c.b),
  });

/**
 * Euclidean distance in OKLab — how far apart two marks look.
 *
 * The space is near-perceptually-uniform, so one threshold means the same thing
 * whatever the hues, which is what makes "these six kinds stay tellable apart"
 * an assertion rather than a hope.
 */
export function oklabDistance(a: Rgba, b: Rgba): number {
  const x = rgbaToOklab(a);
  const y = rgbaToOklab(b);
  return Math.hypot(x.L - y.L, x.a - y.a, x.b - y.b);
}

// ── Parsing ─────────────────────────────────────────────────────────────────

/** Split on top-level commas — `oklch(…)` and nested `color-mix(…)` survive. */
function splitTop(input: string, separator = ","): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === separator && depth === 0) {
      out.push(input.slice(start, i));
      start = i + 1;
    }
  }
  out.push(input.slice(start));
  return out.map((s) => s.trim()).filter((s) => s.length > 0);
}

/**
 * A number, or a throw.
 *
 * Strict on purpose, and it is the guard the whole "throws rather than guesses"
 * contract rests on. `Number.parseFloat` answers `NaN` for `none`, for `from`
 * (the first token of relative-colour syntax, which is valid CSS this resolver
 * does not implement) and for anything else non-numeric — and a NaN channel
 * travels all the way to `formatRgba` and comes out as the literal string
 * `#NaNNaNNaN`, which satori cannot parse and which names no colour at all.
 * Failing here turns that into a stack trace with the offending text in it.
 */
function num(raw: string, full = 1): number {
  const text = raw.trim();
  const parsed = text.endsWith("%")
    ? (Number.parseFloat(text) / 100) * full
    : Number.parseFloat(text);
  if (!Number.isFinite(parsed)) {
    throw new Error(`resolveRgba: "${text}" is not a number`);
  }
  return parsed;
}

/** An sRGB channel written as either `0-255` or a percentage. */
function channel(raw: string): number {
  const text = raw.trim();
  // `num` already scales a percentage to 0-1 against the default `full`, so the
  // two notations must not both be divided by 255 — doing that made
  // `rgb(50% 50% 50%)` resolve to white, silently, in a module contracted to
  // throw on anything it cannot represent.
  return text.endsWith("%") ? num(text) : num(text) / 255;
}

/** `name(args)` → the argument text, or null. */
function fnArgs(value: string, name: string): string | null {
  const trimmed = value.trim();
  if (!trimmed.toLowerCase().startsWith(`${name}(`)) return null;
  if (!trimmed.endsWith(")")) return null;
  return trimmed.slice(name.length + 1, -1);
}

const HEX = /^#([0-9a-f]{3,8})$/i;

function parseHex(value: string): Rgba | null {
  const m = HEX.exec(value.trim());
  if (!m) return null;
  let hex = m[1];
  if (hex.length === 3 || hex.length === 4) {
    hex = [...hex].map((c) => c + c).join("");
  }
  if (hex.length !== 6 && hex.length !== 8) return null;
  const int = Number.parseInt(hex, 16);
  const hasAlpha = hex.length === 8;
  return {
    r: ((hasAlpha ? int >>> 24 : int >>> 16) & 0xff) / 255,
    g: ((hasAlpha ? int >>> 16 : int >>> 8) & 0xff) / 255,
    b: ((hasAlpha ? int >>> 8 : int) & 0xff) / 255,
    a: hasAlpha ? (int & 0xff) / 255 : 1,
  };
}

/**
 * Mix two colours in a space, the way `color-mix()` does.
 *
 * Alpha is PREMULTIPLIED, which is what makes `color-mix(in srgb, var(--background)
 * 75%, transparent)` — the edge-scrim idiom all over app.css — come out as the
 * background at 75% opacity rather than as a colour dragged a quarter of the way
 * toward black.
 */
function mix(space: string, a: Rgba, wa: number, b: Rgba, wb: number): Rgba {
  const total = wa + wb;
  const pa = total === 0 ? 0.5 : wa / total;
  const pb = 1 - pa;
  const alpha = a.a * pa + b.a * pb;
  // Premultiplied weights: a fully transparent operand contributes no colour.
  const ka = alpha === 0 ? pa : (a.a * pa) / alpha;
  const kb = alpha === 0 ? pb : (b.a * pb) / alpha;

  if (space === "srgb") {
    return {
      r: clamp01(a.r * ka + b.r * kb),
      g: clamp01(a.g * ka + b.g * kb),
      b: clamp01(a.b * ka + b.b * kb),
      a: clamp01(alpha),
    };
  }
  const la = rgbaToOklab(a);
  const lb = rgbaToOklab(b);
  if (space === "oklch") {
    const ca = Math.hypot(la.a, la.b);
    const cb = Math.hypot(lb.a, lb.b);
    let ha = (Math.atan2(la.b, la.a) * 180) / Math.PI;
    let hb = (Math.atan2(lb.b, lb.a) * 180) / Math.PI;
    // Shorter arc, per CSS Color 4's default hue interpolation.
    if (hb - ha > 180) ha += 360;
    else if (ha - hb > 180) hb += 360;
    return oklchToRgba(
      la.L * ka + lb.L * kb,
      ca * ka + cb * kb,
      ha * ka + hb * kb,
      alpha,
    );
  }
  // oklab, and the default for any perceptual space we don't special-case.
  const linear = oklabToLinearRgb({
    L: la.L * ka + lb.L * kb,
    a: la.a * ka + lb.a * kb,
    b: la.b * ka + lb.b * kb,
  });
  return {
    r: clamp01(linearToSrgb(linear.r)),
    g: clamp01(linearToSrgb(linear.g)),
    b: clamp01(linearToSrgb(linear.b)),
    a: clamp01(alpha),
  };
}

const MAX_DEPTH = 12;

/**
 * Evaluate any colour value app.css or a chart model can produce.
 *
 * Handles `var(--x)` and `var(--x, fallback)`, `oklch()` with or without an
 * alpha slash, `color-mix()` in oklab / oklch / srgb, `#hex`, `rgb()`/`rgba()`
 * in both the `0-255` and percentage notations, and `transparent`.
 *
 * **`currentColor` is deliberately NOT handled**, and neither is relative-colour
 * syntax (`oklch(from … )`). Both need a context this function does not have —
 * an inherited colour, and a full CSS colour parser respectively — and inventing
 * one would mean a card silently drawing something the app would not. They get
 * their own error message rather than the generic one, so an author who reaches
 * for either is told why instead of guessing.
 *
 * Throws on everything else too. A renderer that quietly substitutes black for a
 * value it did not understand produces a card that looks deliberate and is
 * wrong, which is strictly worse than a stack trace in a log.
 */
export function resolveRgba(
  value: string,
  lookup: TokenLookup,
  depth = 0,
): Rgba {
  if (depth > MAX_DEPTH) {
    throw new Error(
      `resolveRgba: token cycle or nesting too deep at "${value}"`,
    );
  }
  const input = value.trim();
  const lower = input.toLowerCase();

  if (lower === "transparent" || lower === "none") {
    return { r: 0, g: 0, b: 0, a: 0 };
  }

  if (lower === "currentcolor") {
    throw new Error(
      "resolveRgba: `currentColor` has no meaning here — this resolver is handed one value, not an inherited colour context. Name the token you mean, e.g. var(--foreground).",
    );
  }
  // Relative colour syntax — `oklch(from var(--primary) l c 55)`. Valid CSS, and
  // a real temptation for a future app.css edit; caught by name because the
  // numeric parse below would otherwise fail with a confusing "from is not a
  // number".
  if (/^[a-z-]+\(\s*from\s/i.test(input)) {
    throw new Error(
      `resolveRgba: relative colour syntax is not supported — "${input}". Write the derived value with color-mix() instead.`,
    );
  }

  const hex = parseHex(input);
  if (hex) return hex;

  const varArgs = fnArgs(input, "var");
  if (varArgs !== null) {
    const parts = splitTop(varArgs);
    const name = parts[0].replace(/^--/, "");
    const resolved = lookup(name);
    if (resolved !== undefined) return resolveRgba(resolved, lookup, depth + 1);
    if (parts.length > 1) {
      return resolveRgba(parts.slice(1).join(","), lookup, depth + 1);
    }
    throw new Error(`resolveRgba: no value for custom property --${name}`);
  }

  const oklchArgs = fnArgs(input, "oklch");
  if (oklchArgs !== null) {
    const [coords, alphaText] = splitTop(oklchArgs, "/");
    const parts = splitTop(coords, " ").flatMap((p) => p.split(/\s+/));
    const L = num(parts[0]);
    const C = num(parts[1]);
    const H = parts[2] === undefined ? 0 : num(parts[2]);
    const alpha = alphaText === undefined ? 1 : num(alphaText);
    return oklchToRgba(L, C, H, alpha);
  }

  const mixArgs = fnArgs(input, "color-mix");
  if (mixArgs !== null) {
    const parts = splitTop(mixArgs);
    const space = parts[0]
      .replace(/^in\s+/i, "")
      .trim()
      .toLowerCase();
    const readOperand = (
      text: string,
    ): { color: Rgba; weight: number | null } => {
      const pct = /\s(-?[\d.]+)%$/.exec(text);
      const colorText = pct ? text.slice(0, pct.index) : text;
      return {
        color: resolveRgba(colorText, lookup, depth + 1),
        weight: pct ? Number.parseFloat(pct[1]) / 100 : null,
      };
    };
    const first = readOperand(parts[1]);
    const second = readOperand(parts[2]);
    // CSS fills in the missing weight so the pair sums to 1; both missing is an
    // even mix.
    const wa =
      first.weight ?? (second.weight === null ? 0.5 : 1 - second.weight);
    const wb = second.weight ?? 1 - wa;
    return mix(space, first.color, wa, second.color, wb);
  }

  const rgbArgs = fnArgs(input, "rgb") ?? fnArgs(input, "rgba");
  if (rgbArgs !== null) {
    const [coords, slashAlpha] = splitTop(rgbArgs, "/");
    const parts = splitTop(coords)
      .flatMap((p) => p.split(/[\s,]+/))
      .filter(Boolean);
    const alpha =
      slashAlpha !== undefined
        ? num(slashAlpha)
        : parts[3] !== undefined
          ? num(parts[3])
          : 1;
    return {
      r: clamp01(channel(parts[0])),
      g: clamp01(channel(parts[1])),
      b: clamp01(channel(parts[2])),
      a: clamp01(alpha),
    };
  }

  throw new Error(`resolveRgba: unsupported colour value "${input}"`);
}

const hex2 = (n: number): string =>
  Math.round(clamp01(n) * 255)
    .toString(16)
    .padStart(2, "0");

/** `#rrggbb`, or `rgba(r, g, b, a)` when the colour is not opaque. */
export function formatRgba(c: Rgba): string {
  if (c.a >= 0.999) return `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`;
  const to255 = (n: number) => Math.round(clamp01(n) * 255);
  return `rgba(${to255(c.r)}, ${to255(c.g)}, ${to255(c.b)}, ${Number(c.a.toFixed(3))})`;
}

/** {@link resolveRgba} then {@link formatRgba} — what a card body actually calls. */
export function resolveColor(value: string, lookup: TokenLookup): string {
  return formatRgba(resolveRgba(value, lookup));
}

/**
 * WCAG relative luminance, for deciding what to put ON a colour.
 *
 * Kept here rather than in a card, because "is this swatch light or dark" is a
 * question every card asks and there must be exactly one answer to it.
 */
export function relativeLuminance(c: Rgba): number {
  return (
    0.2126 * srgbToLinear(c.r) +
    0.7152 * srgbToLinear(c.g) +
    0.0722 * srgbToLinear(c.b)
  );
}

/** WCAG contrast ratio between two opaque colours, 1–21. */
export function contrastRatio(a: Rgba, b: Rgba): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Round to the 8 bits per channel a PNG actually stores.
 *
 * Every contrast promise this package makes is a promise about the shipped
 * pixels, so it has to be measured on the quantised value.
 */
export function quantise(c: Rgba): Rgba {
  return {
    r: Math.round(clamp01(c.r) * 255) / 255,
    g: Math.round(clamp01(c.g) * 255) / 255,
    b: Math.round(clamp01(c.b) * 255) / 255,
    a: c.a,
  };
}

/** sRGB to OKLCH's polar coordinates. */
function rgbaToOklch(c: Rgba): { L: number; C: number; H: number } {
  const lab = rgbaToOklab(c);
  return {
    L: lab.L,
    C: Math.hypot(lab.a, lab.b),
    H: (Math.atan2(lab.b, lab.a) * 180) / Math.PI,
  };
}

/**
 * The same colour, moved in LIGHTNESS ONLY until it is legible on a surface.
 *
 * **Why both a renderer and the app need this.** `--primary` is tuned as a
 * button FILL, with `--primary-foreground` sitting on top of it. Asked instead
 * to be a MARK on `--background` — an icon, a dot, a bar, a numeral — it is
 * measurably under-contrasted, and the accent axis and the theme axis are
 * chosen independently by the user, so the product of the two is a combination
 * nobody hand-tuned. Measured: Honey on Sand is 1.73:1 and Clementine on Sand
 * 2.25:1, against WCAG's 3:1 floor for a graphical object or large text. Those
 * are ordinary settings, not corner cases.
 *
 * A card draws marks constantly — the bars ARE the accent — and so does the
 * app: `section-header`'s icons, `energy-curve` and `pursuit-pace`'s plotted
 * lines, the timeline's now-line and its ring on the current block, the
 * calendar's today ring, and every series in `comparison-chart`. app.css
 * therefore ships a `--primary-mark` / `--kind-*-mark` / `--leisure-mark` /
 * `--mind-mark` family generated by THIS function, and those sites draw the
 * mark rather than the raw token, so the stylesheet and the renderer cannot
 * disagree about what the correction is.
 *
 * Hue and chroma are preserved and only lightness moves, by the smallest amount
 * that clears `minRatio`. That is not an invention: it is exactly the move
 * app.css already makes by hand — the dark-family blocks lift Clementine,
 * Terracotta and Sage to the same hues at a higher lightness "for contrast",
 * and every `--kind-*` hue is restated per theme for the same reason. This
 * finishes the job for the pairs the stylesheet does not enumerate.
 *
 * Returns the colour untouched when it already clears the bar, so the common
 * case is exactly the accent the person picked.
 */
export function ensureContrast(
  color: Rgba,
  background: Rgba,
  minRatio: number,
): Rgba {
  // Measure what SHIPS, not what the search is thinking in. Everything here
  // leaves through `formatRgba`, which rounds to 8 bits per channel, and the
  // first version searched in float space and handed back a colour that
  // measured 2.9987:1 once quantised — a guarantee that was true of a number
  // nobody would ever see.
  const paper = quantise(background);
  const ratio = (c: Rgba) => contrastRatio(quantise(c), paper);

  if (ratio(color) >= minRatio) return color;
  const { L, C, H } = rgbaToOklch(color);
  // Move away from the surface: darken on light paper, lighten on dark.
  const endpoint = relativeLuminance(paper) > 0.18 ? 0 : 1;
  const at = (t: number) =>
    quantise(oklchToRgba(L + t * (endpoint - L), C, H, color.a));

  const furthest = at(1);
  // Black on black, or white on white — no lightness reaches the target. Hand
  // back the extreme rather than a colour that is merely differently illegible.
  if (ratio(furthest) < minRatio) return furthest;

  let lo = 0;
  let hi = 1;
  let best = furthest;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    const candidate = at(mid);
    if (ratio(candidate) >= minRatio) {
      hi = mid;
      best = candidate;
    } else {
      lo = mid;
    }
  }
  return best;
}
