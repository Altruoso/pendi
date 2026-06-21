import { describe, it, expect } from "vitest";
import type { OnboardingProfile, Rhythm } from "@pendi/types";
import {
  rankRhythms,
  seedRhythmSuggestions,
  rhythmContextFor,
} from "./index.js";

const TODAY = "2026-06-21";

function rhythm(over: Partial<Rhythm> & Pick<Rhythm, "id" | "label">): Rhythm {
  return {
    category: "other",
    tags: [],
    archived: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...over,
  };
}

describe("rankRhythms", () => {
  const desk = rhythm({
    id: "a",
    label: "Clean my desk",
    category: "chore",
    lastDoneAt: "2026-06-01", // 20d ago, cadence 7 → overdue 13
    cadenceDays: 7,
  });
  const plants = rhythm({
    id: "b",
    label: "Water plants",
    category: "chore",
    lastDoneAt: "2026-06-20", // 1d ago, cadence 7 → not due
    cadenceDays: 7,
  });
  const pottery = rhythm({
    id: "c",
    label: "Try pottery",
    category: "hobby", // never done → surfaced gently
  });
  const walk = rhythm({
    id: "d",
    label: "Morning walk",
    category: "outdoor",
    tags: ["outdoor"],
    lastDoneAt: "2026-06-01", // 20d ago, cadence 7 → overdue 13 (movement-ish)
    cadenceDays: 7,
  });

  it("surfaces overdue and never-done, hides freshly-done, most-overdue first", () => {
    const out = rankRhythms([desk, plants, pottery, walk], TODAY);
    const labels = out.map((s) => s.label);
    expect(labels).toContain("Clean my desk");
    expect(labels).toContain("Try pottery");
    expect(labels).toContain("Morning walk");
    expect(labels).not.toContain("Water plants"); // not due yet
    // Overdue beats never-done.
    expect(labels.indexOf("Clean my desk")).toBeLessThan(
      labels.indexOf("Try pottery"),
    );
  });

  it("writes warm reason copy with the elapsed time", () => {
    const [top] = rankRhythms([desk], TODAY);
    expect(top.reason).toContain("Clean my desk");
    expect(top.reason.toLowerCase()).toContain("last done");
    expect(top.daysSince).toBe(20);
  });

  it("drops outdoor rhythms when the weather is hostile, keeps the rest", () => {
    const rainy = { tempC: 14, code: 61, label: "Rain" }; // WMO 61 = rain
    const out = rankRhythms([desk, walk], TODAY, { weather: rainy });
    const labels = out.map((s) => s.label);
    expect(labels).toContain("Clean my desk");
    expect(labels).not.toContain("Morning walk");
  });
});

describe("seedRhythmSuggestions", () => {
  const profile = {
    amenities: [
      { label: "Nintendo Switch", category: "game", tags: [] },
      { label: "Kitchen", category: "home", tags: [] }, // not seedable
    ],
    goals: [
      {
        label: "Piano",
        category: "practice",
        cadencePerWeek: 3,
        durationMin: 45,
        preferredWindow: "anytime",
        commuteMin: 0,
      },
    ],
  } as unknown as OnboardingProfile;

  it("seeds untracked amenities/practices, skips passive fixtures, no rhythmId", () => {
    const out = seedRhythmSuggestions(profile, []);
    const labels = out.map((s) => s.label);
    expect(labels).toContain("Nintendo Switch");
    expect(labels).toContain("Piano");
    expect(labels).not.toContain("Kitchen");
    expect(out.every((s) => s.rhythmId === undefined)).toBe(true);
  });

  it("dedupes against already-tracked rhythms (by label or amenityLabel)", () => {
    const existing = [
      rhythm({ id: "x", label: "Whatever", amenityLabel: "Nintendo Switch" }),
      rhythm({ id: "y", label: "Piano" }),
    ];
    const labels = seedRhythmSuggestions(profile, existing).map((s) => s.label);
    expect(labels).not.toContain("Nintendo Switch");
    expect(labels).not.toContain("Piano");
  });
});

describe("rhythmContextFor", () => {
  it("returns overdue entries with their lateness, or null when nothing's due", () => {
    const due = rhythm({
      id: "a",
      label: "Beat Saber",
      category: "play",
      lastDoneAt: "2026-05-20", // ~32d ago
    });
    const fresh = rhythm({
      id: "b",
      label: "Vacuum",
      category: "chore",
      lastDoneAt: TODAY,
    });
    const ctx = rhythmContextFor([due], TODAY);
    expect(ctx?.[0].label).toBe("Beat Saber");
    expect(ctx?.[0].overdue).toBeGreaterThan(0);
    expect(rhythmContextFor([fresh], TODAY)).toBeNull();
  });
});
