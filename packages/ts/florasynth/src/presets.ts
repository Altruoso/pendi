import type { PresetMeta } from "./types.js";

/**
 * The FloraSynth species shipped with Pendi. Each entry carries the render-side
 * texture filenames (served under the studio/widget texture base url). The raw
 * FloraSynth `parameters` for a preset are fetched as JSON inside the studio at
 * generation time — they are not needed to render a baked tree.
 */
export const PRESETS: PresetMeta[] = [
  {
    id: "AspenGrove",
    name: "Aspen Grove",
    bark: "bark_color2.jpg",
    foliage: "poplar_foliage_color.png",
  },
  {
    id: "ColoradoSpruce",
    name: "Colorado Spruce",
    bark: "bark_color3.jpg",
    barkNormal: "bark_normal3.jpg",
    foliage: "fir_foliage_color.png",
  },
  {
    id: "Dogwood",
    name: "Dogwood",
    bark: "bark_color3.jpg",
    barkNormal: "bark_normal3.jpg",
    foliage: "birch_foliage_color.png",
  },
  {
    id: "DouglasFir",
    name: "Douglas Fir",
    bark: "bark_color3.jpg",
    barkNormal: "bark_normal3.jpg",
    foliage: "fir_foliage_color.png",
  },
  {
    id: "GreenAsh",
    name: "Green Ash",
    bark: "bark_color3.jpg",
    barkNormal: "bark_normal3.jpg",
    foliage: "bay_foliage_color.png",
  },
  {
    id: "HoneyLocust",
    name: "Honey Locust",
    bark: "bark_color3.jpg",
    barkNormal: "bark_normal3.jpg",
    foliage: "honeylocust_foliage_color.png",
  },
  {
    id: "LombardyPoplar",
    name: "Lombardy Poplar",
    bark: "bark_color3.jpg",
    barkNormal: "bark_normal3.jpg",
    foliage: "poplar_foliage_color.png",
  },
  {
    id: "PeachleafWillow",
    name: "Peachleaf Willow",
    bark: "bark_color3.jpg",
    barkNormal: "bark_normal3.jpg",
    foliage: "bay_foliage_color.png",
  },
  {
    id: "PinOak",
    name: "Pin Oak",
    bark: "bark_color3.jpg",
    barkNormal: "bark_normal3.jpg",
    foliage: "oak_foliage_color.png",
  },
  {
    id: "QuakingAspen",
    name: "Quaking Aspen",
    bark: "bark_color2.jpg",
    foliage: "poplar_foliage_color.png",
  },
  {
    id: "RedMaple",
    name: "Red Maple",
    bark: "bark_color3.jpg",
    barkNormal: "bark_normal3.jpg",
    foliage: "autumn_maple_foliage_color.png",
  },
  {
    id: "WeepingWillow",
    name: "Weeping Willow",
    bark: "bark_color3.jpg",
    barkNormal: "bark_normal3.jpg",
    foliage: "willow_foliage_color.png",
  },
  {
    id: "WhiteOak",
    name: "White Oak",
    bark: "bark_color3.jpg",
    barkNormal: "bark_normal3.jpg",
    foliage: "oak_foliage_color.png",
  },
];

export const PRESET_BY_ID: Record<string, PresetMeta> = Object.fromEntries(
  PRESETS.map((p) => [p.id, p]),
);

export const DEFAULT_PRESET_ID = "Dogwood";

export function presetOr(id: string | undefined): PresetMeta {
  return (id && PRESET_BY_ID[id]) || PRESET_BY_ID[DEFAULT_PRESET_ID];
}

/** Default recipe for a freshly created tree of the given species. */
export function defaultSpec(presetId = DEFAULT_PRESET_ID) {
  return {
    presetId,
    seed: 7,
    lightAngleDeg: 35,
    foliageDensity: 0.5,
    foliageSize: 0.6,
    growthPerTapYears: 0.25,
    growthCapYears: 24,
    // A planted tree always begins as a sapling (the engine's minimum age); the
    // studio's preview-age control is a separate, view-only scrubber.
    startYears: 1,
  };
}
