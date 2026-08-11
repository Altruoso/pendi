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
 * A family of fields that could be SET and never UNSET.
 *
 * Every `Update*Request` in this file is a MERGE on the far side: an absent key
 * leaves the stored value alone. That is the right default — a patch should not
 * have to restate a name to change a date — and it quietly made every optional
 * field permanent. `.optional()` cannot tell "I didn't touch this" from "I took
 * this off", because both travel as a missing key, so the removal gesture went
 * to the server, came back "Updated", and changed nothing. Reopen the dialog
 * and the thing you deleted is still there.
 *
 * It was found four times separately (a tracker's daily goal, an exam's date, a
 * to-do's deadline and its not-before gate) before anyone looked at it as one
 * shape. This file is the audit made executable: **absent leaves it, `null`
 * removes it, a value replaces it**, for every field a person can reasonably
 * take off — and the reasons, in tests, for the ones that stay merely optional.
 *
 * Two rules hold throughout:
 *
 * - **Nullability is layered onto the CREATE side's own field schema**
 *   (`CreateTodoRequest.shape.deadline.nullable()`), never restated. A limit
 *   typed twice is a limit that drifts; a limit borrowed cannot.
 * - **The create shapes stay non-nullable.** A thing being made has nothing to
 *   remove, and a `null` there is a caller confused about which door they are
 *   at.
 */

/** The three branches, asserted the same way everywhere. `absent` proves the
 *  KEY is missing rather than merely undefined: the services spread these
 *  straight into a MERGE, and a present `x: undefined` is a different write. */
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
    // P2 is what an absent priority MEANS (`DEFAULT_PRIORITY`), so a "clear"
    // and a "set it to 2" would be the same stored row. The chat tool used to
    // advertise `null` here and the form had no control for it; the honest
    // reconciliation was to drop the promise, not to add a no-op.
    expect(UpdateTodoRequest.safeParse({ priority: null }).success).toBe(false);
    expect(UpdateTodoRequest.parse({ priority: 0 }).priority).toBe(0);
  });

  it("keeps subtasks merely optional — an empty list already says none left", () => {
    // A second spelling of the same statement is a way for two call sites to
    // disagree about which one means it.
    expect(UpdateTodoRequest.safeParse({ subtasks: null }).success).toBe(false);
    expect(UpdateTodoRequest.parse({ subtasks: [] }).subtasks).toEqual([]);
  });

  it("borrows the create side's limits rather than restating them", () => {
    // The bound that matters is the same object on both doors, so an edit can
    // never accept what a create refuses.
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
    // Nullability widens the field by exactly one value, not by a type.
    expect(UpdateExamPlanRequest.safeParse({ examDate: "soon" }).success).toBe(
      false,
    );
  });

  it("refuses an unnamed sitting window at both REQUEST doors", () => {
    // `ConfirmExamPlanRequest.slotLabel` picks the real sitting by name, so an
    // unnamed window is one nobody can ever confirm — and it renders as a blank
    // chip. These two are the HTTP doors; the chat tools are a third and a
    // fourth that reach `ExamsService` with no runtime parse in between, so
    // they are sealed by building their input from `ExamSlotInput` and pinned
    // in the agent package's own tests, not here.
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
    // The bound is on `ExamSlotInput` (the doors) and not on `ExamSlot` (the
    // entity). Tightening the entity would stop an already-written `""` slot
    // parsing, and an unparseable plan is silently dropped by `listByUser` —
    // the fix for a vanishing exam would itself vanish exams.
    expect(
      ExamSlot.safeParse({ label: "", start: "09:00", end: "12:00" }).success,
    ).toBe(true);
    expect(
      ExamSlotInput.safeParse({ label: "", start: "09:00", end: "12:00" })
        .success,
    ).toBe(false);
    // A stored plan carrying one still reads back whole.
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
 * The same `.partial()` + `.default()` trap, at the one live site the first
 * sweep did not reach.
 *
 * `NotificationPrefs.partial().parse({ messages: false })` returns all THIRTEEN
 * keys at their defaults, and `NotificationsService.setPrefs` layers what it is
 * handed over what is stored — so naming one category reset every other one:
 * the opt-INs forced off, and anything the user had silenced resurrected to
 * `true`, which `resolveNotificationPrefs` cannot repair because a written
 * `true` is an explicit answer rather than an absence.
 *
 * The count grows with the schema, and the growth is the hazard: `chatNudges`
 * arrived opt-IN, so the same bug now also silently un-links somebody's chat
 * channel from a request that never mentioned it.
 */
describe("UpdateNotificationPrefsRequest — absent means absent", () => {
  it("carries only the categories the caller named", () => {
    expect(UpdateNotificationPrefsRequest.parse({ messages: false })).toEqual({
      messages: false,
    });
    expect(UpdateNotificationPrefsRequest.parse({})).toEqual({});
  });

  it("is what NotificationPrefs.partial() is not", () => {
    // The comparison IS the test: the shape that looks right returns a full
    // blob of decisions nobody made. Counted off the schema rather than
    // hardcoded, so adding a key cannot quietly weaken this to a subset check.
    expect(
      Object.keys(NotificationPrefs.partial().parse({ messages: false })),
    ).toHaveLength(Object.keys(NotificationPrefs.shape).length);
    expect(
      Object.keys(UpdateNotificationPrefsRequest.parse({ messages: false })),
    ).toHaveLength(1);
  });

  it("covers every category, and keeps covering them as categories are added", () => {
    // Derived from `NotificationPrefs.shape` rather than restated, so a new
    // category is patchable the day it is added. This pins the derivation: a
    // key that stopped being covered would be one nobody could ever change
    // without resetting their neighbours.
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
    // `mediaId`/`imageUrl` are set and cleared through the dedicated cover
    // routes, and the wire `imageUrl` on an edit is a derived presigned url
    // that must never be written back over the stored art. A nullable here
    // would be a second, wronger door onto the same link.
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
    // `.partial()` makes a key optional; it does NOT stop the `.default()`
    // underneath from firing. So a patch of one field came back carrying
    // `category: 'other'`, `tags: []` and `archived: false`, and
    // `RhythmsService.update` spreads that straight into the MERGE — renaming a
    // rhythm dropped its category and its tags and un-archived it. The chat
    // tool has always built its patch key-by-key for exactly this reason
    // ("never clobber an existing category/cadence with a default"); this makes
    // the HTTP door as careful as the tool.
    expect(UpdateRhythmRequest.parse({ notes: "x" })).toEqual({ notes: "x" });
    expect(UpdateRhythmRequest.parse({})).toEqual({});
    // Still settable — the point is that absent means absent, not that the
    // fields went away.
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
    // The editor's colour picker offers a set of colours and no "none", and a
    // tracker with no name is not a tracker. A clear nobody can reach is a
    // branch that only ever goes wrong.
    expect(UpdateTrackerRequest.safeParse({ name: null }).success).toBe(false);
    expect(UpdateTrackerRequest.safeParse({ color: null }).success).toBe(false);
  });
});

/**
 * The last of the family, and the only one that is a whole nested OBJECT rather
 * than a scalar somebody typed.
 *
 * It was missed by the sweep that made the other sixteen nullable because
 * nothing in that pass reached it, and the gap it left is the biggest of the
 * set: a `derived` tracker's days are not stored, they are computed from this
 * spec on every read, so the spec IS the series. Until now "stop deriving this —
 * I'll log it myself" had no spelling on the wire at all. The removal gesture
 * went out as an absent key, which means "I didn't touch this", and the tracker
 * carried on describing an ambient signal its owner had walked away from.
 */
describe("UpdateTrackerRequest.signal — an ambient signal you can walk away from", () => {
  const SPEC = { system: "media", metric: "episodes", aggregate: "sum" };

  it("has three branches", () => {
    threeBranches(UpdateTrackerRequest, "signal", SPEC);
  });

  it("borrows the create side's own spec schema, so neither can drift", () => {
    // A nested shape restated is a nested shape that diverges. This is the
    // clearest case in the file: the spec has a source list with a cap, a
    // metric length, and an aggregate enum, and none of them are typed twice.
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
    // And the create side's default still applies through the nullable wrapper.
    const parsed = UpdateTrackerRequest.parse({
      signal: { system: "media", metric: "episodes" },
    });
    expect(parsed.signal?.aggregate).toBe("sum");
  });

  it("leaves the create shape alone", () => {
    // Nothing to remove from a tracker being made; a null here is a caller at
    // the wrong door.
    expect(
      CreateTrackerRequest.safeParse({ name: "Anime", signal: null }).success,
    ).toBe(false);
  });

  it("says nothing about `source`, which stays a plain replace", () => {
    // The two are independent facts, deliberately. `source` has no removed
    // state — a tracker is always produced somehow, and absent already MEANS
    // `manual` — so it is not nullable, and clearing the spec is a separate
    // sentence a caller has to say out loud. A server that inferred one from
    // the other would destroy a spec nobody mentioned.
    expect(UpdateTrackerRequest.safeParse({ source: null }).success).toBe(
      false,
    );
    const both = UpdateTrackerRequest.parse({ source: "manual", signal: null });
    expect(both.source).toBe("manual");
    expect(both.signal).toBeNull();
  });
});

/**
 * The other half of an audit: the shapes that were LOOKED at and deliberately
 * left alone. Without these the next reader has to redo the reasoning, and the
 * cheapest wrong answer is "make them all nullable".
 */
describe("the ones that stay merely optional, and why", () => {
  it("UpdateTimeSliceRequest keeps container and target un-clearable", () => {
    // A `container: null` would MERGE a null container while leaving the flat
    // `containerId` mirror behind: the row stops parsing, so it vanishes from
    // every list, yet still answers `listByContainer` on the stale id —
    // invisible and not quite deleted. A slice with no container is not a
    // slice, so the type refuses to represent it.
    expect(UpdateTimeSliceRequest.safeParse({ container: null }).success).toBe(
      false,
    );
    expect(UpdateTimeSliceRequest.safeParse({ target: null }).success).toBe(
      false,
    );
    // `days` IS clearable — unset means "every day the container runs", and a
    // merge cannot reach that from a narrowed state without an explicit erase.
    expect(UpdateTimeSliceRequest.parse({ days: null }).days).toBeNull();
    // `natures` is not, because the empty list already says it — and the form
    // sends `[]` on purpose so unticking every tag is saveable.
    expect(UpdateTimeSliceRequest.safeParse({ natures: null }).success).toBe(
      false,
    );
    expect(UpdateTimeSliceRequest.parse({ natures: [] }).natures).toEqual([]);
  });

  it("UpdateProjectMemberRequest keeps dailyCapacityMin un-clearable", () => {
    // `ProjectMember.dailyCapacityMin` carries a `.default(60)`, so it is never
    // absent on a stored row: there is no removed state to return to.
    expect(
      UpdateProjectMemberRequest.safeParse({ dailyCapacityMin: null }).success,
    ).toBe(false);
    // `workingDays` already is clearable — absent means "the project's days".
    expect(
      UpdateProjectMemberRequest.parse({ workingDays: null }).workingDays,
    ).toBeNull();
  });

  it("UpdateTrackedRequest keeps imageUrl un-clearable", () => {
    // This field ADOPTS provider art onto a row that has none; removing a cover
    // is the cover endpoint's DELETE, which also owns the custom-cover link.
    // Two doors onto one link is how they end up disagreeing.
    expect(UpdateTrackedRequest.safeParse({ imageUrl: null }).success).toBe(
      false,
    );
  });

  it("UpdateTrackedRequest keeps openToCompany a plain boolean, not a clearable", () => {
    // Absent and `false` already mean the same thing to every reader, so a
    // third spelling would be a third state nobody needs. What matters is that
    // `false` is REPRESENTABLE: withdrawing consent has to keep working, and a
    // set-only flag is a privacy switch with no off.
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
    // Absent leaves the shared art alone; `null` drops it and every client
    // falls back to whatever the viewer's own row shows. Without the clear
    // there is no way back from a snapshot taken off a row that had bad art.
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
    // Same object on both doors, so a bound can never drift between what a
    // comparison stores and what an edit accepts.
    expect(UpdateMediaComparisonRequest.shape.title.unwrap()).toBe(
      MediaComparison.shape.title,
    );
  });

  /**
   * The load-bearing absence. A steward may refresh what the group READS and
   * nothing about WHAT is being compared: repointing a comparison at a
   * different title would retarget every other member's consent at something
   * they never agreed to watch, exactly as swapping its audience would.
   */
  it("cannot patch the title's identity, by any spelling", () => {
    for (const field of ["mediaKind", "provider", "externalId", "url"]) {
      expect(
        field in UpdateMediaComparisonRequest.shape,
        `UpdateMediaComparisonRequest must not expose ${field}`,
      ).toBe(false);
    }
    // Zod strips unknown keys rather than throwing, so the proof that it is
    // unpatchable is that the key does not survive the parse into the payload
    // a service would spread into a MERGE.
    const parsed = UpdateMediaComparisonRequest.parse({
      title: "Frieren",
      provider: "anilist",
      externalId: "999",
    }) as Record<string, unknown>;
    expect(parsed).toEqual({ title: "Frieren" });
  });
});
