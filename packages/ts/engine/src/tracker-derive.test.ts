import { describe, expect, it, vi } from "vitest";
import type { TrackerGroup, TrackerSignalSpec } from "@pendi/types";
import {
  deriveTrackerSpec,
  MAX_TRACKER_SOURCES,
  type TrackerDerivePorts,
} from "./tracker-derive.js";

// A port with every method defaulting to "no data"; override just what a test
// exercises. counterSeries is a spy so we can assert the batching (one call per
// captured system, not one per ref).
function makePorts(over: Partial<TrackerDerivePorts> = {}): TrackerDerivePorts {
  return {
    planBalanceHistory: async () => [],
    messagesSent: async () => [],
    messagesReceived: async () => [],
    reactionsGiven: async () => [],
    storiesPosted: async () => [],
    readsBetween: async () => [],
    libraryCreated: async () => [],
    pursuit: async () => null,
    project: async () => null,
    trackedMedia: async () => [],
    counterSeries: async (_kind, refs) =>
      refs.length ? Object.fromEntries(refs.map((r) => [r, {}])) : { "": {} },
    group: async () => null,
    ...over,
  };
}

const FROM = "2026-07-10";
const TO = "2026-07-16";

describe("deriveTrackerSpec — capture batching", () => {
  it("reads a group's captured refs in ONE batched query, split per ref", async () => {
    const counterSeries = vi.fn(async () => ({
      r1: { "2026-07-15": 1 },
      r2: { "2026-07-15": 1 },
    }));
    const group: TrackerGroup = {
      id: "g1",
      name: "Morning things",
      refKind: "rhythm",
      members: [{ ref: "r1" }, { ref: "r2" }],
      createdAt: "2026-07-01T00:00:00.000Z",
    };
    const spec: TrackerSignalSpec = {
      system: "rhythm",
      metric: "done",
      groupId: "g1",
      aggregate: "distinct",
    };
    const out = await deriveTrackerSpec(
      makePorts({ counterSeries, group: async () => group }),
      spec,
      FROM,
      TO,
      0,
    );
    // Both rhythms done that day → distinct = 2.
    expect(out).toEqual({ "2026-07-15": 2 });
    // ONE query for the whole kind, carrying both refs — not one per ref.
    expect(counterSeries).toHaveBeenCalledTimes(1);
    expect(counterSeries).toHaveBeenCalledWith(
      "rhythm",
      ["r1", "r2"],
      FROM,
      TO,
    );
  });

  it('a ref-less captured spec reads the kind aggregate under the "" key', async () => {
    const counterSeries = vi.fn(async () => ({ "": { "2026-07-15": 4 } }));
    const spec: TrackerSignalSpec = {
      system: "media",
      metric: "episodes",
      aggregate: "sum",
    };
    const out = await deriveTrackerSpec(
      makePorts({ counterSeries }),
      spec,
      FROM,
      TO,
      0,
    );
    expect(out).toEqual({ "2026-07-15": 4 });
    expect(counterSeries).toHaveBeenCalledWith("media", [], FROM, TO);
  });
});

describe("deriveTrackerSpec — media filter expansion", () => {
  it('expands an "any anime" filter to its shows and folds by presence', async () => {
    const counterSeries = vi.fn(async () => ({
      m1: { "2026-07-15": 2 },
      m3: {},
    }));
    const spec: TrackerSignalSpec = {
      system: "media",
      metric: "episodes",
      sources: [
        { system: "media", metric: "episodes", filter: { kind: "anime" } },
      ],
      aggregate: "any",
    };
    const out = await deriveTrackerSpec(
      makePorts({
        counterSeries,
        trackedMedia: async () => [
          { id: "m1", kind: "anime" },
          { id: "m2", kind: "tv" }, // filtered out
          { id: "m3", kind: "anime" },
        ],
      }),
      spec,
      FROM,
      TO,
      0,
    );
    // Watched an anime that day (m1) → presence = 1.
    expect(out).toEqual({ "2026-07-15": 1 });
    expect(counterSeries).toHaveBeenCalledWith("media", ["m1", "m3"], FROM, TO);
  });
});

describe("deriveTrackerSpec — empty selection is empty, not the whole system", () => {
  it("a groupId that resolves to nothing yields {} (never derives all)", async () => {
    const counterSeries = vi.fn(async () => ({ "": { "2026-07-15": 99 } }));
    const spec: TrackerSignalSpec = {
      system: "rhythm",
      metric: "done",
      groupId: "gone",
      aggregate: "sum",
    };
    const out = await deriveTrackerSpec(
      makePorts({ counterSeries, group: async () => null }),
      spec,
      FROM,
      TO,
      0,
    );
    expect(out).toEqual({});
    // Crucially, it must NOT fall back to a whole-kind aggregate query.
    expect(counterSeries).not.toHaveBeenCalled();
  });

  it("no group AND no sources DOES default to the whole system", async () => {
    const counterSeries = vi.fn(async () => ({ "": { "2026-07-15": 7 } }));
    const spec: TrackerSignalSpec = {
      system: "rhythm",
      metric: "done",
      aggregate: "sum",
    };
    const out = await deriveTrackerSpec(
      makePorts({ counterSeries }),
      spec,
      FROM,
      TO,
      0,
    );
    expect(out).toEqual({ "2026-07-15": 7 });
  });
});

describe("deriveTrackerSpec — messages direction", () => {
  it('metric "received" reads the inbound port, scoped to the ref conversation', async () => {
    const messagesReceived = vi.fn(async () => [
      { createdAt: "2026-07-15T10:00:00.000Z", conversation: "dm:a:b" },
      { createdAt: "2026-07-15T11:00:00.000Z", conversation: "dm:a:b" },
    ]);
    const messagesSent = vi.fn(async () => [
      { createdAt: "2026-07-15T12:00:00.000Z", conversation: "dm:a:b" },
    ]);
    const spec: TrackerSignalSpec = {
      system: "messages",
      metric: "received",
      sources: [{ system: "messages", metric: "received", ref: "dm:a:b" }],
      aggregate: "sum",
    };
    const out = await deriveTrackerSpec(
      makePorts({ messagesReceived, messagesSent }),
      spec,
      FROM,
      TO,
      0,
    );
    expect(out).toEqual({ "2026-07-15": 2 });
    expect(messagesReceived).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      "dm:a:b",
    );
    expect(messagesSent).not.toHaveBeenCalled();
  });
});

describe("deriveTrackerSpec — window clamp + resilience", () => {
  it("drops days outside [from, to] that a widened UTC read spilled in", async () => {
    const spec: TrackerSignalSpec = {
      system: "reader",
      metric: "read",
      aggregate: "sum",
    };
    const out = await deriveTrackerSpec(
      makePorts({
        readsBetween: async () => [
          { readAt: "2026-07-09T10:00:00.000Z" }, // before FROM → dropped
          { readAt: "2026-07-15T10:00:00.000Z" }, // in window → kept
        ],
      }),
      spec,
      FROM,
      TO,
      0,
    );
    expect(out).toEqual({ "2026-07-15": 1 });
  });

  it("a source that throws is warned and skipped, the rest still fold", async () => {
    const warn = vi.fn();
    const spec: TrackerSignalSpec = {
      system: "reader",
      metric: "read",
      sources: [
        { system: "reader", metric: "read" },
        { system: "library", metric: "uploaded" },
      ],
      aggregate: "sum",
    };
    const out = await deriveTrackerSpec(
      makePorts({
        warn,
        readsBetween: async () => {
          throw new Error("reader boom");
        },
        libraryCreated: async () => [{ createdAt: "2026-07-15T10:00:00.000Z" }],
      }),
      spec,
      FROM,
      TO,
      0,
    );
    expect(out).toEqual({ "2026-07-15": 1 });
    expect(warn).toHaveBeenCalled();
  });

  it("caps runaway expansion and reports the truncation", async () => {
    const warn = vi.fn();
    const counterSeries = vi.fn(async (_k: string, refs: string[]) =>
      Object.fromEntries(refs.map((r) => [r, {}])),
    );
    const many = Array.from({ length: MAX_TRACKER_SOURCES + 50 }, (_v, i) => ({
      id: `m${i}`,
      kind: "anime",
    }));
    const spec: TrackerSignalSpec = {
      system: "media",
      metric: "episodes",
      sources: [
        { system: "media", metric: "episodes", filter: { kind: "anime" } },
      ],
      aggregate: "sum",
    };
    await deriveTrackerSpec(
      makePorts({ warn, counterSeries, trackedMedia: async () => many }),
      spec,
      FROM,
      TO,
      0,
    );
    expect(warn).toHaveBeenCalled();
    // Exactly the cap made it into the (single, batched) capture query.
    expect(counterSeries.mock.calls[0][1]).toHaveLength(MAX_TRACKER_SOURCES);
  });
});
