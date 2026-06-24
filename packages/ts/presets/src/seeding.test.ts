import { describe, expect, it } from "vitest";
import { AMENITY_PRESETS } from "./amenities.js";
import {
  ACTIVITY_RESOURCE_SEED,
  resourcePresetsForCategory,
  seedResourceGroups,
} from "./seeding.js";

describe("ACTIVITY_RESOURCE_SEED", () => {
  it("every seeded id resolves to a real preset", () => {
    const ids = new Set(AMENITY_PRESETS.map((p) => p.id));
    for (const [cat, list] of Object.entries(ACTIVITY_RESOURCE_SEED)) {
      for (const id of list) {
        expect(ids.has(id), `${cat} → ${id}`).toBe(true);
      }
    }
  });

  it("play leads with cardio games so the keyless rainy-day floor works", () => {
    const play = resourcePresetsForCategory("play");
    expect(play[0].category).toBe("game");
    expect(play[0].tags).toContain("cardio");
  });

  it("exercise seeds at least one cardio game (engine-actionable)", () => {
    const cardioGames = resourcePresetsForCategory("exercise").filter(
      (p) => p.category === "game" && p.tags.includes("cardio"),
    );
    expect(cardioGames.length).toBeGreaterThan(0);
  });
});

describe("seedResourceGroups", () => {
  it("groups by distinct category and dedupes shared presets to the first group", () => {
    const groups = seedResourceGroups(["create", "practice"]);
    const ids = (c: string) =>
      groups.find((g) => g.category === c)?.presets.map((p) => p.id) ?? [];
    // home-desk + headphones are in both seeds → claimed by `create` (first).
    expect(ids("create")).toContain("home-desk");
    expect(ids("practice")).not.toContain("home-desk");
    expect(ids("practice")).toContain("music-guitar");
  });

  it("excludes amenities the user already owns (by label, case-insensitive)", () => {
    const groups = seedResourceGroups(["read"], [{ label: "e-reader" }]);
    const labels = groups[0]?.presets.map((p) => p.label) ?? [];
    expect(labels).not.toContain("E-reader");
    expect(labels).toContain("Reading corner");
  });

  it("caps each group", () => {
    const [exercise] = seedResourceGroups(["exercise"], [], 3);
    expect(exercise.presets.length).toBe(3);
  });

  it("collapses duplicate categories into one group", () => {
    // Two `exercise` goals ("Tennis", "Running") → a single workouts group.
    const groups = seedResourceGroups(["exercise", "exercise"]);
    expect(groups.filter((g) => g.category === "exercise").length).toBe(1);
  });

  it("drops categories with no mapping (chores/other → manual add only)", () => {
    expect(seedResourceGroups(["chores", "other"])).toEqual([]);
  });
});
