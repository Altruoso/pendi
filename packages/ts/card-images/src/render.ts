// The seam: a card definition plus a person's appearance, in; PNG bytes, out.
// Everything above this line is pure and everything below it is satori and
// resvg, so a card is testable without rasterising anything and swapping the
// rasteriser changes this file alone.
//
// **satori's subset is real — no grid, no floats, one text-shadow.** It is the
// price of a renderer that carries no platform text stack, so the same spec
// draws identically on every machine. docs/CARD_IMAGES.md argues the choice.

import { createHash } from "node:crypto";
import { Resvg } from "@resvg/resvg-js";
import type { AppearancePrefs } from "@pendi/types";
import satori from "satori";
import { loadCardFonts } from "./fonts.js";
import type { CardNode } from "./node.js";
import { type CardTheme, cardTheme } from "./theme.js";

/**
 * A definition, not a variant of a union: a new card is a new FILE, so adding
 * one never edits the type another is declared in. `kind` is the name a URL and
 * a cache key are built from, so it may be added to but never RENAMED.
 */
export interface CardDefinition<Spec> {
  kind: string;
  /** Logical CSS px. Spec-dependent, never viewer-dependent. */
  size(spec: Spec): { width: number; height: number };
  /** Pure — no I/O, no clock, no randomness — so one spec and appearance always
   *  produce the same bytes. */
  draw(spec: Spec, theme: CardTheme): CardNode;
  /** Required, not optional: bot-core's floor is that every reply carries
   *  complete text and a card is an ENRICHMENT, so one that cannot describe
   *  itself has no business being drawn. */
  alt(spec: Spec): string;
}

export interface RenderCardOptions {
  /** Device pixel ratio, 2 by default — a 1x card is visibly soft on the 2x and
   *  3x screens chat clients serve. The SVG is resolution-independent, so this
   *  costs rasterising time and file size and nothing else. */
  scale?: number;
}

export interface RenderedCard {
  png: Buffer;
  /** The same drawing before rasterisation, for a surface that takes vector —
   *  and to make a failure inspectable. */
  svg: string;
  /** Logical size × `scale`. */
  width: number;
  height: number;
  alt: string;
  /**
   * The cache key a serving layer should use, computed here so two callers
   * cannot disagree about what "the same card" means.
   *
   * It covers the WHOLE spec, which for some cards is more than the drawing —
   * `watching`'s ids reach no pixel. Over-covering costs a cache hit; it can
   * never serve one person's bytes under another's card.
   *
   * It covers the four RESOLVED appearance axes and not the stored record,
   * because `resolveConcreteTheme` ignores `resolvedTheme` for anyone not on
   * `system` — digesting the record would give distinct keys to records that
   * render byte-identical SVG, and would drop the whole card cache of every
   * explicit-theme user each time their OS flipped.
   */
  digest: string;
}

/** Keys sorted, so a digest does not depend on key order. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}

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
    // satori is typed as React's `ReactNode` and accepts this plain
    // `{ type, props }` shape at runtime; saying so in the type would mean
    // pulling React's types into a package with no other use for them.
    definition.draw(spec, theme) as unknown as Parameters<typeof satori>[0],
    { width, height, fonts: loadCardFonts(appearance.appFont) },
  );

  const png = Buffer.from(
    new Resvg(svg, {
      // Fit the VECTOR to a wider box rather than render a bigger layout, so
      // the type stays on the same optical scale and only sampling gets finer.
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
          // The CONCRETE palette `cardTheme` resolved, so `system` and the
          // explicit theme it resolves to share one entry. They are one picture.
          appearance: {
            theme: theme.theme,
            accent: appearance.accent,
            style: appearance.style,
            appFont: appearance.appFont,
          },
          scale,
          revision: CARD_RENDER_REVISION,
        }),
      )
      .digest("hex")
      .slice(0, 32),
  };
}

/** Part of every {@link RenderedCard.digest}. **Increment it in the same commit
 *  as any change that alters how an unchanged spec is drawn** — a layout fix, a
 *  new token, a satori upgrade that moves text — or a corrected card keeps
 *  serving yesterday's bytes from every cache that already holds them. */
export const CARD_RENDER_REVISION = 1;
