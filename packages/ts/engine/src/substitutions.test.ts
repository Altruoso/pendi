import { describe, expect, it } from "vitest";
import { PlanBlock, type WeatherSummary } from "@pendi/types";
import {
  applyAmenitySubstitutions,
  inferAmenityTags,
} from "./substitutions.js";

const RAIN: WeatherSummary = { tempC: 12, code: 63, label: "rain" };

const movementBlock = () =>
  PlanBlock.parse({
    id: "b1",
    title: "Run",
    start: "2026-06-24T09:00:00.000Z",
    end: "2026-06-24T10:00:00.000Z",
    activityType: "movement",
  });

describe("inferAmenityTags — new capability hints", () => {
  it("a court is a PLACE: outdoor only, never cardio", () => {
    const tags = inferAmenityTags("Tennis court");
    expect(tags).toContain("outdoor");
    expect(tags).not.toContain("cardio");
  });

  it("a racket IS the cardio item", () => {
    expect(inferAmenityTags("Racket")).toContain("cardio");
  });

  it("game hosts read uniformly and confer no cardio", () => {
    const pc = inferAmenityTags("Gaming PC");
    expect(pc).toEqual(expect.arrayContaining(["pc", "indoor"]));
    expect(pc).not.toContain("cardio");

    const ps = inferAmenityTags("PlayStation 5");
    expect(ps).toEqual(expect.arrayContaining(["console", "indoor"]));
    expect(ps).not.toContain("cardio");
  });

  it("instruments, art and e-readers infer their grouping tags", () => {
    expect(inferAmenityTags("Guitar")).toContain("music");
    expect(inferAmenityTags("Easel + canvas")).toContain("art");
    expect(inferAmenityTags("Kindle")).toContain("reading");
  });
});

describe("applyAmenitySubstitutions — court bug guard + characterization", () => {
  it("does NOT route a rainy-day workout through a tennis court", () => {
    const [out] = applyAmenitySubstitutions([movementBlock()], RAIN, [
      "Tennis court",
    ]);
    expect(out.recommendation).not.toMatch(/court/i);
    expect(out.recommendation).toMatch(/indoors/i);
  });

  it("still routes through a tagged VR cardio game (unchanged behavior)", () => {
    const [out] = applyAmenitySubstitutions([movementBlock()], RAIN, [
      {
        label: "Beat Saber",
        category: "game",
        tags: ["vr", "cardio", "indoor"],
      },
    ]);
    expect(out.recommendation).toMatch(/Beat Saber/);
  });

  it("treats a free-typed racket as the indoor-cardio fallback", () => {
    const [out] = applyAmenitySubstitutions([movementBlock()], RAIN, [
      "Racket",
    ]);
    expect(out.recommendation).toMatch(/Racket/);
  });
});
