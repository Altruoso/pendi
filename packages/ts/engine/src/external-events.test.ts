import { describe, it, expect } from "vitest";
import type { ExternalEvent, Goal, OnboardingProfile } from "@pendi/types";
import {
  buildBaseSchedule,
  expandSchedule,
  externalEventOverrides,
  externalEventUid,
  isExternalEventUid,
} from "./schedule.js";

const DATE = "2026-06-09"; // a Tuesday

const profile: OnboardingProfile = {
  name: "Sam",
  age: 30,
  sex: "female",
  wake: "07:00",
  sleep: "23:00",
  amenities: [],
  // No commitments: the day is wide open, so any collision the test sees is
  // caused by the imported event and nothing else.
  commitments: [],
  goals: [],
  location: { label: "Berlin" },
  essentials: {},
};

const event = (over: Partial<ExternalEvent> = {}): ExternalEvent => ({
  id: "src-1:e1",
  sourceId: "src-1",
  uid: "e1",
  title: "Dentist",
  start: `${DATE}T14:00`,
  end: `${DATE}T15:00`,
  allDay: false,
  date: DATE,
  ...over,
});

const minutesOf = (iso: string) => {
  const [h, m] = iso.slice(11, 16).split(":").map(Number);
  return h * 60 + m;
};
const overlaps = (a: [number, number], b: [number, number]) =>
  a[0] < b[1] && b[0] < a[1];
const spanOf = (b: { start: string; end: string }): [number, number] => [
  minutesOf(b.start),
  minutesOf(b.end),
];

describe("externalEventOverrides", () => {
  it("maps a timed event to a fixed one-off add with the extcal- uid", () => {
    const [o] = externalEventOverrides([event()]);
    expect(o.op).toBe("add");
    expect(isExternalEventUid(o.uid)).toBe(true);
    expect(o.uid).toBe(externalEventUid({ sourceId: "src-1", uid: "e1" }));
    expect(o.date).toBe(DATE);
    expect(o.patch?.startLocal).toBe("14:00");
    expect(o.patch?.durationMin).toBe(60);
    // Non-recurring (which every `add` is) is what makes it immovable via
    // resolve-day.ts's `isFixedBlock`. It is deliberately NOT stamped
    // `kind: "work"`: that adds nothing to fixedness and would bill an
    // imported personal calendar to the balance's obligated share.
    expect(o.patch?.kind).not.toBe("work");
    expect(o.patch?.natures).toEqual(["obligation"]);
    expect(o.patch?.title).toBe("Dentist");
  });

  it("drops events from a calendar the user switched off", () => {
    const events = [
      event(),
      event({ id: "src-2:e2", sourceId: "src-2", uid: "e2" }),
    ];
    const only = externalEventOverrides(events, {
      enabledSourceIds: new Set(["src-2"]),
    });
    expect(only).toHaveLength(1);
    expect(only[0]?.uid).toBe(
      externalEventUid({ sourceId: "src-2", uid: "e2" }),
    );
    // Every source off = a day free of imported anchors, which is the whole
    // promise of the toggle.
    expect(
      externalEventOverrides(events, { enabledSourceIds: new Set<string>() }),
    ).toEqual([]);
  });

  it("skips all-day events — they own no clock time", () => {
    // A 24-hour fixed block would wipe the entire day's plan, which is the
    // opposite of what "Bob's birthday" means.
    expect(
      externalEventOverrides([
        event({ allDay: true, start: `${DATE}T00:00`, end: `${DATE}T23:59` }),
      ]),
    ).toEqual([]);
  });

  it("clamps an event that runs past midnight to the day boundary", () => {
    const [o] = externalEventOverrides([
      event({ start: `${DATE}T22:00`, end: "2026-06-10T02:00" }),
    ]);
    expect(o.patch?.startLocal).toBe("22:00");
    expect(o.patch?.durationMin).toBe(120); // 22:00 → midnight, not a wrap
  });

  it("honours the user's own exclude override and de-dupes", () => {
    const uid = externalEventUid({ sourceId: "src-1", uid: "e1" });
    expect(
      externalEventOverrides([event(), event()], {
        excludedUids: new Set([uid]),
      }),
    ).toEqual([]);
    expect(externalEventOverrides([event(), event()])).toHaveLength(1);
  });

  it("caps how much one calendar can claim of a single day", () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      event({
        uid: `e${i}`,
        start: `${DATE}T0${i % 10}:00`,
        end: `${DATE}T0${i % 10}:30`,
      }),
    );
    expect(externalEventOverrides(many, { max: 5 })).toHaveLength(5);
  });
});

describe("imported events are the day's fixed anchors", () => {
  const goals: Goal[] = [
    {
      label: "piano",
      category: "practice",
      cadencePerWeek: 7,
      durationMin: 45,
      preferredWindow: "anytime",
      commuteMin: 0,
    },
  ];
  const withGoals: OnboardingProfile = { ...profile, goals };
  const schedule = buildBaseSchedule(withGoals);

  /** Where the goal lands with nothing in the way. */
  const baseGoalBlock = expandSchedule(
    schedule,
    withGoals,
    DATE,
    undefined,
    [],
  ).blocks.find((b) => b.uid === "goal-piano");

  it("places the goal somewhere on an empty day (baseline for the rest)", () => {
    expect(baseGoalBlock).toBeDefined();
  });

  it("does not schedule a goal on top of an imported event", () => {
    const [s, e] = spanOf(baseGoalBlock!);
    // An imported event that covers exactly the slot the goal wanted.
    const clash = event({
      title: "Team sync",
      start: `${DATE}T${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`,
      end: `${DATE}T${String(Math.floor(e / 60)).padStart(2, "0")}:${String(e % 60).padStart(2, "0")}`,
    });
    const plan = expandSchedule(
      schedule,
      withGoals,
      DATE,
      undefined,
      externalEventOverrides([clash]),
    );

    const imported = plan.blocks.find((b) => isExternalEventUid(b.uid));
    expect(imported).toBeDefined();
    // The planner schedules AROUND the real calendar; it never rewrites it.
    expect(spanOf(imported!)).toEqual([s, e]);
    expect(imported!.recurring).toBe(false);

    const moved = plan.blocks.find((b) => b.uid === "goal-piano");
    // Either relocated to a free slot or honestly skipped for the day — never
    // sitting on top of the user's real commitment.
    if (moved) expect(overlaps(spanOf(moved), [s, e])).toBe(false);
  });

  it("leaves the day untouched when the imported event is disabled/absent", () => {
    const plan = expandSchedule(schedule, withGoals, DATE, undefined, []);
    expect(plan.blocks.some((b) => isExternalEventUid(b.uid))).toBe(false);
  });

  it("keeps a user edit to an imported anchor (move, resize, outcome)", () => {
    // An imported anchor's `add` is in-memory only, so there is no stored add
    // row for the edit to fold into — the user's drag lands as its OWN
    // `modify` row on the same uid. If the add loop ignored it, every edit to
    // an imported block would be silently discarded on the next fetch.
    const injected = externalEventOverrides([event({ title: "Team sync" })]);
    const uid = injected[0].uid;
    const plan = expandSchedule(schedule, withGoals, DATE, undefined, [
      ...injected,
      {
        id: "ov-1",
        date: DATE,
        uid,
        op: "modify",
        source: "user",
        createdAt: new Date(0).toISOString(),
        patch: { startLocal: "15:00", durationMin: 30, outcome: "success" },
      },
    ]);
    const moved = plan.blocks.find((b) => b.uid === uid);
    expect(moved).toBeDefined();
    expect(spanOf(moved!)).toEqual([15 * 60, 15 * 60 + 30]);
    expect(moved!.outcome).toBe("success");
  });

  it("pushes wind-down after a late imported event", () => {
    const plan = expandSchedule(
      schedule,
      withGoals,
      DATE,
      undefined,
      externalEventOverrides([
        event({
          title: "Late class",
          start: `${DATE}T21:00`,
          end: `${DATE}T23:00`,
        }),
      ]),
    );
    const wd = plan.blocks.find((b) => b.uid === "wind-down");
    expect(wd).toBeDefined();
    expect(minutesOf(wd!.start)).toBeGreaterThanOrEqual(23 * 60);
  });
});
