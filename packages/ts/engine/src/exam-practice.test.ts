import { describe, it, expect } from "vitest";
import type {
  Commitment,
  OnboardingProfile,
  Pursuit,
  PursuitExam,
  RecurringBlock,
} from "@pendi/types";
import {
  buildBaseSchedule,
  expandSchedule,
  pursuitCoachingUid,
  pursuitStudyUid,
} from "./index.js";

// Meals skipped so the only HARD blockers are commitments we add explicitly —
// the exam rotation logic then drives placement deterministically.
const baseProfile: OnboardingProfile = {
  places: [],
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

const work: Commitment = {
  id: "c-work",
  type: "work",
  label: "Work",
  days: ["MO", "TU", "WE", "TH", "FR"],
  start: "09:00",
  end: "17:00",
  commuteMin: 0,
};

const cat = (exam: PursuitExam, over: Partial<Pursuit> = {}): Pursuit => ({
  id: "cat",
  title: "CAT",
  kind: "milestone",
  nature: ["obligation"],
  progress: { unit: "sessions", current: 0, minPerUnit: 60 },
  targetDate: "2026-11-29",
  status: "active",
  log: [],
  createdAt: "2026-06-01T10:00:00Z",
  exam,
  ...over,
});

const THREE_WINDOWS: PursuitExam = {
  windows: [
    { label: "Morning", start: "09:00", end: "12:00" },
    { label: "Afternoon", start: "14:00", end: "17:00" },
    { label: "Evening", start: "19:00", end: "22:00" },
  ],
  cadencePerWeek: 7, // daily → every day is a practice day
  durationMin: 60,
};

// 2026-06-08 is a Monday.
const planOn = (profile: OnboardingProfile, pursuit: Pursuit, date: string) =>
  expandSchedule(buildBaseSchedule(profile), profile, date, undefined, [], {
    pursuits: [pursuit],
  });

const practiceStartOn = (
  profile: OnboardingProfile,
  pursuit: Pursuit,
  date: string,
): string | null => {
  const b = planOn(profile, pursuit, date).blocks.find(
    (x) => x.uid === pursuitStudyUid("cat"),
  );
  return b ? b.start.slice(11, 16) : null;
};

describe("exam practice — rotation across sitting windows (tentative)", () => {
  it("rotates the window day-to-day so every candidate is trained", () => {
    const p = cat(THREE_WINDOWS);
    const starts = ["2026-06-08", "2026-06-09", "2026-06-10"].map((d) =>
      practiceStartOn(baseProfile, p, d),
    );
    // Three consecutive practice days hit three distinct windows.
    expect(new Set(starts).size).toBe(3);
    for (const s of starts) expect(["09:00", "14:00", "19:00"]).toContain(s);
  });

  it("places it as an obligation focus block under the study uid", () => {
    const plan = planOn(baseProfile, cat(THREE_WINDOWS), "2026-06-08");
    const b = plan.blocks.find((x) => x.uid === pursuitStudyUid("cat"));
    expect(b).toBeDefined();
    expect(b?.kind).toBe("work");
    expect(b?.activityType).toBe("focus");
    expect(b?.natures).toContain("obligation");
    // The exam owns its placement — no duplicate "suggested session" block.
    expect(plan.blocks.filter((x) => x.uid === "pursuit-cat")).toHaveLength(0);
  });

  it("honours the cadence — practice only on its spread days", () => {
    const weekly = cat({ ...THREE_WINDOWS, cadencePerWeek: 1 }); // Mondays only
    expect(practiceStartOn(baseProfile, weekly, "2026-06-08")).not.toBeNull(); // Mon
    expect(practiceStartOn(baseProfile, weekly, "2026-06-09")).toBeNull(); // Tue
  });
});

describe("exam practice — prefers free time, surfaces a work clash as a note", () => {
  const profile: OnboardingProfile = { ...baseProfile, commitments: [work] }; // Work MO–FR 09:00–17:00
  const p = cat({
    windows: [
      { label: "Morning", start: "09:00", end: "12:00" }, // inside work hours
      { label: "Evening", start: "19:00", end: "22:00" }, // free after work
    ],
    cadencePerWeek: 7,
    durationMin: 60,
  });
  const weekdays = [
    "2026-06-08",
    "2026-06-09",
    "2026-06-10",
    "2026-06-11",
    "2026-06-12",
  ];

  it("trains the FREE evening window, never the work-blocked morning", () => {
    // Bug #2 fixed: it no longer blindly drops the session at 09:00 over work —
    // the morning has no consolidated free slot, so the free evening wins.
    for (const d of weekdays)
      expect(practiceStartOn(profile, p, d)).toBe("19:00");
  });

  it("names the work-blocked window in a note (context + swap), not a silent skip", () => {
    const notes = weekdays.flatMap((d) => planOn(profile, p, d).conflictNotes);
    expect(
      notes.some((n) => /overlaps Work today/i.test(n) && /Morning/.test(n)),
    ).toBe(true);
  });

  it("never buries a prep block inside the work hours", () => {
    for (const d of weekdays) {
      const b = planOn(profile, p, d).blocks.find(
        (x) => x.uid === pursuitStudyUid("cat"),
      );
      expect(Number(b!.start.slice(11, 13))).toBeGreaterThanOrEqual(17);
    }
  });
});

describe("exam practice — lands in consolidated free time", () => {
  const everyDay = (start: string, end: string, label: string): Commitment => ({
    id: `c-${label}`,
    type: "appointment",
    label,
    days: ["MO", "TU", "WE", "TH", "FR", "SA", "SU"],
    start,
    end,
    commuteMin: 0,
  });

  it("picks the free morning when the afternoon window is blocked", () => {
    const profile = {
      ...baseProfile,
      commitments: [everyDay("14:00", "17:00", "Clinic")],
    };
    const p = cat({
      windows: [
        { label: "Morning", start: "09:00", end: "12:00" },
        { label: "Afternoon", start: "14:00", end: "17:00" },
      ],
      cadencePerWeek: 7,
      durationMin: 120,
    });
    for (const d of ["2026-06-08", "2026-06-09", "2026-06-10"]) {
      expect(practiceStartOn(profile, p, d)).toBe("09:00");
    }
  });

  it("prefers the window with the larger consolidated gap (full fit beats partial)", () => {
    // Morning's free tail is only 90 min (10:30–12:00); the afternoon is fully free.
    const profile = {
      ...baseProfile,
      commitments: [everyDay("09:00", "10:30", "Standup")],
    };
    const p = cat({
      windows: [
        { label: "Morning", start: "09:00", end: "12:00" },
        { label: "Afternoon", start: "14:00", end: "17:00" },
      ],
      cadencePerWeek: 7,
      durationMin: 150,
    });
    for (const d of ["2026-06-08", "2026-06-09", "2026-06-10"]) {
      expect(practiceStartOn(profile, p, d)).toBe("14:00");
    }
  });
});

describe("exam practice — explicit training days are the user's choice", () => {
  it("trains only the days picked — Wednesday reachable, Tue/Sat excluded", () => {
    const p = cat({ ...THREE_WINDOWS, days: ["MO", "WE", "FR"] });
    expect(practiceStartOn(baseProfile, p, "2026-06-08")).not.toBeNull(); // Mon
    expect(practiceStartOn(baseProfile, p, "2026-06-10")).not.toBeNull(); // Wed (the bug day)
    expect(practiceStartOn(baseProfile, p, "2026-06-09")).toBeNull(); // Tue
    expect(practiceStartOn(baseProfile, p, "2026-06-13")).toBeNull(); // Sat
  });

  it("explicit days override the cadence spread (Sat trains, Mon doesn't)", () => {
    // spreadDays(5) would include MO and exclude SA — explicit days invert that.
    const p = cat({ ...THREE_WINDOWS, days: ["SA"], cadencePerWeek: 5 });
    expect(practiceStartOn(baseProfile, p, "2026-06-13")).not.toBeNull(); // Sat
    expect(practiceStartOn(baseProfile, p, "2026-06-08")).toBeNull(); // Mon
  });
});

describe("exam practice — all windows blocked falls back to the your-call overlap", () => {
  it("overlaps the work hour with a 'choice is yours' note when nothing is free", () => {
    const allMorning: Commitment = {
      id: "c-w2",
      type: "work",
      label: "Work",
      days: ["MO", "TU", "WE", "TH", "FR", "SA", "SU"],
      start: "09:00",
      end: "12:00",
      commuteMin: 0,
    };
    const profile = { ...baseProfile, commitments: [allMorning] };
    const p = cat({
      windows: [{ label: "Morning", start: "09:00", end: "12:00" }],
      cadencePerWeek: 7,
      durationMin: 120,
    });
    const plan = planOn(profile, p, "2026-06-08");
    const b = plan.blocks.find((x) => x.uid === pursuitStudyUid("cat"));
    expect(b?.start.slice(11, 16)).toBe("09:00"); // overlapping — no free time anywhere
    expect(
      plan.conflictNotes.some(
        (n) => /choice is yours/i.test(n) && /Work/.test(n),
      ),
    ).toBe(true);
  });
});

describe("exam practice — respects the wind-down rim", () => {
  it("never places a session that runs past wind-down", () => {
    const p = cat({
      windows: [{ label: "Late", start: "22:00", end: "23:30" }],
      cadencePerWeek: 7,
      durationMin: 180,
    });
    const b = planOn(baseProfile, p, "2026-06-08").blocks.find(
      (x) => x.uid === pursuitStudyUid("cat"),
    );
    if (b) {
      const end =
        Number(b.end.slice(11, 13)) * 60 + Number(b.end.slice(14, 16));
      expect(end).toBeLessThanOrEqual(22 * 60 + 45); // clamped to the wind-down rim
    }
  });
});

describe("exam practice — only the exam's OWN coaching skips a window", () => {
  it("rotates past a window its coaching class already covers (you're in class)", () => {
    // No work; coaching covers 09:00–12:00 daily. Self-study on top of your own
    // class is redundant, so practice falls to the evening window — every day.
    const coaching: RecurringBlock = {
      uid: pursuitCoachingUid("cat"),
      title: "CAT coaching",
      kind: "work",
      activityType: "focus",
      rrule: "FREQ=DAILY",
      startLocal: "09:00",
      durationMin: 180,
      natures: ["obligation"],
      energyRequirement: 0.6,
      value: 0.7,
      recommendation: "",
    };
    const schedule = [...buildBaseSchedule(baseProfile), coaching];
    const p = cat({
      windows: [
        { label: "Morning", start: "09:00", end: "12:00" },
        { label: "Evening", start: "19:00", end: "22:00" },
      ],
      cadencePerWeek: 7,
      durationMin: 60,
    });
    for (const d of ["2026-06-08", "2026-06-09", "2026-06-10"]) {
      const plan = expandSchedule(schedule, baseProfile, d, undefined, [], {
        pursuits: [p],
      });
      const b = plan.blocks.find((x) => x.uid === pursuitStudyUid("cat"));
      expect(b?.start.slice(11, 16)).toBe("19:00");
    }
  });
});

describe("exam practice — confirmed slot locks the window (no rotation)", () => {
  it("trains the one confirmed window every practice day", () => {
    const p = cat({
      ...THREE_WINDOWS,
      confirmed: { label: "Afternoon", start: "14:00", end: "17:00" },
    });
    const starts = ["2026-06-08", "2026-06-09", "2026-06-10"].map((d) =>
      practiceStartOn(baseProfile, p, d),
    );
    expect(starts).toEqual(["14:00", "14:00", "14:00"]);
  });
});
