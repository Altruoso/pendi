import { describe, it, expect, vi } from "vitest";
import type {
  CreatePursuitRequest,
  ExamPlan,
  OnboardingProfile,
  Pursuit,
  RecurringBlock,
  Reminder,
  ScheduleVersion,
  UpdatePursuitRequest,
} from "@pendi/types";
import {
  buildBaseSchedule,
  pursuitCoachingUid,
  pursuitStudyUid,
} from "./index.js";
import {
  createExamPlanner,
  type ExamPlannerPorts,
  type ExamPreset,
} from "./exam-planner.js";

// ── Fixtures ────────────────────────────────────────────────────────────────

// Meals skipped so buildBaseSchedule has no anchor blocks getting in the way —
// the planner never reads them here (it only appends coaching/practice), but a
// minimal profile keeps `resolveBlocks` deterministic.
const baseProfile: OnboardingProfile = {
  name: "Sam",
  age: 30,
  sex: "female",
  wake: "07:00",
  sleep: "23:00",
  amenities: [],
  commitments: [],
  goals: [],
  location: { label: "Bengaluru" },
  essentials: { skipBreakfast: true, skipLunch: true, skipDinner: true },
};

const preset: ExamPreset = {
  id: "exam-cat",
  label: "CAT",
  durationMin: 90,
  cadencePerWeek: 5,
  exam: {
    typicalMonths: [11],
    slots: [
      { label: "Morning", start: "09:00", end: "12:00" },
      { label: "Afternoon", start: "14:00", end: "17:00" },
    ],
    confirmLeadWeeks: 6,
  },
};

const presets: readonly ExamPreset[] = [preset];

const NOW = "2026-07-02T09:00:00.000Z";
const TODAY = "2026-07-02";

// A deterministic, purely in-memory `ExamPlannerPorts` — plain Maps/arrays, no
// SurrealDB, no network, no real clock. `state` exposes everything the tests
// assert on. `profile` is mutable so the null-profile path is reachable.
function makePorts(): { ports: ExamPlannerPorts; state: State } {
  const state: State = {
    profile: baseProfile,
    // Blocks `resolveBlocks` should pretend are already on the schedule (on top
    // of buildBaseSchedule) — lets us prove the drop/keep filtering.
    currentExtraBlocks: [],
    appended: [],
    remindersCreated: [],
    remindersRemoved: [],
    planSaves: [],
    examPlans: new Map(),
    pursuits: new Map(),
    pursuitCreateCalls: [],
    pursuitUpdateCalls: [],
    pursuitRemoveCalls: [],
  };
  const counters = { pursuit: 0, uuid: 0 };

  const ports: ExamPlannerPorts = {
    profiles: {
      get: async () => state.profile,
    },
    schedules: {
      append: async (_userId, version) => {
        state.appended.push(version);
      },
    },
    examPlans: {
      listByUser: async () => Array.from(state.examPlans.values()),
      save: async (_userId, plan) => {
        state.examPlans.set(plan.id, plan);
        state.planSaves.push(plan);
      },
      remove: async (_userId, id) => {
        state.examPlans.delete(id);
      },
    },
    reminders: {
      createFor: async (_userId, r) => {
        state.remindersCreated.push(r);
      },
      removeByEntity: async (_userId, kind, id) => {
        state.remindersRemoved.push({ kind, id });
      },
    },
    pursuits: {
      list: async () => Array.from(state.pursuits.values()),
      create: async (userId, req) => {
        const id = `pur-${++counters.pursuit}`;
        const p: Pursuit = {
          id,
          title: req.title,
          kind: req.kind,
          nature: req.nature ?? ["personal"],
          progress: req.progress,
          status: "active",
          log: [],
          createdAt: NOW,
          ...(req.targetDate ? { targetDate: req.targetDate } : {}),
          ...(req.exam ? { exam: req.exam } : {}),
          ...(req.mediaId ? { mediaId: req.mediaId } : {}),
          ...(req.imageUrl ? { imageUrl: req.imageUrl } : {}),
        };
        state.pursuits.set(id, p);
        state.pursuitCreateCalls.push({ userId, req });
        return p;
      },
      update: async (userId, id, patch) => {
        const cur = state.pursuits.get(id);
        const next = { ...(cur ?? {}), ...patch, id } as Pursuit;
        state.pursuits.set(id, next);
        state.pursuitUpdateCalls.push({ userId, id, patch });
        return next;
      },
      remove: async (userId, id) => {
        state.pursuits.delete(id);
        state.pursuitRemoveCalls.push({ userId, id });
      },
    },
    resolveBlocks: async (_userId, profile) => [
      ...buildBaseSchedule(profile),
      ...state.currentExtraBlocks,
    ],
    baseVersion: (): ScheduleVersion => ({
      id: "base",
      priority: 0,
      validFrom: TODAY,
      validUntil: null,
      blocks: [],
      source: "profile",
      createdAt: NOW,
    }),
    now: () => NOW,
    today: () => TODAY,
    uuid: () => `id-${++counters.uuid}`,
  };
  return { ports, state };
}

interface State {
  profile: OnboardingProfile | null;
  currentExtraBlocks: RecurringBlock[];
  appended: ScheduleVersion[];
  remindersCreated: Omit<Reminder, "id">[];
  remindersRemoved: { kind: string; id: string }[];
  planSaves: ExamPlan[];
  examPlans: Map<string, ExamPlan>;
  pursuits: Map<string, Pursuit>;
  pursuitCreateCalls: { userId: string; req: CreatePursuitRequest }[];
  pursuitUpdateCalls: {
    userId: string;
    id: string;
    patch: UpdatePursuitRequest;
  }[];
  pursuitRemoveCalls: { userId: string; id: string }[];
}

const lastAppended = (state: State): ScheduleVersion =>
  state.appended[state.appended.length - 1];
const lastPursuitUpdate = (state: State) =>
  state.pursuitUpdateCalls[state.pursuitUpdateCalls.length - 1];

const U = "user-1";

// ── create — from a preset ────────────────────────────────────────────────────

describe("createExamPlanner — create from a preset", () => {
  it("creates an obligation milestone pursuit carrying the preset schedule + targetDate", async () => {
    const { ports, state } = makePorts();
    const planner = createExamPlanner(ports, presets);

    const plan = await planner.create(U, {
      examId: "exam-cat",
      examDate: "2026-11-29",
    });

    expect(state.pursuitCreateCalls).toHaveLength(1);
    const created = state.pursuitCreateCalls[0].req;
    expect(created.kind).toBe("milestone");
    expect(created.nature).toEqual(["obligation"]);
    expect(created.progress.unit).toBe("sessions");
    // minPerUnit is seeded from the resolved config's durationMin (preset 90).
    expect(created.progress.minPerUnit).toBe(90);
    expect(created.targetDate).toBe("2026-11-29");
    // The rotation schedule rides on the pursuit, seeded from the preset slots.
    expect(created.exam?.windows).toEqual(preset.exam!.slots);
    expect(created.exam?.cadencePerWeek).toBe(5);
    expect(created.exam?.durationMin).toBe(90);
    expect(created.exam?.confirmed).toBeUndefined();

    // The plan row is tentative, config seeded from the preset, linked to the pursuit.
    expect(plan.status).toBe("tentative");
    expect(plan.examId).toBe("exam-cat");
    expect(plan.label).toBe("CAT");
    expect(plan.config?.slots).toEqual(preset.exam!.slots);
    expect(plan.config?.durationMin).toBe(90);
    expect(plan.config?.cadencePerWeek).toBe(5);
    expect(plan.pursuitId).toBe("pur-1");
    expect(state.examPlans.get(plan.id)).toBeDefined();
  });

  it("lands a supplied coaching class as a standing block via schedules.append", async () => {
    const { ports, state } = makePorts();
    const planner = createExamPlanner(ports, presets);

    const plan = await planner.create(U, {
      examId: "exam-cat",
      examDate: "2026-11-29",
      coaching: { days: ["SA", "SU"], start: "10:00", end: "12:00" },
    });

    expect(plan.config?.coaching).toEqual({
      days: ["SA", "SU"],
      start: "10:00",
      end: "12:00",
    });
    const version = lastAppended(state);
    const coach = version.blocks.find(
      (b) => b.uid === pursuitCoachingUid(plan.pursuitId!),
    );
    expect(coach).toBeDefined();
    expect(coach?.title).toBe("CAT coaching");
    expect(coach?.kind).toBe("work");
    expect(coach?.natures).toContain("obligation");
  });

  it("creates a confirm-slot reminder tagged with the exam entityRef", async () => {
    const { ports, state } = makePorts();
    const planner = createExamPlanner(ports, presets);

    const plan = await planner.create(U, {
      examId: "exam-cat",
      examDate: "2026-11-29",
    });

    expect(state.remindersCreated).toHaveLength(1);
    const r = state.remindersCreated[0];
    expect(r.message).toMatch(/confirm your slot/i);
    expect(r.email).toBe(true);
    expect(r.status).toBe("pending");
    expect(r.entityRef).toEqual({ kind: "exam", id: plan.id });
    // dueAt references Date.now() only in the past-date branch; the Nov window is
    // comfortably ahead of "today", so assert it is a valid ISO string.
    expect(typeof r.dueAt).toBe("string");
    expect(Number.isNaN(Date.parse(r.dueAt))).toBe(false);
  });
});

// ── create — custom / explicit fields win ─────────────────────────────────────

describe("createExamPlanner — create custom (explicit fields win)", () => {
  it("builds a custom plan from explicit fields when no preset is given", async () => {
    const { ports, state } = makePorts();
    const planner = createExamPlanner(ports, presets);
    const windows = [{ label: "Eve", start: "18:00", end: "20:00" }];

    const plan = await planner.create(U, {
      label: "AWS SAA",
      examDate: "2026-09-15",
      windows,
      durationMin: 45,
      cadencePerWeek: 3,
    });

    expect(plan.examId).toBe("custom");
    expect(plan.label).toBe("AWS SAA");
    expect(plan.config?.slots).toEqual(windows);
    expect(plan.config?.durationMin).toBe(45);
    expect(plan.config?.cadencePerWeek).toBe(3);
    expect(plan.config?.coaching).toBeUndefined();

    const created = state.pursuitCreateCalls[0].req;
    expect(created.exam?.windows).toEqual(windows);
    expect(created.exam?.durationMin).toBe(45);
    expect(created.exam?.cadencePerWeek).toBe(3);
    expect(created.progress.minPerUnit).toBe(45);

    // No coaching → nothing coaching-shaped appended.
    const version = lastAppended(state);
    expect(version.blocks.some((b) => /coaching$/.test(b.uid))).toBe(false);
  });

  it("lets explicit label/windows/durationMin/cadence override the preset seed", async () => {
    const { ports } = makePorts();
    const planner = createExamPlanner(ports, presets);
    const windows = [{ label: "Night", start: "20:00", end: "22:00" }];

    const plan = await planner.create(U, {
      examId: "exam-cat",
      label: "CAT Retake",
      examDate: "2026-11-29",
      windows,
      durationMin: 120,
      cadencePerWeek: 2,
    });

    // examId is retained, but every explicit field wins over the preset.
    expect(plan.examId).toBe("exam-cat");
    expect(plan.label).toBe("CAT Retake");
    expect(plan.config?.slots).toEqual(windows);
    expect(plan.config?.durationMin).toBe(120);
    expect(plan.config?.cadencePerWeek).toBe(2);
  });
});

// ── update ────────────────────────────────────────────────────────────────────

describe("createExamPlanner — update", () => {
  it("re-aims the pursuit's exam schedule and persists the new config", async () => {
    const { ports, state } = makePorts();
    const planner = createExamPlanner(ports, presets);
    const plan = await planner.create(U, {
      examId: "exam-cat",
      examDate: "2026-11-29",
    });

    const newWindows = [{ label: "Dawn", start: "06:00", end: "08:00" }];
    const updated = await planner.update(U, plan.id, {
      label: "CAT 2026",
      windows: newWindows,
      cadencePerWeek: 6,
    });

    expect(updated.label).toBe("CAT 2026");
    expect(updated.config?.slots).toEqual(newWindows);
    expect(updated.config?.cadencePerWeek).toBe(6);
    // Persisted back to the plan store.
    expect(state.examPlans.get(plan.id)?.config?.cadencePerWeek).toBe(6);
    // Pursuit re-aimed with the new windows/cadence; tentative ⇒ no confirmed slot.
    const up = lastPursuitUpdate(state);
    expect(up.id).toBe(plan.pursuitId);
    expect(up.patch.exam?.windows).toEqual(newWindows);
    expect(up.patch.exam?.cadencePerWeek).toBe(6);
    expect(up.patch.exam?.confirmed).toBeUndefined();
  });

  it("drops coaching on `coaching: null`, stripping its standing block", async () => {
    const { ports, state } = makePorts();
    const planner = createExamPlanner(ports, presets);
    const plan = await planner.create(U, {
      examId: "exam-cat",
      examDate: "2026-11-29",
      coaching: { days: ["SA"], start: "10:00", end: "12:00" },
    });
    // Pretend the coaching block is already live on the schedule.
    state.currentExtraBlocks = [
      {
        uid: pursuitCoachingUid(plan.pursuitId!),
        title: "CAT coaching",
        kind: "work",
        activityType: "focus",
        rrule: "FREQ=WEEKLY;BYDAY=SA",
        startLocal: "10:00",
        durationMin: 120,
        natures: ["obligation"],
        energyRequirement: 0.6,
        value: 0.7,
        recommendation: "",
      },
    ];

    const updated = await planner.update(U, plan.id, { coaching: null });

    expect(updated.config?.coaching).toBeUndefined();
    const version = lastAppended(state);
    expect(
      version.blocks.some((b) => b.uid === pursuitCoachingUid(plan.pursuitId!)),
    ).toBe(false);
  });

  it("throws on an unknown plan id", async () => {
    const { ports } = makePorts();
    const planner = createExamPlanner(ports, presets);
    await expect(planner.update(U, "nope", { label: "x" })).rejects.toThrow(
      "No such exam plan",
    );
  });
});

/**
 * The date has three states, and until now it had two.
 *
 * `examDate: req.examDate ?? plan.examDate` folded "I took the date off" into
 * "I didn't mention it": clearing it saved, said "Updated", and reopened
 * showing the date the person had just deleted. `null` is the removal.
 */
describe("createExamPlanner — update, the exam date's three branches", () => {
  it("leaves the stored date alone when examDate is absent", async () => {
    const { ports, state } = makePorts();
    const planner = createExamPlanner(ports, presets);
    const plan = await planner.create(U, {
      examId: "exam-cat",
      examDate: "2026-11-29",
    });

    const updated = await planner.update(U, plan.id, { label: "CAT 2026" });

    expect(updated.examDate).toBe("2026-11-29");
    expect(state.examPlans.get(plan.id)?.examDate).toBe("2026-11-29");
    // A patch that says nothing about the date says nothing to the pursuit
    // about its target date either.
    expect(lastPursuitUpdate(state).patch).not.toHaveProperty("targetDate");
  });

  it("replaces the date when a new one is given, and re-aims the pursuit", async () => {
    const { ports, state } = makePorts();
    const planner = createExamPlanner(ports, presets);
    const plan = await planner.create(U, {
      examId: "exam-cat",
      examDate: "2026-11-29",
    });

    const updated = await planner.update(U, plan.id, {
      examDate: "2026-12-06",
    });

    expect(updated.examDate).toBe("2026-12-06");
    expect(lastPursuitUpdate(state).patch.targetDate).toBe("2026-12-06");
  });

  it("REMOVES the date on an explicit null, and clears the pursuit's finish line", async () => {
    const { ports, state } = makePorts();
    const planner = createExamPlanner(ports, presets);
    const plan = await planner.create(U, {
      examId: "exam-cat",
      examDate: "2026-11-29",
    });

    const updated = await planner.update(U, plan.id, { examDate: null });

    // The KEY is gone, not merely undefined: the plan is written with CONTENT,
    // so a key that survives is a stored value.
    expect("examDate" in updated).toBe(false);
    expect("examDate" in state.examPlans.get(plan.id)!).toBe(false);
    // `null`, not absent: `UpdatePursuitRequest.targetDate` is nullable for
    // exactly this, and a countdown to a date nobody knows is a countdown to
    // nothing.
    expect(lastPursuitUpdate(state).patch.targetDate).toBeNull();
  });

  it("un-confirms a confirmed plan when its date is removed", async () => {
    const { ports, state } = makePorts();
    const planner = createExamPlanner(ports, presets);
    const plan = await planner.create(U, {
      examId: "exam-cat",
      examDate: "2026-11-29",
    });
    await planner.confirm(U, plan.id, {
      examDate: "2026-11-29",
      slotLabel: "Afternoon",
    });

    const updated = await planner.update(U, plan.id, { examDate: null });

    // A confirmation is a pair — this day, that slot. Half of one is not a
    // confirmation, so both halves go and practice rotates again.
    expect(updated.status).toBe("tentative");
    expect(updated.slot).toBeUndefined();
    expect(state.examPlans.get(plan.id)?.status).toBe("tentative");
    expect(lastPursuitUpdate(state).patch.exam?.confirmed).toBeUndefined();
    // Every reminder this plan carried was anchored to the date that just went,
    // including the eve-of-exam note — which would otherwise arrive announcing
    // that a sitting with no date is tomorrow.
    expect(state.remindersRemoved).toContainEqual({
      kind: "exam",
      id: plan.id,
    });
  });

  it("re-issues the confirm-slot nudge after un-confirming, re-anchored on the typical month", async () => {
    // The removal sweep is indiscriminate — `confirm` never dropped the slot
    // nudge, so clearing the date takes it along with the eve-of-exam note.
    // Without a re-issue the plan lands in tentative as the only tentative plan
    // with nothing left asking it to confirm a slot, which is the state that
    // nudge exists for.
    const { ports, state } = makePorts();
    const planner = createExamPlanner(ports, presets);
    const plan = await planner.create(U, {
      examId: "exam-cat",
      examDate: "2026-11-29",
    });
    await planner.confirm(U, plan.id, {
      examDate: "2026-11-29",
      slotLabel: "Afternoon",
    });

    await planner.update(U, plan.id, { examDate: null });

    const nudges = state.remindersCreated.filter((r) =>
      /confirm your slot/i.test(r.message),
    );
    // The one from `create`, and the one that replaces it.
    expect(nudges).toHaveLength(2);
    expect(nudges[1].entityRef).toEqual({ kind: "exam", id: plan.id });
    // Re-anchored, asserted as the EXACT instants rather than "these differ".
    //
    // Both are a function of the fixture clock alone: six weeks before the
    // known date (2026-11-29) for the first, and six weeks before the preset's
    // typical sitting month (November, so 2026-11-01) for the second, because
    // the known date is exactly what just went away. The planner used to read
    // the real `Date.now()` for the "already past?" clamp, which collapsed both
    // onto "a minute from now" for the six weeks before any sitting — so a
    // `not.toBe` comparison here rested on the millisecond ticking between two
    // awaits, and would have started flaking on 2026-10-18.
    expect(nudges[0].dueAt).toBe("2026-10-18T09:00:00.000Z");
    expect(nudges[1].dueAt).toBe("2026-09-20T09:00:00.000Z");
    // And the eve-of-exam note is NOT re-created — it named a specific tomorrow
    // and there is no longer a day for it to be the eve of.
    expect(
      state.remindersCreated.filter((r) => /is tomorrow/i.test(r.message)),
    ).toHaveLength(1);
  });

  it("gives the same instants with the real clock parked past every anchor", async () => {
    // The planner takes a clock port precisely so its output is a function of
    // its inputs, and it had three wall-clock reads left. December 2026 is
    // chosen to catch all three at once, against a fixture clock of July 2026:
    //
    //  - both due instants above are in the PAST of it, so the "already past?"
    //    clamp would collapse them onto `now + 60s` — equal to each other, and
    //    a different value on every run (the flake, from 2026-10-18);
    //  - the next November is a DIFFERENT one (2027, not 2026), so a
    //    `nextWindowStart` reading the wall clock re-anchors a year out;
    //  - the exam's eve is behind it, so an eve-note guard reading the wall
    //    clock would stop writing the note that `confirm` owes.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));
    try {
      const { ports, state } = makePorts();
      const planner = createExamPlanner(ports, presets);
      const plan = await planner.create(U, {
        examId: "exam-cat",
        examDate: "2026-11-29",
      });
      await planner.confirm(U, plan.id, {
        examDate: "2026-11-29",
        slotLabel: "Afternoon",
      });
      await planner.update(U, plan.id, { examDate: null });

      const nudges = state.remindersCreated.filter((r) =>
        /confirm your slot/i.test(r.message),
      );
      expect(nudges.map((n) => n.dueAt)).toEqual([
        "2026-10-18T09:00:00.000Z",
        "2026-09-20T09:00:00.000Z",
      ]);
      // The eve-of-exam note is the planner's last wall-clock read, and it is
      // ported too: the fixture's `now` is July, so the eve is still ahead.
      expect(
        state.remindersCreated.filter((r) => /is tomorrow/i.test(r.message)),
      ).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("issues no nudge for a custom exam with no typical month to anchor on", async () => {
    // `create` writes nothing in that case either — there is no honest instant
    // to pick, and inventing one is worse than staying quiet.
    const { ports, state } = makePorts();
    const planner = createExamPlanner(ports, presets);
    const plan = await planner.create(U, {
      label: "Thesis defence",
      examDate: "2026-11-29",
      slotStart: "10:00",
    });
    await planner.confirm(U, plan.id, {
      examDate: "2026-11-29",
      slotLabel: "Your slot",
    });
    const before = state.remindersCreated.length;

    await planner.update(U, plan.id, { examDate: null });

    expect(state.remindersCreated).toHaveLength(before);
  });

  it("keeps a tentative plan's confirm-slot reminder when the date is removed", async () => {
    // That note says "admit cards should be out — confirm your slot". Without a
    // date it is more true, not less, so removing it would take away the one
    // nudge that still applies.
    const { ports, state } = makePorts();
    const planner = createExamPlanner(ports, presets);
    const plan = await planner.create(U, {
      examId: "exam-cat",
      examDate: "2026-11-29",
    });

    await planner.update(U, plan.id, { examDate: null });

    expect(state.remindersRemoved).toEqual([]);
  });
});

// ── confirm ───────────────────────────────────────────────────────────────────

describe("createExamPlanner — confirm", () => {
  it("locks the chosen slot onto the pursuit, sets status confirmed, adds the eve reminder", async () => {
    const { ports, state } = makePorts();
    const planner = createExamPlanner(ports, presets);
    const plan = await planner.create(U, {
      examId: "exam-cat",
      examDate: "2026-11-29",
    });

    const confirmed = await planner.confirm(U, plan.id, {
      examDate: "2026-11-29",
      slotLabel: "Afternoon",
    });

    expect(confirmed.status).toBe("confirmed");
    expect(confirmed.slot?.label).toBe("Afternoon");
    expect(state.examPlans.get(plan.id)?.status).toBe("confirmed");

    // The pursuit's exam is locked to the confirmed window.
    const up = lastPursuitUpdate(state);
    expect(up.patch.exam?.confirmed?.label).toBe("Afternoon");
    expect(up.patch.exam?.confirmed?.start).toBe("14:00");
    expect(up.patch.targetDate).toBe("2026-11-29");

    // The eve-of-exam reminder joins the earlier confirm-slot reminder.
    const eve = state.remindersCreated.find((r) =>
      /is tomorrow/i.test(r.message),
    );
    expect(eve).toBeDefined();
    expect(eve?.entityRef).toEqual({ kind: "exam", id: plan.id });
  });
});

// ── remove ────────────────────────────────────────────────────────────────────

describe("createExamPlanner — remove", () => {
  it("deletes the plan, removes its pursuit, and clears its exam reminders", async () => {
    const { ports, state } = makePorts();
    const planner = createExamPlanner(ports, presets);
    const plan = await planner.create(U, {
      examId: "exam-cat",
      examDate: "2026-11-29",
    });

    await planner.remove(U, plan.id);

    expect(state.examPlans.has(plan.id)).toBe(false);
    expect(state.pursuitRemoveCalls.map((c) => c.id)).toContain(plan.pursuitId);
    expect(state.remindersRemoved).toContainEqual({
      kind: "exam",
      id: plan.id,
    });
  });

  it("throws on an unknown plan id", async () => {
    const { ports } = makePorts();
    const planner = createExamPlanner(ports, presets);
    await expect(planner.remove(U, "nope")).rejects.toThrow(
      "No such exam plan",
    );
  });
});

// ── error mapping ─────────────────────────────────────────────────────────────

describe("createExamPlanner — error mapping", () => {
  it("throws on an unknown preset id", async () => {
    const { ports } = makePorts();
    const planner = createExamPlanner(ports, presets);
    await expect(
      planner.create(U, { examId: "does-not-exist", label: "x" }),
    ).rejects.toThrow("Unknown exam preset");
  });

  it("throws when the user has no profile yet", async () => {
    const { ports, state } = makePorts();
    state.profile = null;
    const planner = createExamPlanner(ports, presets);
    await expect(
      planner.create(U, { examId: "exam-cat", examDate: "2026-11-29" }),
    ).rejects.toThrow("No profile yet");
  });
});
