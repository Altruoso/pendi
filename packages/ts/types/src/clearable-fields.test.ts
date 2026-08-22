import { describe, expect, it } from "vitest";
import {
  CreateExamPlanRequest,
  CreatePursuitRequest,
  CreateRhythmRequest,
  CreateTodoRequest,
  CreateTrackerRequest,
  ExamPlan,
  ExamSlot,
  ExamSlotInput,
  MediaComparison,
  NotificationPrefs,
  UpdateMediaComparisonRequest,
  UpdateExamPlanRequest,
  UpdateNotificationPrefsRequest,
  UpdateProjectMemberRequest,
  UpdatePursuitRequest,
  UpdateRhythmRequest,
  UpdateTimeSliceRequest,
  UpdateTodoRequest,
  UpdateTrackedRequest,
  UpdateTrackerRequest,
} from "./index";

/**
 * Every `Update*Request` here is a MERGE on the far side: absent leaves the
 * stored value, `null` removes it, a value replaces it. `.optional()` alone
 * cannot spell the removal — "I didn't touch this" and "I took this off" both
 * travel as a missing key.
 *
 * Nullability is layered onto the CREATE side's own field schema
 * (`CreateTodoRequest.shape.deadline.nullable()`), never restated, and the
 * create shapes stay non-nullable: a thing being made has nothing to remove.
 */

/** `absent` proves the KEY is missing rather than merely undefined: services
 *  spread these straight into a MERGE, and a present `x: undefined` is a
 *  different write. */
function threeBranches<T extends { parse: (v: unknown) => object }>(
  schema: T,
  field: string,
  value: unknown,
  other: Record<string, unknown> = {},
) {
  const absent = schema.parse(other) as Record<string, unknown>;
  const cleared = schema.parse({ ...other, [field]: null }) as Record<
    string,
    unknown
  >;
  const set = schema.parse({ ...other, [field]: value }) as Record<
    string,
    unknown
  >;
  expect(field in absent, `${field}: absent must leave the key out`).toBe(
    false,
  );
  expect(cleared[field], `${field}: null must survive as the clear`).toBeNull();
  expect(set[field], `${field}: a value must replace`).toEqual(value);
}

describe("UpdateTodoRequest — what an edit can take off", () => {
  it.each([
    ["deadline", "2026-08-12"],
    ["notBefore", "2026-08-12T09:00:00.000Z"],
    ["remindAt", "2026-08-12T09:00:00.000Z"],
    ["notes", "the long version"],
    ["estimatedMin", 30],
    ["goalLabel", "Guitar"],
    ["firstStep", "open the doc"],
    ["ifThen", "when I finish lunch, I will open the file"],
    ["appeal", "love"],
  ])("clears %s with an explicit null", (field, value) => {
    threeBranches(UpdateTodoRequest, field, value);
  });

  it("keeps priority merely optional — absent IS the default, so there is nothing to remove", () => {
    expect(UpdateTodoRequest.safeParse({ priority: null }).success).toBe(false);
    expect(UpdateTodoRequest.parse({ priority: 0 }).priority).toBe(0);
  });

  it("keeps subtasks merely optional — an empty list already says none left", () => {
    expect(UpdateTodoRequest.safeParse({ subtasks: null }).success).toBe(false);
    expect(UpdateTodoRequest.parse({ subtasks: [] }).subtasks).toEqual([]);
  });

  it("borrows the create side's limits rather than restating them", () => {
    expect(UpdateTodoRequest.safeParse({ estimatedMin: 1 }).success).toBe(
      false,
    );
    expect(UpdateTodoRequest.safeParse({ estimatedMin: 481 }).success).toBe(
      false,
    );
    expect(UpdateTodoRequest.safeParse({ appeal: "smug" }).success).toBe(false);
    expect(
      UpdateTodoRequest.safeParse({ ifThen: "x".repeat(241) }).success,
    ).toBe(false);
  });

  it("leaves the create shape alone — a new to-do has nothing to clear", () => {
    for (const field of ["deadline", "notes", "goalLabel", "appeal"]) {
      expect(
        CreateTodoRequest.safeParse({ title: "t", [field]: null }).success,
        `CreateTodoRequest.${field} must not be nullable`,
      ).toBe(false);
    }
  });
});

describe("UpdateExamPlanRequest.examDate — a date entered by mistake", () => {
  it("has three branches", () => {
    threeBranches(UpdateExamPlanRequest, "examDate", "2026-11-29");
  });

  it("still refuses a non-date", () => {
    expect(UpdateExamPlanRequest.safeParse({ examDate: "soon" }).success).toBe(
      false,
    );
  });

  it("refuses an unnamed sitting window at both REQUEST doors", () => {
    // `ConfirmExamPlanRequest.slotLabel` picks the sitting by name, so an
    // unnamed window is one nobody can ever confirm. These are the two HTTP
    // doors; the chat tools reach `ExamsService` with no runtime parse and are
    // pinned in the agent package's own tests.
    const unnamed = [{ label: "", start: "09:00", end: "12:00" }];
    expect(UpdateExamPlanRequest.safeParse({ windows: unnamed }).success).toBe(
      false,
    );
    expect(
      CreateExamPlanRequest.safeParse({ label: "CAT", windows: unnamed })
        .success,
    ).toBe(false);
  });

  it("leaves the STORED slot shape untightened, so no written plan is orphaned", () => {
    // Tightening the ENTITY instead would stop an already-written `""` slot
    // parsing, and `listByUser` silently drops an unparseable plan — the fix
    // for a vanishing exam would itself vanish exams.
    expect(
      ExamSlot.safeParse({ label: "", start: "09:00", end: "12:00" }).success,
    ).toBe(true);
    expect(
      ExamSlotInput.safeParse({ label: "", start: "09:00", end: "12:00" })
        .success,
    ).toBe(false);
    expect(
      ExamPlan.safeParse({
        id: "e1",
        examId: "custom",
        label: "Thesis",
        createdAt: "2026-08-01T00:00:00.000Z",
        config: {
          slots: [{ label: "", start: "09:00", end: "12:00" }],
          durationMin: 60,
          cadencePerWeek: 4,
        },
      }).success,
    ).toBe(true);
  });
});

/**
 * `.partial()` makes a key optional without stopping the `.default()` beneath
 * it from firing, so `NotificationPrefs.partial()` returns EVERY category at
 * its default — and `NotificationsService.setPrefs` layers what it is handed
 * over what is stored, so naming one category answers for all of them. And a
 * written `true` is an explicit answer rather than an absence, so
 * `resolveNotificationPrefs` cannot repair it afterwards.
 */
describe("UpdateNotificationPrefsRequest — absent means absent", () => {
  it("carries only the categories the caller named", () => {
    expect(UpdateNotificationPrefsRequest.parse({ messages: false })).toEqual({
      messages: false,
    });
    expect(UpdateNotificationPrefsRequest.parse({})).toEqual({});
  });

  it("is what NotificationPrefs.partial() is not", () => {
    expect(
      Object.keys(NotificationPrefs.partial().parse({ messages: false })),
    ).toHaveLength(Object.keys(NotificationPrefs.shape).length);
    expect(
      Object.keys(UpdateNotificationPrefsRequest.parse({ messages: false })),
    ).toHaveLength(1);
  });

  it("covers every category, and keeps covering them as categories are added", () => {
    expect(Object.keys(UpdateNotificationPrefsRequest.shape)).toEqual(
      Object.keys(NotificationPrefs.shape),
    );
  });

  it("still refuses a non-boolean", () => {
    expect(
      UpdateNotificationPrefsRequest.safeParse({ messages: "yes" }).success,
    ).toBe(false);
  });
});

describe("UpdatePursuitRequest — the three the editor lets you empty", () => {
  it.each([
    ["targetDate", "2026-12-01"],
    ["linkedGoalLabel", "Guitar"],
    ["appeal", "dread"],
  ])("clears %s with an explicit null", (field, value) => {
    threeBranches(UpdatePursuitRequest, field, value);
  });

  it("does not offer a null cover — the cover endpoints own that link", () => {
    // The wire `imageUrl` on an edit is a derived presigned url, never the
    // stored art.
    expect(UpdatePursuitRequest.safeParse({ imageUrl: null }).success).toBe(
      false,
    );
    expect(UpdatePursuitRequest.safeParse({ mediaId: null }).success).toBe(
      false,
    );
  });

  it("leaves the create shape alone", () => {
    expect(
      CreatePursuitRequest.safeParse({
        title: "t",
        kind: "finish-game",
        progress: { unit: "hours", current: 0 },
        targetDate: null,
      }).success,
    ).toBe(false);
  });
});

describe("UpdateRhythmRequest — cadence, notes, and the un-log", () => {
  it.each([
    ["lastDoneAt", "2026-08-01"],
    ["cadenceDays", 14],
    ["notes", "in the garage"],
  ])("clears %s with an explicit null", (field, value) => {
    threeBranches(UpdateRhythmRequest, field, value);
  });

  it("no longer smuggles defaults into a patch nobody asked for", () => {
    expect(UpdateRhythmRequest.parse({ notes: "x" })).toEqual({ notes: "x" });
    expect(UpdateRhythmRequest.parse({})).toEqual({});
    expect(UpdateRhythmRequest.parse({ archived: true }).archived).toBe(true);
    expect(UpdateRhythmRequest.parse({ category: "hobby" }).category).toBe(
      "hobby",
    );
  });

  it("borrows the create side's cadence bounds", () => {
    expect(UpdateRhythmRequest.safeParse({ cadenceDays: 0 }).success).toBe(
      false,
    );
    expect(UpdateRhythmRequest.safeParse({ cadenceDays: 366 }).success).toBe(
      false,
    );
  });

  it("leaves the create shape alone", () => {
    expect(
      CreateRhythmRequest.safeParse({ label: "Desk", cadenceDays: null })
        .success,
    ).toBe(false);
  });
});

describe("UpdateTrackerRequest.unit — the word beside the numbers", () => {
  it("has three branches", () => {
    threeBranches(UpdateTrackerRequest, "unit", "episodes");
  });

  it("borrows the create side's length cap", () => {
    expect(
      UpdateTrackerRequest.safeParse({ unit: "x".repeat(25) }).success,
    ).toBe(false);
  });

  it("keeps name and colour merely optional — neither has a removed state", () => {
    expect(UpdateTrackerRequest.safeParse({ name: null }).success).toBe(false);
    expect(UpdateTrackerRequest.safeParse({ color: null }).success).toBe(false);
  });
});

/**
 * A `derived` tracker's days are not stored — they are computed from this spec
 * on every read, so the spec IS the series, and "stop deriving this, I'll do it
 * by hand" has no other spelling on the wire.
 */
describe("UpdateTrackerRequest.signal — an ambient signal you can walk away from", () => {
  const SPEC = { system: "media", metric: "episodes", aggregate: "sum" };

  it("has three branches", () => {
    threeBranches(UpdateTrackerRequest, "signal", SPEC);
  });

  it("borrows the create side's own spec schema, so neither can drift", () => {
    expect(
      UpdateTrackerRequest.safeParse({
        signal: { system: "not-a-system", metric: "episodes" },
      }).success,
    ).toBe(false);
    expect(
      UpdateTrackerRequest.safeParse({
        signal: { system: "media", metric: "x".repeat(49) },
      }).success,
    ).toBe(false);
    // `sum` is the create side's default, still firing through the nullable.
    const parsed = UpdateTrackerRequest.parse({
      signal: { system: "media", metric: "episodes" },
    });
    expect(parsed.signal?.aggregate).toBe("sum");
  });

  it("leaves the create shape alone", () => {
    expect(
      CreateTrackerRequest.safeParse({ name: "Anime", signal: null }).success,
    ).toBe(false);
  });

  it("says nothing about `source`, which stays a plain replace", () => {
    // An absent `source` already MEANS `manual`, so there is no removed state
    // to spell; a server that inferred one of these from the other would
    // destroy a spec nobody mentioned.
    expect(UpdateTrackerRequest.safeParse({ source: null }).success).toBe(
      false,
    );
    const both = UpdateTrackerRequest.parse({ source: "manual", signal: null });
    expect(both.source).toBe("manual");
    expect(both.signal).toBeNull();
  });
});

describe("the ones that stay merely optional, and why", () => {
  it("UpdateTimeSliceRequest keeps container and target un-clearable", () => {
    // A `container: null` would MERGE a null container while leaving the flat
    // `containerId` mirror behind: the row stops parsing and vanishes from
    // every list, yet still answers `listByContainer` on the stale id.
    expect(UpdateTimeSliceRequest.safeParse({ container: null }).success).toBe(
      false,
    );
    expect(UpdateTimeSliceRequest.safeParse({ target: null }).success).toBe(
      false,
    );
    // An unset `days` means "every day the container runs", which a merge
    // cannot reach from a narrowed state without an explicit erase.
    expect(UpdateTimeSliceRequest.parse({ days: null }).days).toBeNull();
    // The empty list already says it, and the form sends `[]` so unticking
    // every tag is saveable.
    expect(UpdateTimeSliceRequest.safeParse({ natures: null }).success).toBe(
      false,
    );
    expect(UpdateTimeSliceRequest.parse({ natures: [] }).natures).toEqual([]);
  });

  it("UpdateProjectMemberRequest keeps dailyCapacityMin un-clearable", () => {
    // `ProjectMember.dailyCapacityMin` carries a `.default(60)`, so it is never
    // absent on a stored row.
    expect(
      UpdateProjectMemberRequest.safeParse({ dailyCapacityMin: null }).success,
    ).toBe(false);
    // An absent `workingDays` means "the project's days".
    expect(
      UpdateProjectMemberRequest.parse({ workingDays: null }).workingDays,
    ).toBeNull();
  });

  it("UpdateTrackedRequest keeps imageUrl un-clearable", () => {
    // This field ADOPTS provider art onto a row that has none; removing a cover
    // is the cover endpoint's DELETE, which also owns the custom-cover link.
    expect(UpdateTrackedRequest.safeParse({ imageUrl: null }).success).toBe(
      false,
    );
  });

  it("UpdateTrackedRequest keeps openToCompany a plain boolean, not a clearable", () => {
    // Absent already means `false`; what matters is that `false` stays
    // REPRESENTABLE, because withdrawing consent is a privacy switch with no
    // off otherwise.
    expect(
      UpdateTrackedRequest.safeParse({ openToCompany: null }).success,
    ).toBe(false);
    expect(UpdateTrackedRequest.parse({ openToCompany: false })).toEqual({
      openToCompany: false,
    });
    expect(UpdateTrackedRequest.parse({ openToCompany: true })).toEqual({
      openToCompany: true,
    });
  });
});

describe("UpdateMediaComparisonRequest — the display, and only the display", () => {
  it("clears imageUrl with an explicit null", () => {
    // `null` drops the shared art and every client falls back to whatever the
    // viewer's own row shows.
    threeBranches(UpdateMediaComparisonRequest, "imageUrl", "https://x/y.jpg");
  });

  it("keeps title un-clearable — a comparison with no title is not one", () => {
    expect(
      UpdateMediaComparisonRequest.safeParse({ title: null }).success,
    ).toBe(false);
    expect(UpdateMediaComparisonRequest.safeParse({ title: "" }).success).toBe(
      false,
    );
    expect(UpdateMediaComparisonRequest.parse({ title: "Frieren" }).title).toBe(
      "Frieren",
    );
  });

  it("borrows the entity's own field schemas rather than restating them", () => {
    expect(UpdateMediaComparisonRequest.shape.title.unwrap()).toBe(
      MediaComparison.shape.title,
    );
  });

  // Repointing a comparison at a different title would retarget every other
  // member's consent at something they never agreed to watch.
  it("cannot patch the title's identity, by any spelling", () => {
    for (const field of ["mediaKind", "provider", "externalId", "url"]) {
      expect(
        field in UpdateMediaComparisonRequest.shape,
        `UpdateMediaComparisonRequest must not expose ${field}`,
      ).toBe(false);
    }
    // Zod strips unknown keys rather than throwing, so the proof is that the
    // key does not survive into the payload a service would MERGE.
    const parsed = UpdateMediaComparisonRequest.parse({
      title: "Frieren",
      provider: "anilist",
      externalId: "999",
    }) as Record<string, unknown>;
    expect(parsed).toEqual({ title: "Frieren" });
  });
});
