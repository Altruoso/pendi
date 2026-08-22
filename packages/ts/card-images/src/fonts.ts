// The typefaces, read as `.woff` straight out of node_modules.
//
// **satori reads TTF, OTF and WOFF, and explicitly NOT WOFF2** — which is all
// `@fontsource-variable/*` publishes, so this package depends on the STATIC
// `@fontsource/*` packages instead (same project, same upstream, same OFL) and
// there is nothing to convert, nothing binary in git, and no build step to skip.
// Per-weight static files also avoid a second trap: **satori picks a face by
// weight and never synthesises one**, so a lone variable file registered at 400
// renders "bold" text at regular.
//
// **Licences.** Every face here is SIL Open Font License 1.1, which permits
// embedding and redistribution; each package carries its own LICENSE, and the
// reserved-name rules hold because the files ship unmodified and unrenamed.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { AppearanceFont } from "@pendi/types";

const require_ = createRequire(import.meta.url);

/** `weight` must match what a card asks for — satori will not synthesise. */
export interface CardFont {
  name: string;
  data: Buffer;
  weight: 400 | 500 | 600 | 700;
  style: "normal";
}

/**
 * The accessibility faces replace BOTH roles, as app.css does: somebody who
 * chose OpenDyslexic asked for it everywhere, not under a serif headline.
 *
 * `apple` is the one value that CANNOT be honoured — SF Pro is licensed to
 * Apple's platforms and lives on the reader's device. It falls back to the
 * default pairing rather than a third typeface: away from the system, the honest
 * answer to "the system's font" is Pendi's own.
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
    // Regular and bold only; 500/600 resolve up to 700, which is the face the
    // design intends for emphasis anyway.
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

/** Read once per process; the files never change. */
const cache = new Map<string, CardFont[]>();

function loadFamily(family: string): CardFont[] {
  const cached = cache.get(family);
  if (cached) return cached;
  const source = FACE_SOURCES[family];
  if (!source)
    throw new Error(`loadCardFonts: unknown font family "${family}"`);
  const faces = source.weights.map((weight) => ({
    name: family,
    // Through the package's own entry point, so pnpm's symlinked layout is the
    // resolver's problem and not ours.
    data: readFileSync(
      require_.resolve(`${source.pkg}/${source.file(weight)}`),
    ),
    weight,
    style: "normal" as const,
  }));
  cache.set(family, faces);
  return faces;
}

/** The default pairing is ALWAYS included alongside a chosen accessibility
 *  face: satori falls back family by family, and a card naming a family with no
 *  loaded face renders blank boxes rather than a substitute. */
export function loadCardFonts(appFont: AppearanceFont): CardFont[] {
  const families = CARD_FONT_FAMILIES[appFont];
  const names = [...new Set([families.sans, families.display, "Inter"])];
  return names.flatMap(loadFamily);
}
