// The typefaces, loaded from the same packages the web app ships.
//
// **The font problem, and why there is no conversion step.** satori reads TTF,
// OTF and WOFF, and explicitly not WOFF2. The app's own faces come from
// `@fontsource-variable/*`, which publishes **woff2 only** — so the obvious
// route (reuse what @pendi/ui already installs) dead-ends, and the usual
// workarounds are to commit converted TTFs into the repo or to decompress woff2
// through an emscripten build of Google's `woff2` at build time. Both were
// avoidable: the STATIC `@fontsource/*` packages — same project, same upstream,
// same OFL licence — ship `.woff` beside every `.woff2`, one file per weight.
//
// So this package depends on the static packages, reads the `.woff` files
// straight out of node_modules, and there is nothing to convert, nothing binary
// in git, and no build step that can be skipped in a Docker layer. Per-weight
// static files also fix a second problem a variable font would have caused:
// satori picks a face by weight and does not synthesise one, so a lone variable
// TTF registered at 400 renders "bold" text at regular.
//
// **Licences.** Inter, Fraunces, Atkinson Hyperlegible, OpenDyslexic and Space
// Grotesk are all SIL Open Font License 1.1, which permits embedding and
// redistribution; each package carries its own LICENSE, and reserved-name rules
// are respected because the files are shipped unmodified and unrenamed.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { AppearanceFont } from "@pendi/types";

const require_ = createRequire(import.meta.url);

/** A face satori should know about. `weight` must match what a card asks for. */
export interface CardFont {
  name: string;
  data: Buffer;
  weight: 400 | 500 | 600 | 700;
  style: "normal";
}

/**
 * The satori family names each `data-app-font` maps to.
 *
 * The accessibility faces replace BOTH roles, exactly as app.css does — a
 * person who chose OpenDyslexic asked for it everywhere, not for it in the body
 * text under a serif headline.
 *
 * `apple` is the one value that cannot be honoured: SF Pro is licensed to
 * Apple's platforms and lives on the reader's device, not on a server. It falls
 * back to the default pairing rather than to some third typeface, because the
 * person picked "the system's font", and away from the system the honest answer
 * is Pendi's own.
 */
export const CARD_FONT_FAMILIES: Record<
  AppearanceFont,
  { sans: string; display: string }
> = {
  default: { sans: "Inter", display: "Fraunces" },
  apple: { sans: "Inter", display: "Fraunces" },
  atkinson: { sans: "Atkinson Hyperlegible", display: "Atkinson Hyperlegible" },
  opendyslexic: { sans: "OpenDyslexic", display: "OpenDyslexic" },
  grotesk: { sans: "Space Grotesk", display: "Space Grotesk" },
};

/** Which package + weights each satori family is loaded from. */
const FACE_SOURCES: Record<
  string,
  {
    pkg: string;
    file: (weight: number) => string;
    weights: CardFont["weight"][];
  }
> = {
  Inter: {
    pkg: "@fontsource/inter",
    file: (w) => `files/inter-latin-${w}-normal.woff`,
    weights: [400, 500, 600, 700],
  },
  Fraunces: {
    pkg: "@fontsource/fraunces",
    file: (w) => `files/fraunces-latin-${w}-normal.woff`,
    weights: [400, 600, 700],
  },
  "Atkinson Hyperlegible": {
    pkg: "@fontsource/atkinson-hyperlegible",
    file: (w) => `files/atkinson-hyperlegible-latin-${w}-normal.woff`,
    // Atkinson publishes regular and bold only; 500/600 resolve up to 700,
    // which is the face the design intends for emphasis anyway.
    weights: [400, 700],
  },
  OpenDyslexic: {
    pkg: "@fontsource/opendyslexic",
    file: (w) => `files/opendyslexic-latin-${w}-normal.woff`,
    weights: [400, 700],
  },
  "Space Grotesk": {
    pkg: "@fontsource/space-grotesk",
    file: (w) => `files/space-grotesk-latin-${w}-normal.woff`,
    weights: [400, 500, 700],
  },
};

/** Read once per process. Fonts are a few hundred KB and never change. */
const cache = new Map<string, CardFont[]>();

function loadFamily(family: string): CardFont[] {
  const cached = cache.get(family);
  if (cached) return cached;
  const source = FACE_SOURCES[family];
  if (!source)
    throw new Error(`loadCardFonts: unknown font family "${family}"`);
  const faces = source.weights.map((weight) => ({
    name: family,
    // Resolved through the package's own entry point so pnpm's symlinked,
    // content-addressed layout is the resolver's problem and not ours.
    data: readFileSync(
      require_.resolve(`${source.pkg}/${source.file(weight)}`),
    ),
    weight,
    style: "normal" as const,
  }));
  cache.set(family, faces);
  return faces;
}

/**
 * Every face needed to draw a card for someone with this typeface preference.
 *
 * The default pairing is always included alongside a chosen accessibility face:
 * satori falls back family by family, and a card that names a family with no
 * loaded face renders the text as blank boxes rather than as a substitute.
 */
export function loadCardFonts(appFont: AppearanceFont): CardFont[] {
  const families = CARD_FONT_FAMILIES[appFont];
  const names = [...new Set([families.sans, families.display, "Inter"])];
  return names.flatMap(loadFamily);
}
