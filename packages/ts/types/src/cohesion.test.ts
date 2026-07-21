import { describe, expect, it } from "vitest";
import {
  Achievement,
  AchievementView,
  CreateAchievementRequest,
  CreateProjectCadenceRequest,
  CreateTimeSliceRequest,
  RecordProgressRequest,
  UpdateTimeSliceRequest,
  UpdateAchievementRequest,
  UpdateProjectCadenceRequest,
  Commitment,
  CreatePursuitRequest,
  PlanBlock,
  ProgressEvent,
  ProgressUnit,
  ProjectCadence,
  Pursuit,
  PursuitKind,
  PursuitUnit,
  TimeSlice,
  cadenceWindowOk,
  NatureTag,
  mayShowTally,
  precisionFor,
  precisionForBlock,
  progressMinutes,
  sumProgressMinutes,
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

  it("is injective, so EVERY kind branch is reproducible — not just the four above", () => {
    // The strong property. Four hand-written reproductions only cover the
    // branches someone remembered to look for; distinctness covers the ones
    // they missed, and any future branch too. If two kinds ever collapse to
    // one shape, some existing switch has become underivable.
    const shapes = PursuitKind.options.map((k) =>
      JSON.stringify(pursuitShapeOf({ kind: k })),
    );
    expect(new Set(shapes).size).toBe(PursuitKind.options.length);
  });

  it("lets an explicit shape override the kind, where the kind is genuinely wrong", () => {
    // The legitimate divergence: a tracked show whose total the person set
    // themselves rather than taking from the catalog.
    const shape = pursuitShapeOf({
      kind: "finish-show",
      shape: { terminal: true, totalSource: "elicited", medium: "screen" },
    });
    expect(shape.totalSource).toBe("elicited");
    expect(shape.medium).toBe("screen");
  });
});

describe("the pianist case — a practice that holds a dated deliverable", () => {
  // The DoD item, as an executable statement rather than only a docstring.
  // INERT today: engine/src/pursuits.ts still returns null goal-distance for
  // `eternal`, and the API strips total/targetDate on write. This is the shape
  // the engine and API tracks have to honour.
  const practice = {
    id: "piano",
    title: "Perfect the piano",
    kind: "eternal" as const,
    progress: { unit: "hours" as const, current: 240 },
    createdAt: iso,
  };
  const deliverable = {
    id: "moonlight-3",
    title: "Moonlight Sonata, 3rd movement",
    kind: "milestone" as const,
    parentPursuitId: "piano",
    progress: { unit: "sessions" as const, current: 6, total: 10 },
    targetDate: "2026-07-24",
    createdAt: iso,
  };

  it("keeps the practice non-terminal, so its ledger can never say 'remaining'", () => {
    // The whole hazard in one assertion. `progress.current` on a practice IS
    // the lifetime ledger (240 hours), so if the practice were ever terminal,
    // goal distance would be computed against the ledger and a lifelong
    // pursuit would render "almost done".
    const parent = Pursuit.parse(practice);
    expect(pursuitShapeOf(parent).terminal).toBe(false);
    expect(parent.progress.total).toBeUndefined();
  });

  it("carries the finish line on the child, with its own separate progress", () => {
    const child = Pursuit.parse(deliverable);
    expect(pursuitShapeOf(child).terminal).toBe(true);
    expect(child.parentPursuitId).toBe("piano");
    expect(child.progress.total).toBe(10);
    // Distinct progress objects: the deliverable's 6-of-10 says nothing about
    // the practice's 240 hours, which is exactly why it is a separate row.
    expect(child.progress.current).not.toBe(practice.progress.current);
  });

  it("is reachable through the create request, not just the entity", () => {
    const req = CreatePursuitRequest.parse({
      title: deliverable.title,
      kind: "milestone",
      progress: { unit: "sessions", current: 0, total: 10 },
      parentPursuitId: "piano",
    });
    expect(req.parentPursuitId).toBe("piano");
  });

  it("stays optional, so every existing pursuit still parses", () => {
    expect(Pursuit.parse(practice).parentPursuitId).toBeUndefined();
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

  it("converts the units pursuits actually log, given minPerUnit", () => {
    // Without this the sanctioned helper answers null for nearly every real
    // pursuit event, and callers rebuild the conversion by hand — which is
    // exactly what it exists to prevent.
    expect(progressMinutes({ delta: 3, unit: "episodes" }, 24)).toBe(72);
  });

  it("sums all-or-nothing, so a partial total cannot pass as a small one", () => {
    expect(
      sumProgressMinutes([
        { delta: 45, unit: "minutes" },
        { delta: 2, unit: "hours" },
      ]),
    ).toBe(165);
    expect(
      sumProgressMinutes([
        { delta: 45, unit: "minutes" },
        { delta: 3, unit: "episodes" },
      ]),
    ).toBeNull();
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

  it("rejects an empty days array, which would say 'unset' less clearly", () => {
    expect(() =>
      TimeSlice.parse({
        ...base,
        target: { kind: "open", label: "Marketing" },
        days: [],
      }),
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

  it("rejects a volume that cannot fit its own period", () => {
    // A one-day period carrying a week of minutes drives the day's project
    // budget to zero, and capacityFill then spins to its 10,000-day guard.
    expect(() =>
      ProjectCadence.parse({
        ...base,
        recurrence: { kind: "volume", minutesPerPeriod: 10080, periodDays: 1 },
      }),
    ).toThrow();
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
    // Optional, not defaulted — a zod default would make it required on the
    // output type, the same trap `PlanBlock.precision` had to avoid.
    expect(a.source).toBeUndefined();
    expect(Achievement.parse({ ...a, source: "user" }).source).toBe("user");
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

describe("request DTOs — the shared contract between a form and its tool", () => {
  it("derive cleanly from their entities (the .refine() trap stays closed)", () => {
    // A refinement anywhere on these entities makes .omit()/.partial() throw at
    // module evaluation, taking the API down at import. This is the regression
    // guard for that, exercised through the real DTOs rather than in isolation.
    expect(() => CreateTimeSliceRequest.parse({})).toThrow();
    expect(() => CreateProjectCadenceRequest.parse({})).toThrow();
    expect(() => CreateAchievementRequest.parse({})).toThrow();
    expect(() => RecordProgressRequest.parse({})).toThrow();
  });

  it("strip server-owned fields so a caller cannot forge them", () => {
    const slice = CreateTimeSliceRequest.parse({
      container: { kind: "commitment", id: "c1" },
      target: { kind: "open", label: "Marketing" },
      minutesPerDay: 180,
      id: "forged",
      createdAt: iso,
    });
    expect(slice).not.toHaveProperty("id");
    expect(slice).not.toHaveProperty("createdAt");
  });

  it("will not let a caller claim an achievement was the user's own", () => {
    const req = CreateAchievementRequest.parse({
      subject: { kind: "pursuit", id: "piano" },
      title: "Moonlight Sonata, 3rd movement",
      completedAt: iso,
      source: "user",
    });
    expect(req).not.toHaveProperty("source");
  });

  it("records progress without a timestamp, since 'I did this' means now", () => {
    const req = RecordProgressRequest.parse({
      subject: { kind: "pursuit", id: "p1" },
      delta: 1,
      unit: "episodes",
    });
    expect(req.at).toBeUndefined();
  });

  it("keeps a cadence tied to its project on create, and unmovable on update", () => {
    expect(() =>
      CreateProjectCadenceRequest.parse({
        title: "Send beta invites",
        recurrence: { kind: "volume", minutesPerPeriod: 480, periodDays: 14 },
      }),
    ).toThrow();
    expect(Object.keys(UpdateProjectCadenceRequest.shape)).not.toContain(
      "projectId",
    );
  });
});

describe("precisionFor — one rule, two packages", () => {
  it("gives work-register blocks a slot", () => {
    expect(precisionFor(["obligation"])).toBe("slot");
  });

  it("gives leisure-register blocks a window", () => {
    expect(precisionFor(["leisure"])).toBe("window");
  });

  it("lets obligation win when a block is both", () => {
    // A work meetup is social + obligation + leisure. It is still owed time,
    // and owed time is scheduled.
    expect(precisionFor(["obligation", "leisure", "social"])).toBe("slot");
  });

  it("returns UNSTATED rather than slot when the register says nothing", () => {
    // The load-bearing case. Defaulting here is how every rest block acquires
    // a clock time it was never meant to have.
    expect(precisionFor(undefined)).toBeUndefined();
    expect(precisionFor([])).toBeUndefined();
    expect(precisionFor(["personal"])).toBeUndefined();
    expect(precisionFor(["social"])).toBeUndefined();
  });
});

describe("precisionForBlock — register first, then the one carve-out", () => {
  it("gives an untagged break a window, since a break carries no natures", () => {
    // The engine emits breaks with no register at all, so without the carve-out
    // they fall through unstated and get rendered as a clock time — the exact
    // failure §4.2 names.
    expect(precisionForBlock({ kind: "break" })).toBe("window");
    expect(precisionForBlock({ activityType: "break" })).toBe("window");
  });

  it("lets a DECLARED obligation beat the break carve-out", () => {
    // The ordering contract. A rostered break is owed time, and the activity
    // must never override what the person said about it.
    expect(precisionForBlock({ kind: "break", natures: ["obligation"] })).toBe(
      "slot",
    );
  });

  it("still returns unstated for a block with neither", () => {
    expect(precisionForBlock({ kind: "personal" })).toBeUndefined();
    expect(precisionForBlock({})).toBeUndefined();
  });

  it("agrees with the register rule wherever the register speaks", () => {
    for (const natures of [
      ["obligation"],
      ["leisure"],
      ["obligation", "leisure"],
      ["personal"],
    ] as const) {
      expect(precisionForBlock({ natures }), natures.join("+")).toBe(
        precisionFor(natures),
      );
    }
  });
});

describe("mayShowTally — the register decides whether a number may be shown", () => {
  it("says yes only when the person declared the subject owed time", () => {
    expect(mayShowTally({ natures: ["obligation"] })).toBe(true);
  });

  it("says no for leisure, for unstated, and for a subject that is gone", () => {
    // All three are the same answer for the same reason: §8.1's tie-break is
    // that doubt chooses the unstructured treatment, and a counter has no
    // rendering excuse the way a clock does — "no number" is a real state.
    expect(mayShowTally({ natures: ["leisure"] })).toBe(false);
    expect(mayShowTally({ natures: ["personal"] })).toBe(false);
    expect(mayShowTally({ natures: [] })).toBe(false);
    expect(mayShowTally({})).toBe(false);
  });

  it("wraps a ledger row without altering it", () => {
    const view = AchievementView.parse({
      row: {
        id: "a1",
        subject: { kind: "pursuit", id: "piano" },
        title: "Moonlight Sonata, 3rd movement",
        completedAt: iso,
      },
      natures: ["personal", "leisure"],
    });
    expect(view.row.title).toBe("Moonlight Sonata, 3rd movement");
    expect(mayShowTally(view)).toBe(false);
  });
});

describe("mayShowTally is independent of the scheduling rule", () => {
  it("stays yes for obligation and no for everything else", () => {
    // The coupling this guards: precisionFor answers how precisely a block
    // claims TIME. If a future tag were mapped to `slot` for a scheduling
    // reason, borrowing that answer would silently switch counters on for it.
    expect(mayShowTally({ natures: ["obligation"] })).toBe(true);
    for (const n of NatureTag.options.filter((t) => t !== "obligation")) {
      expect(mayShowTally({ natures: [n] }), n).toBe(false);
    }
  });

  it("still says yes when obligation rides alongside leisure", () => {
    // The work meetup: owed time that happens to be pleasant. Owed time is
    // countable, the same reason it is schedulable.
    expect(mayShowTally({ natures: ["obligation", "leisure", "social"] })).toBe(
      true,
    );
  });
});

describe("an update can clear what a create could leave unset", () => {
  // The repositories MERGE, so an omitted key keeps the stored value. Optional
  // alone therefore gives a form no way back to "unset" — the field becomes
  // one-way, and clearing it silently reverts on the next read. `null` is the
  // representable erase; the repository writes it and strips SurrealDB NULLs
  // on the way back out, so it parses as absent again.
  it("lets a cadence window be cleared, not merely moved", () => {
    const cleared = UpdateProjectCadenceRequest.parse({ from: null, to: null });
    expect(cleared.from).toBeNull();
    expect(cleared.to).toBeNull();
  });

  it("lets a slice go back to every day its container runs", () => {
    expect(UpdateTimeSliceRequest.parse({ days: null }).days).toBeNull();
  });

  it("lets a note be removed rather than only replaced", () => {
    expect(UpdateAchievementRequest.parse({ note: null }).note).toBeNull();
  });

  it("still rejects a nonsense value in the same field", () => {
    // Nullable is an erase, not an escape hatch.
    expect(() => UpdateProjectCadenceRequest.parse({ from: "nope" })).toThrow();
    expect(() => UpdateTimeSliceRequest.parse({ days: [] })).toThrow();
  });

  it("leaves an omitted field omitted, so a merge keeps it", () => {
    const patch = UpdateProjectCadenceRequest.parse({ title: "Beta invites" });
    expect("from" in patch).toBe(false);
    expect("to" in patch).toBe(false);
  });
});
