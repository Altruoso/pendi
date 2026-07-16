import { describe, expect, it } from "vitest";
import type { KnownPlace, PlanBlock } from "@pendi/types";
import {
  type ArrivalNow,
  type ArrivalSignal,
  haversineM,
  matchArrival,
} from "./arrival.js";

const DATE = "2026-07-16";

const gym: KnownPlace = {
  id: "pl_gym",
  label: "Cult Gym",
  lat: 30.7046,
  lon: 76.7179,
  radiusM: 150,
  category: "fitness",
  autoConfirm: false,
};
const cafe: KnownPlace = {
  ...gym,
  id: "pl_cafe",
  label: "Blue Tokai",
  // ~500 m north of the gym.
  lat: 30.7091,
  category: "other",
};

const block = (
  over: Partial<PlanBlock> & Pick<PlanBlock, "uid">,
): PlanBlock => ({
  id: `${DATE}-${over.uid}`,
  recurring: true,
  title: "Gym",
  start: `${DATE}T18:00:00Z`,
  end: `${DATE}T19:00:00Z`,
  kind: "movement",
  energy: "medium",
  recommendation: "",
  activityType: "movement",
  energyRequirement: 0.5,
  expectedEnergyDelta: 0,
  value: 0.5,
  placeId: "pl_gym",
  ...over,
});

/** A fix standing right at the gym, `accM` meters of stated accuracy. */
const atGym = (accM = 20, at = 0): ArrivalSignal => ({
  kind: "location",
  lat: gym.lat,
  lon: gym.lon,
  accuracyM: accM,
  at,
});

/** now at HH:MM local on DATE; ms 0 so `at: 0` fixes are always fresh. */
const at = (hhmm: string): ArrivalNow => ({
  date: DATE,
  minOfDay: Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)),
  ms: 0,
});

describe("haversineM", () => {
  it("matches a known pair within 1%", () => {
    // Paris → London ≈ 343.5 km
    const d = haversineM(48.8566, 2.3522, 51.5074, -0.1278);
    expect(d).toBeGreaterThan(340_000);
    expect(d).toBeLessThan(347_000);
  });
});

describe("matchArrival — window", () => {
  it("opens leadMin early and closes at end, boundaries inclusive", () => {
    const blocks = [block({ uid: "b1" })];
    expect(matchArrival(blocks, [gym], atGym(), at("17:40"))).toHaveLength(1);
    expect(matchArrival(blocks, [gym], atGym(), at("17:39"))).toHaveLength(0);
    expect(matchArrival(blocks, [gym], atGym(), at("19:00"))).toHaveLength(1);
    expect(matchArrival(blocks, [gym], atGym(), at("19:01"))).toHaveLength(0);
  });

  it("skips blocks on another date", () => {
    const blocks = [
      block({
        uid: "b1",
        start: "2026-07-15T18:00:00Z",
        end: "2026-07-15T19:00:00Z",
      }),
    ];
    expect(matchArrival(blocks, [gym], atGym(), at("18:30"))).toHaveLength(0);
  });

  it("autoConfirm never widens the window", () => {
    const auto = { ...gym, autoConfirm: true };
    const blocks = [block({ uid: "b1" })];
    expect(matchArrival(blocks, [auto], atGym(), at("17:30"))).toHaveLength(0);
  });
});

describe("matchArrival — signal validity", () => {
  const blocks = [block({ uid: "b1" })];

  it("a stale fix verifies nothing", () => {
    const now = { ...at("18:30"), ms: 300_000 };
    expect(matchArrival(blocks, [gym], atGym(20, 0), now)).toHaveLength(0);
    expect(matchArrival(blocks, [gym], atGym(20, 250_000), now)).toHaveLength(
      1,
    );
  });

  it("a fix coarser than maxAccuracyM verifies nothing", () => {
    expect(matchArrival(blocks, [gym], atGym(501), at("18:30"))).toHaveLength(
      0,
    );
    expect(matchArrival(blocks, [gym], atGym(500), at("18:30"))).toHaveLength(
      1,
    );
  });
});

describe("matchArrival — radius & accuracy slack", () => {
  // ~200 m north of the gym (1° lat ≈ 111.32 km).
  const nearby: ArrivalSignal = {
    kind: "location",
    lat: gym.lat + 200 / 111_320,
    lon: gym.lon,
    accuracyM: 20,
    at: 0,
  };
  const blocks = [block({ uid: "b1" })];

  it("matches inside radius + capped slack, not outside", () => {
    // 200 m out, radius 150: accuracy 20 → ring 170, no match.
    expect(matchArrival(blocks, [gym], nearby, at("18:30"))).toHaveLength(0);
    // accuracy 60 → ring 210, match.
    expect(
      matchArrival(blocks, [gym], { ...nearby, accuracyM: 60 }, at("18:30")),
    ).toHaveLength(1);
    // accuracy 400 is capped at 100 slack → ring 250 matches 200 m out, but a
    // place 400 m from the FIX (600 m north of the gym) must NOT match
    // through sheer inaccuracy.
    const far = { ...gym, id: "pl_far", lat: gym.lat + 600 / 111_320 };
    const m = matchArrival(
      [block({ uid: "b1" }), block({ uid: "b2", placeId: "pl_far" })],
      [gym, far],
      { ...nearby, accuracyM: 400 },
      at("18:30"),
    );
    expect(m.map((x) => x.placeId)).toEqual(["pl_gym"]);
  });

  it("reports the rounded distance and echoes autoConfirm", () => {
    const [m] = matchArrival(
      blocks,
      [{ ...gym, autoConfirm: true }],
      atGym(),
      at("18:30"),
    );
    expect(m.distanceM).toBe(0);
    expect(m.autoConfirm).toBe(true);
  });
});

describe("matchArrival — block filtering", () => {
  it("skips outcomed blocks, success AND fail", () => {
    const blocks = [
      block({ uid: "done", outcome: "success" }),
      block({ uid: "missed", outcome: "fail" }),
      block({ uid: "open" }),
    ];
    const m = matchArrival(blocks, [gym], atGym(), at("18:30"));
    expect(m.map((x) => x.uid)).toEqual(["open"]);
  });

  it("skips untagged blocks and dangling placeIds", () => {
    const blocks = [
      block({ uid: "plain", placeId: undefined }),
      block({ uid: "dangling", placeId: "pl_deleted" }),
    ];
    expect(matchArrival(blocks, [gym], atGym(), at("18:30"))).toHaveLength(0);
  });
});

describe("matchArrival — ordering", () => {
  it("nearest place wins when two radii contain the fix", () => {
    // Standing between them, slightly nearer the gym; both radii 1000.
    const wide = { ...gym, radiusM: 1000 };
    const wideCafe = { ...cafe, radiusM: 1000 };
    const between: ArrivalSignal = {
      kind: "location",
      lat: gym.lat + 200 / 111_320,
      lon: gym.lon,
      accuracyM: 10,
      at: 0,
    };
    const blocks = [
      block({ uid: "coffee", placeId: "pl_cafe", start: `${DATE}T18:00:00Z` }),
      block({ uid: "lift", placeId: "pl_gym" }),
    ];
    const m = matchArrival(blocks, [wide, wideCafe], between, at("18:30"));
    expect(m.map((x) => x.uid)).toEqual(["lift", "coffee"]);
  });

  it("in-window ranks before lead-only; then start, then uid", () => {
    const blocks = [
      // 18:40 now: session is in lead (starts 19:00), lift is in-window.
      block({
        uid: "session",
        start: `${DATE}T19:00:00Z`,
        end: `${DATE}T20:00:00Z`,
      }),
      block({ uid: "lift" }),
    ];
    const m = matchArrival(blocks, [gym], atGym(), at("18:40"));
    expect(m.map((x) => x.uid)).toEqual(["lift", "session"]);
    // Same window, uid tiebreak is deterministic.
    const twins = [block({ uid: "b" }), block({ uid: "a" })];
    expect(
      matchArrival(twins, [gym], atGym(), at("18:30")).map((x) => x.uid),
    ).toEqual(["a", "b"]);
  });

  it("back-to-back same-place blocks each get their turn", () => {
    const blocks = [
      block({ uid: "gym1" }),
      block({
        uid: "stretch",
        start: `${DATE}T19:00:00Z`,
        end: `${DATE}T19:30:00Z`,
      }),
    ];
    // 18:05 — only gym1 (stretch's lead opens 18:40).
    expect(
      matchArrival(blocks, [gym], atGym(), at("18:05")).map((x) => x.uid),
    ).toEqual(["gym1"]);
    // 18:45 — both, gym1 (in-window) first.
    expect(
      matchArrival(blocks, [gym], atGym(), at("18:45")).map((x) => x.uid),
    ).toEqual(["gym1", "stretch"]);
    // gym1 marked done → stretch's turn.
    const later = [{ ...blocks[0], outcome: "success" as const }, blocks[1]];
    expect(
      matchArrival(later, [gym], atGym(), at("19:05")).map((x) => x.uid),
    ).toEqual(["stretch"]);
  });
});

describe("matchArrival — focus signals (Phase 3 contract)", () => {
  const tagged = { ...gym, focusTag: "gym" };
  const focus = (tag: string): ArrivalSignal => ({ kind: "focus", tag, at: 0 });

  it("matches on exact focusTag only", () => {
    const blocks = [block({ uid: "b1" })];
    expect(
      matchArrival(blocks, [tagged], focus("gym"), at("18:30")),
    ).toHaveLength(1);
    expect(
      matchArrival(blocks, [tagged], focus("Gym"), at("18:30")),
    ).toHaveLength(0);
    expect(matchArrival(blocks, [gym], focus("gym"), at("18:30"))).toHaveLength(
      0,
    );
  });

  it("carries no distance", () => {
    const [m] = matchArrival(
      [block({ uid: "b1" })],
      [tagged],
      focus("gym"),
      at("18:30"),
    );
    expect(m.distanceM).toBeUndefined();
  });
});
