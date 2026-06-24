/**
 * Activity → resource seeding — the connective tissue of onboarding's narrative.
 *
 * Onboarding tells a story that zooms in: "what you do" (Act 2, a list of
 * activities/goals) is followed by "what you have to do it" (Act 3, resources).
 * This module answers the bridge question deterministically: given the kinds of
 * activity the user declared, which resource presets should Act 3 SUGGEST?
 *
 * Two principles hold it together:
 *  - **Seeded, not bound.** These are editable suggestions; resources are stored
 *    as a flat, capability-tagged amenity list and the activity↔resource link is
 *    NEVER persisted (it's re-derivable from tags). A desk serves focus, art and
 *    study at once — resources are many-to-many with activities, never owned by
 *    one. So seeding maps by `GoalCategory`, the only activity facet that's both
 *    stored and stable (a stored `Goal` carries no free-form tags).
 *  - **Keyless floor.** Pure data + pure functions; fully useful with zero AI
 *    keys. The API's AI layer only reorders / attaches cover art / appends a few
 *    niche ideas on top — it never owns this map and is never the only path.
 *
 * Ids reference {@link AMENITY_PRESETS}; a category with no entry (chores/other)
 * falls back to the always-present manual "add anything" input in the UI.
 */
import type { GoalCategory } from "@pendi/types";
import { AMENITY_PRESETS, type AmenityPreset } from "./amenities.js";

/**
 * Per-activity-kind resource suggestions, as preset ids.
 *
 * `exercise` and `play` deliberately include the cardio GAME presets
 * (Beat Saber, Ring Fit…): those are the only game presets the weather
 * substitution engine can act on — a bare console/PC confers no `cardio` tag —
 * so seeding them is what makes the "a rainy day still has options" promise real
 * even with zero AI keys. Cardio games lead the `play` row for that reason.
 */
export const ACTIVITY_RESOURCE_SEED: Partial<Record<GoalCategory, string[]>> = {
  exercise: [
    "fit-gym",
    "fit-yoga-mat",
    "fit-dumbbells",
    "fit-treadmill",
    "fit-running-shoes",
    "out-park",
    "fit-bicycle",
    "fit-skipping-rope",
    "game-ring-fit",
    "game-beat-saber",
  ],
  play: [
    "game-beat-saber",
    "game-supernatural",
    "game-fitxr",
    "game-ring-fit",
    "game-just-dance",
    "game-zwift",
    "tech-switch",
    "tech-ps5",
    "tech-xbox",
    "tech-gaming-pc",
    "tech-quest-3",
    "tech-quest-2",
  ],
  create: ["tech-tablet-stylus", "art-easel", "home-desk", "tech-headphones"],
  practice: ["home-desk", "tech-headphones", "music-guitar", "music-keyboard"],
  read: ["tech-ereader", "home-reading-nook"],
  relax: ["home-balcony", "home-reading-nook", "out-park"],
  social: ["out-court", "home-balcony"],
  // chores / other → manual add only (the free-text input is the fallback)
};

const PRESET_BY_ID = new Map(AMENITY_PRESETS.map((p) => [p.id, p]));

/** Resolve a category's seed to presets (silently drops any unknown id). */
export function resourcePresetsForCategory(
  category: GoalCategory,
): AmenityPreset[] {
  return (ACTIVITY_RESOURCE_SEED[category] ?? [])
    .map((id) => PRESET_BY_ID.get(id))
    .filter((p): p is AmenityPreset => p !== undefined);
}

/** One Act-3 suggestion group: the activity kind + the presets to offer for it. */
export interface ResourceGroup {
  category: GoalCategory;
  presets: AmenityPreset[];
}

/**
 * Build Act-3's suggestion groups from the distinct activity categories the user
 * declared. Excludes amenities they already own (by label, case-insensitive),
 * dedupes a shared preset to its FIRST group (a desk surfaces once across
 * create+practice — seeded, not bound), caps each group, and drops empties. The
 * UI supplies the warm per-category title ("For your workouts").
 *
 * @param categories activity categories in the order the user added them.
 * @param owned current amenities (objects or legacy strings) to exclude.
 * @param capPerGroup max chips shown per group (a "more" affordance reveals the rest in the UI).
 */
export function seedResourceGroups(
  categories: ReadonlyArray<GoalCategory>,
  owned: ReadonlyArray<{ label: string } | string> = [],
  capPerGroup = 4,
): ResourceGroup[] {
  const ownedLabels = new Set(
    owned.map((o) =>
      (typeof o === "string" ? o : o.label).trim().toLowerCase(),
    ),
  );
  const claimed = new Set<string>();
  const seenCategory = new Set<GoalCategory>();
  const groups: ResourceGroup[] = [];

  for (const category of categories) {
    if (seenCategory.has(category)) continue;
    seenCategory.add(category);

    const presets: AmenityPreset[] = [];
    for (const p of resourcePresetsForCategory(category)) {
      if (presets.length >= capPerGroup) break;
      if (claimed.has(p.id)) continue;
      if (ownedLabels.has(p.label.trim().toLowerCase())) continue;
      claimed.add(p.id);
      presets.push(p);
    }
    if (presets.length) groups.push({ category, presets });
  }

  return groups;
}
