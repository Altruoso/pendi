import { describe, expect, it } from "vitest";
import {
  Achievement,
  Commitment,
  PlanBlock,
  ProgressEvent,
  ProgressUnit,
  ProjectCadence,
  Pursuit,
  PursuitKind,
  PursuitUnit,
  TimeSlice,
  cadenceWindowOk,
  progressMinutes,
  pursuitShapeOf,
} from "./index.js";

const iso = "2026-07-21T09:00:00.000Z";

describe("pursuitShapeOf — the decomposition of PursuitKind", () => {
  it("derives axes for every legacy kind, so nothing needs migrating first", () => {
    for (const kind of PursuitKind.options) {
      const shape = pursuitShapeOf({ kind });
      expect(shape, kind).toBeDefined();
      expect(typeof shape.terminal, kind).toBe("boolean");
    }
  });

  it("is the ONLY kind without a finish line", () => {
    const nonTerminal = PursuitKind.options.filter(
      (k) => !pursuitShapeOf({ kind: k }).terminal,
    );
    expect(nonTerminal).toEqual(["eternal"]);
  });

  // The losslessness claim, tested against the branches that actually exist.
  // If the axes cannot reproduce a live `kind` switch, the decomposition has
  // dropped information and any code that "reads shape instead of kind" is
  // silently wrong. These mirror engine/src/pursuits.ts and
  // agent/src/tools/create-pursuit.llm.tool.ts.
  describe("reproduces every live kind branch", () => {
    it("category (CATEGORY_FOR_KIND): book reads, game and show play", () => {
      const categoryOf = (k: PursuitKind) => {
        const { medium, terminal } = pursuitShapeOf({ kind: k });
        if (!terminal) return "practice";
        if (medium === "text") return "read";
        if (medium === "game" || medium === "screen") return "play";
        return "other";
      };
      expect(categoryOf("finish-book")).toBe("read");
      expect(categoryOf("finish-game")).toBe("play");
      expect(categoryOf("finish-show")).toBe("play");
      expect(categoryOf("eternal")).toBe("practice");
      expect(categoryOf("milestone")).toBe("other");
      expect(categoryOf("one-off")).toBe("other");
    });

    it("default unit (UNIT_FOR_KIND) splits the three media apart", () => {
      const unitOf = (k: PursuitKind) =>
        ({
          game: "hours",
          screen: "episodes",
          text: "chapters",
          none: "sessions",
        })[pursuitShapeOf({ kind: k }).medium];
      expect(unitOf("finish-game")).toBe("hours");
      expect(unitOf("finish-show")).toBe("episodes");
      expect(unitOf("finish-book")).toBe("chapters");
    });

    it("leisure nature default (natureDefaultsForKind)", () => {
      const isLeisureByDefault = (k: PursuitKind) => {
        const { medium, terminal } = pursuitShapeOf({ kind: k });
        return medium !== "none" || !terminal;
      };
      for (const k of [
        "finish-game",
        "finish-show",
        "finish-book",
        "eternal",
      ] as const) {
        expect(isLeisureByDefault(k), k).toBe(true);
      }
      for (const k of ["milestone", "one-off"] as const) {
        expect(isLeisureByDefault(k), k).toBe(false);
      }
    });

    it("comfort-game detection is finish-game alone", () => {
      const comfort = PursuitKind.options.filter(
        (k) => pursuitShapeOf({ kind: k }).medium === "game",
      );
      expect(comfort).toEqual(["finish-game"]);
    });
  });

  it("degrades instead of throwing on a kind written by an older build", () => {
    // On-device rows outlive enum changes; a day plan must never die mid-render.
    const shape = pursuitShapeOf({ kind: "not-a-kind" as PursuitKind });
    expect(shape).toBeDefined();
    expect(shape.medium).toBe("none");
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
  const base = {
    id: "e1",
    at: iso,
    subject: { kind: "project-step" as const, id: "s1" },
  };

  it("covers every pursuit unit plus minutes", () => {
    for (const u of PursuitUnit.options)
      expect(ProgressUnit.options).toContain(u);
    expect(ProgressUnit.options).toContain("minutes");
  });

  it("keeps corrections as negative deltas rather than a separate shape", () => {
    const ev = ProgressEvent.parse({
      ...base,
      subject: { kind: "pursuit", id: "p1" },
      delta: -2,
      unit: "episodes",
      source: "media-sync",
    });
    expect(ev.delta).toBe(-2);
  });

  // hours and minutes coexist in one ledger and differ by 60. Summing raw
  // deltas is the arithmetic bug this helper exists to prevent.
  it("converts hours and minutes to a common unit", () => {
    expect(progressMinutes({ delta: 45, unit: "minutes" })).toBe(45);
    expect(progressMinutes({ delta: 2, unit: "hours" })).toBe(120);
  });

  it("refuses to guess minutes for units that have no fixed minute value", () => {
    for (const unit of [
      "episodes",
      "chapters",
      "pages",
      "percent",
      "sessions",
    ] as const) {
      expect(progressMinutes({ delta: 3, unit }), unit).toBeNull();
    }
  });
});

describe("TimeSlice — the declared split of time already committed", () => {
  const base = {
    id: "a1",
    container: { kind: "commitment" as const, id: "c1" },
    minutesPerDay: 180,
    createdAt: iso,
  };

  it("models purposeful time whose name IS the target", () => {
    const a = TimeSlice.parse({
      ...base,
      target: { kind: "open", label: "Marketing" },
    });
    expect(a.target).toEqual({ kind: "open", label: "Marketing" });
    expect(a.archived).toBe(false);
  });

  it("rejects an open slice with no label — two of them would be indistinguishable", () => {
    expect(() =>
      TimeSlice.parse({ ...base, target: { kind: "open" } }),
    ).toThrow();
  });

  it("rejects a reference target with nothing to refer to", () => {
    expect(() =>
      TimeSlice.parse({ ...base, target: { kind: "project" } }),
    ).toThrow();
    expect(() =>
      TimeSlice.parse({ ...base, target: { kind: "pursuit" } }),
    ).toThrow();
  });

  it("carries a user-declared register, since an open slice has no entity to inherit one from", () => {
    const a = TimeSlice.parse({
      ...base,
      target: { kind: "open", label: "Marketing" },
      natures: ["obligation"],
    });
    expect(a.natures).toEqual(["obligation"]);
  });

  it("can hang off a pursuit, so a project can consume a practice's slot", () => {
    const a = TimeSlice.parse({
      ...base,
      container: { kind: "pursuit", id: "piano" },
      target: { kind: "project", id: "moonlight-3rd-mvt" },
      minutesPerDay: 45,
    });
    expect(a.container.kind).toBe("pursuit");
  });
});

describe("Commitment.headspaceMin — the ceiling slices cannot express", () => {
  it("is optional, so no existing commitment changes behaviour", () => {
    expect(Commitment.parse({ id: "c1" }).headspaceMin).toBeUndefined();
  });

  it("records how much of a container is actually penetrable", () => {
    expect(Commitment.parse({ id: "c1", headspaceMin: 120 }).headspaceMin).toBe(
      120,
    );
  });
});

describe("ProjectCadence — recurring work that never becomes a step", () => {
  const base = {
    id: "c1",
    projectId: "proj1",
    title: "Send beta invites",
    createdAt: iso,
  };

  it("defaults to the flexible form the evidence prefers", () => {
    const c = ProjectCadence.parse({
      ...base,
      recurrence: { kind: "volume", minutesPerPeriod: 480, periodDays: 14 },
    });
    expect(c.recurrence.kind).toBe("volume");
  });

  it("still allows weekday and interval forms", () => {
    expect(() =>
      ProjectCadence.parse({
        ...base,
        recurrence: {
          kind: "weekdays",
          days: ["MO"],
          minutesPerOccurrence: 60,
        },
      }),
    ).not.toThrow();
    expect(() =>
      ProjectCadence.parse({
        ...base,
        recurrence: {
          kind: "interval",
          everyNDays: 14,
          minutesPerOccurrence: 30,
        },
      }),
    ).not.toThrow();
  });

  it("cannot carry both forms at once — the off-variant key is not retained", () => {
    const c = ProjectCadence.parse({
      ...base,
      recurrence: {
        kind: "weekdays",
        days: ["MO"],
        everyNDays: 7,
        minutesPerOccurrence: 60,
      },
    });
    expect(c.recurrence).not.toHaveProperty("everyNDays");
  });

  it("flags a window that ends before it starts", () => {
    expect(cadenceWindowOk({ from: "2026-08-01", to: "2026-07-01" })).toBe(
      false,
    );
    expect(cadenceWindowOk({ from: "2026-07-01", to: "2026-08-01" })).toBe(
      true,
    );
    expect(cadenceWindowOk({})).toBe(true);
  });

  // The schema must stay derivable: this file builds request DTOs from entity
  // schemas at module top level, and a refinement makes those throw at import.
  it("supports the .omit().partial() pattern request DTOs are built with", () => {
    expect(() =>
      ProjectCadence.omit({ id: true, createdAt: true }).partial(),
    ).not.toThrow();
  });
});

describe("PlanBlock — containment and time precision", () => {
  const base = {
    id: "b1",
    title: "Draft the report",
    start: iso,
    end: "2026-07-21T10:00:00.000Z",
  };

  it("keeps containment optional, so every existing block still parses", () => {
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

  it("leaves precision absent so no existing block silently becomes a window", () => {
    // Absent means slot. Optional, not defaulted: a default would make the
    // field required on the output type and break every construction site.
    expect(PlanBlock.parse(base).precision).toBeUndefined();
  });

  it("can claim its time as a window instead", () => {
    expect(PlanBlock.parse({ ...base, precision: "window" }).precision).toBe(
      "window",
    );
  });
});

describe("Achievement — what a practice produced, not how long it ran", () => {
  it("records a completed unit against its long-lived subject", () => {
    const a = Achievement.parse({
      id: "ach1",
      subject: { kind: "pursuit", id: "piano" },
      title: "Moonlight Sonata, 3rd movement",
      completedAt: iso,
    });
    expect(a.subject.kind).toBe("pursuit");
    expect(a.source).toBe("user");
  });

  it("stores no effort total — that number is one groupBy from a scoreboard", () => {
    const a = Achievement.parse({
      id: "ach2",
      subject: { kind: "pursuit", id: "guitar" },
      title: "Barre chords, clean",
      completedAt: iso,
      effortMin: 620,
    });
    expect(a).not.toHaveProperty("effortMin");
  });
});
