import { describe, expect, it } from "vitest";
import { KnownPlace, OnboardingProfile, OverridePatch } from "./index.js";

const gym = {
  id: "pl_1",
  label: "Cult Gym, Sector 70",
  lat: 30.7046,
  lon: 76.7179,
};

describe("KnownPlace", () => {
  it("fills the defaults", () => {
    const p = KnownPlace.parse(gym);
    expect(p.radiusM).toBe(150);
    expect(p.category).toBe("other");
    expect(p.autoConfirm).toBe(false);
  });

  it("bounds radius and coordinates", () => {
    expect(KnownPlace.safeParse({ ...gym, radiusM: 49 }).success).toBe(false);
    expect(KnownPlace.safeParse({ ...gym, radiusM: 1001 }).success).toBe(false);
    expect(KnownPlace.safeParse({ ...gym, lat: 91 }).success).toBe(false);
    expect(KnownPlace.safeParse({ ...gym, lon: -181 }).success).toBe(false);
  });
});

describe("profile places", () => {
  const base = {
    name: "Sam",
    age: 25,
    sex: "other",
    wake: "07:00",
    sleep: "23:00",
    location: { label: "Mohali" },
  };

  it("defaults to an empty list on legacy profiles", () => {
    expect(OnboardingProfile.parse(base).places).toEqual([]);
  });

  it("round-trips saved places", () => {
    const p = OnboardingProfile.parse({ ...base, places: [gym] });
    expect(p.places).toHaveLength(1);
    expect(p.places[0]?.label).toBe(gym.label);
    expect(OnboardingProfile.parse(p).places).toHaveLength(1);
  });

  it("caps the list at 50", () => {
    const places = Array.from({ length: 51 }, (_, i) => ({
      ...gym,
      id: `pl_${i}`,
    }));
    expect(OnboardingProfile.safeParse({ ...base, places }).success).toBe(
      false,
    );
  });
});

describe("OverridePatch.placeId", () => {
  it("accepts a ref, a null clear, and absence", () => {
    expect(OverridePatch.parse({ placeId: "pl_1" }).placeId).toBe("pl_1");
    expect(OverridePatch.parse({ placeId: null }).placeId).toBeNull();
    expect(OverridePatch.parse({}).placeId).toBeUndefined();
  });
});
