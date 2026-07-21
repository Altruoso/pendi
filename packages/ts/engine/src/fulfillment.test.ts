import { describe, expect, it } from "vitest";
import {
  PlanBlock,
  type GeneratedDayPlan,
  type OnboardingProfile,
  type QuotaReport,
  type Rhythm,
} from "@pendi/types";
import { composeFulfillment } from "./fulfillment.js";

const DATE = "2026-06-24";
const NO_PROFILE = {} as OnboardingProfile;

const block = (uid: string, title: string) =>
  PlanBlock.parse({
    id: uid,
    uid,
    title,
    start: `${DATE}T19:00:00.000Z`,
    end: `${DATE}T19:45:00.000Z`,
  });

const planWith = (
  blocks: ReturnType<typeof block>[],
  quota?: QuotaReport,
): GeneratedDayPlan => ({ blocks, quota }) as unknown as GeneratedDayPlan;

/** A baseline "everything ok" quota, with per-test overrides. */
const quota = (
  over: Partial<Record<"youTime" | "social", QuotaReport["youTime"]>> = {},
): QuotaReport =>
  ({
    sleep: { plannedMin: 480, targetMin: 480, state: "ok" },
    youTime: { plannedMin: 200, targetMin: 200, state: "ok", ...over.youTime },
    social: { plannedMin: 60, targetMin: 60, state: "ok", ...over.social },
  }) as QuotaReport;

const staleRhythm = (label: string): Rhythm =>
  ({
    id: `rid-${label}`,
    label,
    category: "hobby",
    cadenceDays: 7,
    lastDoneAt: "2026-04-25", // ~60 days before DATE
    tags: [],
    archived: false,
    createdAt: "2026-01-01T00:00:00.000Z",
  }) as Rhythm;

describe("composeFulfillment — keep rows (surface, never re-place)", () => {
  it("surfaces scheduler-placed pursuit / release / nap blocks, not ordinary ones", () => {
    const rows = composeFulfillment({
      plan: planWith([
        block("pursuit-push-abc", "Silksong"),
        block("release-xyz", "Severance S2E3"),
        block("nap", "Nap"),
        block("goal-run", "Run"),
      ]),
      profile: NO_PROFILE,
      date: DATE,
    });
    const keep = rows.filter((r) => r.kind === "keep");
    expect(keep.map((r) => r.signal).sort()).toEqual([
      "nap",
      "pursuit",
      "release",
    ]);
    expect(keep.every((r) => r.blockUid)).toBe(true);
    expect(rows.some((r) => r.blockUid === "goal-run")).toBe(false);
  });
});

describe("composeFulfillment — reach rows (the next unmet needs)", () => {
  it("surfaces a you-time reach row only when you-time is under", () => {
    const under = composeFulfillment({
      plan: planWith(
        [],
        quota({ youTime: { plannedMin: 0, targetMin: 200, state: "under" } }),
      ),
      profile: NO_PROFILE,
      date: DATE,
    });
    const row = under.find((r) => r.signal === "youTime");
    expect(row?.kind).toBe("reach");
    expect(row?.prefill?.kind).toBe("personal");

    const ok = composeFulfillment({
      plan: planWith([], quota()),
      profile: NO_PROFILE,
      date: DATE,
    });
    expect(ok.some((r) => r.signal === "youTime")).toBe(false);
  });

  it("never surfaces social when the user set social to 0 by choice", () => {
    const p = planWith(
      [],
      quota({ social: { plannedMin: 0, targetMin: 60, state: "under" } }),
    );
    expect(
      composeFulfillment({ plan: p, profile: NO_PROFILE, date: DATE }).some(
        (r) => r.signal === "social",
      ),
    ).toBe(true);

    const byChoice = { quotas: { socialMin: 0 } } as OnboardingProfile;
    expect(
      composeFulfillment({ plan: p, profile: byChoice, date: DATE }).some(
        (r) => r.signal === "social",
      ),
    ).toBe(false);
  });

  it("never surfaces leisure/movement as deficits (they are a lens, not an alarm)", () => {
    const withLens = quota();
    (withLens as QuotaReport).leisure = {
      plannedMin: 0,
      floorMin: 30,
      ceilMin: 120,
      state: "none",
    };
    (withLens as QuotaReport).movement = {
      plannedMin: 0,
      floorMin: 20,
      ceilMin: 60,
      state: "none",
    };
    const rows = composeFulfillment({
      plan: planWith([], withLens),
      profile: NO_PROFILE,
      date: DATE,
    });
    expect(rows.length).toBe(0);
  });

  it("surfaces a rhythm that has gone quiet, with a prefill", () => {
    const rows = composeFulfillment({
      plan: planWith([]),
      profile: NO_PROFILE,
      date: DATE,
      rhythms: [staleRhythm("Guitar")],
    });
    const r = rows.find((x) => x.signal === "rhythm");
    expect(r?.kind).toBe("reach");
    expect(r?.rhythmLabel).toBe("Guitar");
    expect(r?.prefill?.title).toBe("Guitar");
  });
});

describe("composeFulfillment — ordering, cap, suppression, keyless floor", () => {
  it("keep rows come before reach rows", () => {
    const rows = composeFulfillment({
      plan: planWith(
        [block("pursuit-push-abc", "Silksong")],
        quota({ youTime: { plannedMin: 0, targetMin: 200, state: "under" } }),
      ),
      profile: NO_PROFILE,
      date: DATE,
    });
    expect(rows[0].kind).toBe("keep");
    expect(rows[rows.length - 1].kind).toBe("reach");
  });

  it("caps reach rows at maxReach (you-time outranks rhythms)", () => {
    const rows = composeFulfillment({
      plan: planWith(
        [],
        quota({ youTime: { plannedMin: 0, targetMin: 200, state: "under" } }),
      ),
      profile: NO_PROFILE,
      date: DATE,
      rhythms: [staleRhythm("Guitar"), staleRhythm("Piano")],
      maxReach: 1,
    });
    const reach = rows.filter((r) => r.kind === "reach");
    expect(reach.length).toBe(1);
    expect(reach[0].signal).toBe("youTime");
  });

  it("respects suppressed row ids", () => {
    const rows = composeFulfillment({
      plan: planWith(
        [],
        quota({ youTime: { plannedMin: 0, targetMin: 200, state: "under" } }),
      ),
      profile: NO_PROFILE,
      date: DATE,
      suppressed: ["reach-youtime"],
    });
    expect(rows.some((r) => r.id === "reach-youtime")).toBe(false);
  });

  it("keyless floor: a new user (no quotas, no rhythms, no AI) still gets ≥1 placeable row", () => {
    // The plan carries a default you-time deficit; no AI, no rhythms, empty profile.
    const rows = composeFulfillment({
      plan: planWith(
        [],
        quota({ youTime: { plannedMin: 0, targetMin: 180, state: "under" } }),
      ),
      profile: NO_PROFILE,
      date: DATE,
    });
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(
      rows.every((r) => r.kind === "keep" || r.prefill || r.blockUid),
    ).toBe(true);
  });
});

describe("a reach row carries the seeding entity's register", () => {
  /** A project past its target with one open step, so it reads at-risk/behind
   *  and earns a reach row. */
  const latishProject = (id: string, nature: string[]) =>
    ({
      id,
      title: `Project ${id}`,
      status: "active",
      targetDate: "2026-06-01",
      nature,
      log: [],
      createdAt: `${DATE}T00:00:00.000Z`,
    }) as never;
  const openStep = (projectId: string) =>
    ({
      id: `${projectId}-s1`,
      projectId,
      title: "A step",
      order: 0,
      dependsOn: [],
      status: "todo",
      loggedMin: 0,
      estimateMin: 600,
      createdAt: `${DATE}T00:00:00.000Z`,
    }) as never;

  it("gives a leisure project's prefill its natures, so the placed block is a window", () => {
    // Without this the prefill has no natures, precisionForBlock reads the
    // block as unstated, and one tap stamps a clock time on something the
    // person declared leisure — the §4.2 harm, reached through the surface
    // meant to help them.
    const rows = composeFulfillment({
      plan: planWith([], quota()),
      profile: NO_PROFILE,
      date: DATE,
      projects: [latishProject("p-leisure", ["personal", "leisure"])],
      projectSteps: { "p-leisure": [openStep("p-leisure")] },
    });
    const row = rows.find((r) => r.id === "reach-project-p-leisure");
    expect(row, "the project should earn a reach row").toBeDefined();
    expect(row?.prefill?.natures).toEqual(["personal", "leisure"]);
  });

  it("carries an obligation project's register just as faithfully", () => {
    const rows = composeFulfillment({
      plan: planWith([], quota()),
      profile: NO_PROFILE,
      date: DATE,
      projects: [latishProject("p-work", ["obligation"])],
      projectSteps: { "p-work": [openStep("p-work")] },
    });
    expect(
      rows.find((r) => r.id === "reach-project-p-work")?.prefill?.natures,
    ).toEqual(["obligation"]);
  });
});
