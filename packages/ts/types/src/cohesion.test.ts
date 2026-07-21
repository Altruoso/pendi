import { describe, expect, it } from "vitest";
import {
  Achievement,
  Allocation,
  PlanBlock,
  ProgressEvent,
  ProgressUnit,
  ProjectCadence,
  Pursuit,
  PursuitKind,
  PursuitUnit,
  pursuitShapeOf,
} from "./index.js";

const iso = "2026-07-21T09:00:00.000Z";

describe("pursuitShapeOf — the lossless decomposition of PursuitKind", () => {
  it("derives axes for every legacy kind, so nothing needs migrating first", () => {
    // If a kind is ever added without a mapping this throws, which is the point.
    for (const kind of PursuitKind.options) {
      const shape = pursuitShapeOf({ kind });
      expect(shape, kind).toBeDefined();
      expect(typeof shape.terminal, kind).toBe("boolean");
    }
  });

  it("maps each kind to the axes it actually meant", () => {
    expect(pursuitShapeOf({ kind: "finish-show" })).toEqual({
      terminal: true,
      totalSource: "catalog",
    });
    expect(pursuitShapeOf({ kind: "finish-game" })).toEqual({
      terminal: true,
      totalSource: "catalog",
    });
    expect(pursuitShapeOf({ kind: "milestone" })).toEqual({
      terminal: true,
      totalSource: "elicited",
    });
    expect(pursuitShapeOf({ kind: "one-off" })).toEqual({
      terminal: true,
      totalSource: "none",
    });
  });

  it("is the ONLY kind without a finish line", () => {
    const nonTerminal = PursuitKind.options.filter(
      (k) => !pursuitShapeOf({ kind: k }).terminal,
    );
    expect(nonTerminal).toEqual(["eternal"]);
  });

  it("lets an explicit shape override the kind, so a practice can grow a finish line", () => {
    // The pianist case: a lifelong practice that now carries a dated
    // deliverable. The kind stays `eternal` on the wire; the axes say otherwise.
    expect(
      pursuitShapeOf({
        kind: "eternal",
        shape: { terminal: true, totalSource: "elicited" },
      }),
    ).toEqual({ terminal: true, totalSource: "elicited" });
  });

  it("accepts a pursuit that carries no shape at all (back-compat)", () => {
    const legacy = Pursuit.parse({
      id: "p1",
      title: "Finish Silksong",
      kind: "finish-game",
      progress: { unit: "hours", current: 4 },
      createdAt: iso,
    });
    expect(legacy.shape).toBeUndefined();
    expect(pursuitShapeOf(legacy).totalSource).toBe("catalog");
  });
});

describe("ProgressEvent — one ledger over both old log shapes", () => {
  it("covers every pursuit unit plus minutes", () => {
    for (const u of PursuitUnit.options) {
      expect(ProgressUnit.options).toContain(u);
    }
    expect(ProgressUnit.options).toContain("minutes");
  });

  it("carries a project-step delta in minutes", () => {
    const ev = ProgressEvent.parse({
      at: iso,
      subject: { kind: "project-step", id: "s1" },
      delta: 45,
      unit: "minutes",
    });
    expect(ev.source).toBe("user");
  });

  it("keeps corrections as negative deltas rather than a separate shape", () => {
    const ev = ProgressEvent.parse({
      at: iso,
      subject: { kind: "pursuit", id: "p1" },
      delta: -2,
      unit: "episodes",
      source: "media-sync",
    });
    expect(ev.delta).toBe(-2);
  });
});

describe("Allocation — the declared split of time already committed", () => {
  it("models reserved headspace as an open target with no id", () => {
    const a = Allocation.parse({
      id: "a1",
      container: { kind: "commitment", id: "c1" },
      target: { kind: "open" },
      label: "Marketing",
      minutesPerDay: 180,
      createdAt: iso,
    });
    expect(a.target.id).toBeUndefined();
    expect(a.archived).toBe(false);
  });

  it("models a project that belongs to the job it came from", () => {
    const a = Allocation.parse({
      id: "a2",
      container: { kind: "commitment", id: "c1" },
      target: { kind: "project", id: "proj1" },
      minutesPerDay: 240,
      days: ["MO", "TU", "WE", "TH", "FR"],
      createdAt: iso,
    });
    expect(a.target.kind).toBe("project");
    expect(a.days).toHaveLength(5);
  });

  it("can hang off a pursuit, so a project can consume a practice's slot", () => {
    const a = Allocation.parse({
      id: "a3",
      container: { kind: "pursuit", id: "piano" },
      target: { kind: "project", id: "moonlight-3rd-mvt" },
      minutesPerDay: 45,
      createdAt: iso,
    });
    expect(a.container.kind).toBe("pursuit");
  });
});

describe("ProjectCadence — recurring work that never becomes a step", () => {
  it("accepts a weekday cadence", () => {
    const c = ProjectCadence.parse({
      id: "c1",
      projectId: "proj1",
      title: "Send beta invites",
      minutesPerOccurrence: 60,
      days: ["MO"],
      createdAt: iso,
    });
    expect(c.archived).toBe(false);
  });

  it("accepts an interval cadence", () => {
    expect(() =>
      ProjectCadence.parse({
        id: "c2",
        projectId: "proj1",
        title: "Changelog",
        minutesPerOccurrence: 30,
        everyNDays: 14,
        createdAt: iso,
      }),
    ).not.toThrow();
  });

  it("rejects a cadence with no recurrence at all", () => {
    expect(() =>
      ProjectCadence.parse({
        id: "c3",
        projectId: "proj1",
        title: "Nothing",
        minutesPerOccurrence: 30,
        createdAt: iso,
      }),
    ).toThrow();
  });
});

describe("PlanBlock.parentUid — containment is a hint, never an invariant", () => {
  const base = {
    id: "b1",
    title: "Draft the report",
    start: iso,
    end: "2026-07-21T10:00:00.000Z",
  };

  it("is optional, so every existing block still parses", () => {
    expect(PlanBlock.parse(base).parentUid).toBeUndefined();
  });

  it("carries the container when the placer knows it", () => {
    const b = PlanBlock.parse({
      ...base,
      uid: "project-proj1-s1",
      parentUid: "commit-work-0",
    });
    expect(b.parentUid).toBe("commit-work-0");
  });
});

describe("Achievement — what a practice produced, not how long it ran", () => {
  it("records a completed unit against its long-lived subject", () => {
    const a = Achievement.parse({
      id: "ach1",
      subject: { kind: "pursuit", id: "piano" },
      title: "Moonlight Sonata, 3rd movement",
      completedAt: iso,
      effortMin: 620,
    });
    expect(a.subject.kind).toBe("pursuit");
    expect(a.effortMin).toBe(620);
  });

  it("does not require an effort figure — hours are not the point", () => {
    expect(() =>
      Achievement.parse({
        id: "ach2",
        subject: { kind: "practice", id: "guitar" },
        title: "Barre chords, clean",
        completedAt: iso,
      }),
    ).not.toThrow();
  });
});
