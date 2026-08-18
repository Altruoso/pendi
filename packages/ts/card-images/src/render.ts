// The seam: a card definition plus a person's appearance, in; PNG bytes, out.
//
// Everything above this line is pure — the token table, the colour resolver, a
// card's `draw` — and everything below it is satori and resvg. That split is
// the point. A card is testable without rasterising anything, and swapping the
// rasteriser (or adding an SVG-only path for email, or a WebP one) changes this
// file and nothing else.
//
// **Why satori + resvg rather than a headless browser.** A card is Pendi's own
// design system drawn at a fixed size, and satori speaks that system's dialect
// natively: flexbox, the same length units, the same colour functions. Puppeteer
// would draw it more faithfully still and cost a Chromium per API container, a
// startup measured in seconds, and a class of flakiness that only appears under
// load. node-canvas would be fast and would mean re-expressing every layout as
// imperative drawing calls, which is precisely the "lookalike" this work exists
// to avoid. satori's subset is real (no grid, no floats, one text-shadow), but
// a card is a stack of rows and a row of bars, and it renders identically on
// every machine because Yoga and resvg carry no platform text stack with them.

import { createHash } from "node:crypto";
import { Resvg } from "@resvg/resvg-js";
import type { AppearancePrefs } from "@pendi/types";
import satori from "satori";
import { loadCardFonts } from "./fonts.js";
import type { CardNode } from "./node.js";
import { type CardTheme, cardTheme } from "./theme.js";

/**
 * One kind of picture Pendi can draw.
 *
 * A definition, not a variant of a union: a new card is a new FILE that exports
 * one of these, so adding the balance ring never edits the type the comparison
 * card is declared in. `kind` is the stable name a URL and a cache key are built
 * from, so it is part of the contract and must not be renamed once served.
 */
export interface CardDefinition<Spec> {
  kind: string;
  /** The card's logical size in CSS px. Spec-dependent, because a card with
   *  eight rows is taller than one with three; never viewer-dependent. */
  size(spec: Spec): { width: number; height: number };
  /** Build the element tree. Pure — no I/O, no clock, no randomness, so the
   *  same spec and appearance always produce the same bytes. */
  draw(spec: Spec, theme: CardTheme): CardNode;
  /**
   * What the picture says, in words.
   *
   * Required, not optional. bot-core's floor is that every reply carries
   * complete text and a card is an ENRICHMENT — so a card that cannot describe
   * itself has no business being drawn. Callers use it as alt text, as the
   * embed's fallback, and as what a text-only surface prints instead.
   */
  alt(spec: Spec): string;
}

export interface RenderCardOptions {
  /**
   * Device pixel ratio. 2 by default.
   *
   * Discord renders an embed image at roughly 400 logical px wide and serves it
   * to laptops and phones whose screens are 2x or 3x; a 1x card is visibly soft
   * on every one of them. The SVG is resolution-independent, so this costs
   * rasterising time and file size and nothing else.
   */
  scale?: number;
}

export interface RenderedCard {
  png: Buffer;
  /** The same drawing before rasterisation — for a surface that can take vector
   *  (email fallbacks, a web share sheet) and to make a failure inspectable. */
  svg: string;
  /** Rasterised size, i.e. logical size × scale. */
  width: number;
  height: number;
  /** What the card says, from {@link CardDefinition.alt}. */
  alt: string;
  /**
   * A stable digest of everything that went into the picture.
   *
   * The cache key a serving layer should use, computed here so two callers
   * cannot disagree about what "the same card" means. It covers the whole
   * `spec`, which for some cards is MORE than the drawing: `watching` carries a
   * comparison id, a viewer id and an id on every drawn person, none of which
   * reaches a pixel. That over-covers rather than under-covers — two cards that
   * look alike but name different people get separate entries, which costs a
   * cache hit and can never serve one person's bytes under another's card.
   *
   * What it deliberately does NOT cover is the appearance record as stored, only
   * the four axes resolved from it: `resolvedTheme` is ignored
   * by `resolveConcreteTheme` for anyone whose theme is not `system`, so
   * digesting the raw record would give three distinct keys to three records
   * that render byte-identical SVG — and would throw away the entire card cache
   * of every user with an explicit theme each time their OS flipped between
   * light and dark, for a field that cannot change their picture.
   */
  digest: string;
}

/** JSON with object keys sorted, so a digest does not depend on key order. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}

/** Draw a card for one person, in their own theme. */
export async function renderCard<Spec>(
  definition: CardDefinition<Spec>,
  spec: Spec,
  appearance: AppearancePrefs,
  options: RenderCardOptions = {},
): Promise<RenderedCard> {
  const scale = options.scale ?? 2;
  const theme = cardTheme(appearance);
  const { width, height } = definition.size(spec);

  const svg = await satori(
    // satori's signature is typed as React's `ReactNode`; it accepts the same
    // plain `{ type, props }` shape at runtime and documents it, but the type
    // cannot say so without pulling React's types into a package that has no
    // other use for them.
    definition.draw(spec, theme) as unknown as Parameters<typeof satori>[0],
    { width, height, fonts: loadCardFonts(appearance.appFont) },
  );

  const png = Buffer.from(
    new Resvg(svg, {
      // Scale by fitting the vector to a wider box rather than by rendering a
      // bigger layout: the type stays on the same optical scale and only the
      // sampling gets finer, which is what a 2x asset means.
      fitTo: { mode: "width", value: Math.round(width * scale) },
    })
      .render()
      .asPng(),
  );

  return {
    png,
    svg,
    width: Math.round(width * scale),
    height: Math.round(height * scale),
    alt: definition.alt(spec),
    digest: createHash("sha256")
      .update(
        canonical({
          kind: definition.kind,
          spec,
          // The four axes that actually reach the drawing. `theme` here is the
          // CONCRETE palette `cardTheme` resolved, so `system` + a mirror and
          // the explicit theme it resolves to share one cache entry, which is
          // correct — they are the same picture.
          appearance: {
            theme: theme.theme,
            accent: appearance.accent,
            style: appearance.style,
            appFont: appearance.appFont,
          },
          scale,
          // Bump when a change to this package should invalidate every cached
          // picture — a layout fix, a new token, a satori upgrade that moves
          // text. Without it, a card corrected today keeps serving yesterday's
          // bytes from every cache that already has them.
          revision: CARD_RENDER_REVISION,
        }),
      )
      .digest("hex")
      .slice(0, 32),
  };
}

/**
 * The drawing revision.
 *
 * Part of every {@link RenderedCard.digest}. Increment it in the same commit as
 * any change that alters how an unchanged spec is drawn.
 */
export const CARD_RENDER_REVISION = 1;
