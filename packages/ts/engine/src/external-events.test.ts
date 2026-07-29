import { describe, it, expect } from "vitest";
import type {
  Commitment,
  ExternalEvent,
  Goal,
  OnboardingProfile,
} from "@pendi/types";
import { isValidConflictSpan, planConflictId } from "@pendi/types";
import { resolveDayConflicts } from "./resolve-day.js";
import {
  buildBaseSchedule,
  expandSchedule,
  externalEventAnchors,
  externalEventLegacyUid,
  externalEventOverrides,
  externalEventUid,
  isExternalEventUid,
  sha256Hex,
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

  it("says so when the cap bites, instead of dropping the afternoon in silence", () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      event({
        uid: `e${i}`,
        start: `${DATE}T0${i % 10}:00`,
        end: `${DATE}T0${i % 10}:30`,
      }),
    );
    const { overrides, notes } = externalEventAnchors(many, { max: 5 });
    expect(overrides).toHaveLength(5);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("12 events");
    expect(notes[0]).toContain("first 5");
    expect(notes[0]).toContain("7 later");
    // A day inside the ceiling says nothing at all.
    expect(externalEventAnchors(many, { max: 50 }).notes).toEqual([]);
  });
});

describe("sha256Hex", () => {
  it("matches the reference digests", () => {
    // The uid scheme is only stable across releases if this is really SHA-256:
    // a hand-rolled hash that drifts renames every imported block on a day, and
    // every persisted dismissal with it. Vectors from FIPS 180-4 and from
    // node's `createHash('sha256')`.
    expect(sha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(sha256Hex("e1")).toBe(
      "8b5cc4df7eec7d32a7814eca4af047ae33b2d52342667715682e19c25b0b9faa",
    );
    // Multi-byte and astral code points — a foreign UID may hold anything.
    expect(sha256Hex("ünïcødé 🎉/x")).toBe(
      "29401fe84e534a67131e7950af5e40b98ee78970653d282da0f0633f5dd25c31",
    );
    // A real-world Outlook UID, and a message long enough to need several
    // 64-byte blocks plus a length field that spills past the first padding.
    expect(sha256Hex("040000008200E00074C5B7101A82E00800000000B0C1F0F0")).toBe(
      "6a6d12fa49fb26bb00e07951e05bdb8141c7ef55643cb5156de04e6db791c636",
    );
    expect(sha256Hex("x".repeat(1000))).toBe(
      "44f8354494a5ba03ba1792a8d3e9c534c47a9181980fde7a3f44b06ef2ae7c7f",
    );
  });
});

describe("one meeting is one block, whichever calendars it arrived on", () => {
  it("keys the uid on the foreign UID alone, hashed", () => {
    // RFC 5545 makes UID globally unique per event, so the SAME meeting on two
    // connected calendars must resolve to the same block uid — that is the whole
    // reconciliation key.
    expect(externalEventUid({ sourceId: "src-1", uid: "e1" })).toBe(
      externalEventUid({ sourceId: "src-2", uid: "e1" }),
    );
    expect(externalEventUid({ uid: "e1" })).toBe(
      `extcal-${sha256Hex("e1").slice(0, 20)}`,
    );
    // ...and different meetings never share one, including the pairs the old
    // sanitizer collapsed into a single uid and then silently deduplicated.
    expect(externalEventUid({ uid: "a b" })).not.toBe(
      externalEventUid({ uid: "a/b" }),
    );
    expect(externalEventUid({ uid: "a@b.com" })).not.toBe(
      externalEventUid({ uid: "a?b!com" }),
    );
    // Charset-safe: it rides through DOM keys, URLs and override lookups.
    expect(externalEventUid({ uid: "ünïcødé 🎉/x" })).toMatch(
      /^extcal-[a-f0-9]{20}$/,
    );
  });

  it("merges two sources into ONE override naming both", () => {
    const anchors = externalEventAnchors(
      [
        event({ id: "src-1:e1", sourceId: "src-1", uid: "e1" }),
        event({ id: "src-2:e1", sourceId: "src-2", uid: "e1" }),
      ],
      {
        sourceNames: new Map([
          ["src-1", "Work"],
          ["src-2", "Family"],
        ]),
      },
    );
    expect(anchors.overrides).toHaveLength(1);
    expect(anchors.overrides[0].patch?.origin?.sources).toEqual([
      { id: "src-1", name: "Work" },
      { id: "src-2", name: "Family" },
    ]);
  });

  it("still labels a source the caller could not name", () => {
    const [o] = externalEventOverrides([event()]);
    expect(o.patch?.origin?.sources).toEqual([
      { id: "src-1", name: "Calendar" },
    ]);
  });

  it("carries provenance all the way to the plan block", () => {
    // `origin` is optional at every hop, so nothing but a test can prove the
    // chain (anchor patch → RecurringBlock → PlanBlock) is unbroken.
    const plan = expandSchedule(
      buildBaseSchedule(profile),
      profile,
      DATE,
      undefined,
      externalEventOverrides(
        [
          event({ id: "src-1:e1", sourceId: "src-1", uid: "e1" }),
          event({ id: "src-2:e1", sourceId: "src-2", uid: "e1" }),
        ],
        { sourceNames: new Map([["src-1", "Work"]]) },
      ),
    );
    const importedBlocks = plan.blocks.filter((b) => isExternalEventUid(b.uid));
    expect(importedBlocks).toHaveLength(1);
    expect(importedBlocks[0].origin?.sources.map((s) => s.name)).toEqual([
      "Work",
      "Calendar",
    ]);
  });

  it("keeps provenance through a user's own edit to the anchor", () => {
    const injected = externalEventOverrides([event()], {
      sourceNames: new Map([["src-1", "Work"]]),
    });
    const plan = expandSchedule(
      buildBaseSchedule(profile),
      profile,
      DATE,
      undefined,
      [
        ...injected,
        {
          id: "ov-1",
          date: DATE,
          uid: injected[0].uid,
          op: "modify",
          source: "user",
          createdAt: new Date(0).toISOString(),
          patch: { startLocal: "16:00" },
        },
      ],
    );
    const moved = plan.blocks.find((b) => b.uid === injected[0].uid);
    expect(moved?.origin?.sources).toEqual([{ id: "src-1", name: "Work" }]);
  });

  it("keeps honouring a dismissal saved under the pre-hash uid", () => {
    // MIGRATION SHIM. Persisted `exclude` rows reference the old
    // `extcal-<sourceId>-<foreignUid>` string; without matching it, changing the
    // scheme would resurrect every meeting a user has ever dismissed.
    const legacy = externalEventLegacyUid({ sourceId: "src-1", uid: "e1" });
    expect(legacy).toBe("extcal-src-1-e1");
    expect(
      externalEventOverrides([event()], { excludedUids: new Set([legacy]) }),
    ).toEqual([]);
  });

  it("needs every contributing calendar dismissed before it hides a merged meeting", () => {
    // Under the old scheme two sources meant two visible blocks, and hiding one
    // of a pair is most often somebody deduplicating by hand. Reading that as
    // "hide the meeting" would let the merge silently delete a real commitment —
    // a worse failure than a dismissed event asking to be dismissed once more.
    const both = [
      event({ id: "src-1:e1", sourceId: "src-1", uid: "e1" }),
      event({ id: "src-2:e1", sourceId: "src-2", uid: "e1" }),
    ];
    const one = externalEventLegacyUid({ sourceId: "src-1", uid: "e1" });
    const other = externalEventLegacyUid({ sourceId: "src-2", uid: "e1" });
    expect(
      externalEventOverrides(both, { excludedUids: new Set([one]) }),
    ).toHaveLength(1);
    expect(
      externalEventOverrides(both, { excludedUids: new Set([one, other]) }),
    ).toEqual([]);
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

  // ── The non-negotiable, extended to cover the conflict pass ───────────────
  //
  // A conflict is DETECTED and REPORTED, never repaired. Every case below sets
  // up a day the pass has something to say about, and then asserts the imported
  // block came out byte-identical to what the calendar sent. Pendi does not
  // move, shrink or drop what it does not own — and the pass that names a clash
  // is the most tempting place in the codebase to start.

  /** A profile whose workday is a real, immovable obligation. */
  const commitment: Commitment = {
    id: "c1",
    type: "work",
    label: "Work",
    days: ["MO", "TU", "WE", "TH", "FR"],
    start: "09:00",
    end: "17:00",
    commuteMin: 0,
  };
  const working: OnboardingProfile = {
    ...withGoals,
    commitments: [commitment],
  };
  const workingSchedule = buildBaseSchedule(working);

  it("flags an imported event against a commitment, and moves neither", () => {
    const clash = event({
      title: "Dentist",
      start: `${DATE}T16:30`,
      end: `${DATE}T17:30`,
    });
    const plan = expandSchedule(
      workingSchedule,
      working,
      DATE,
      undefined,
      externalEventOverrides([clash], {
        sourceNames: new Map([["src-1", "Work"]]),
      }),
    );

    const imported = plan.blocks.find((b) => isExternalEventUid(b.uid));
    expect(imported).toBeDefined();
    expect(spanOf(imported!)).toEqual([16 * 60 + 30, 17 * 60 + 30]);

    const double = (plan.conflicts ?? []).filter(
      (c) => c.kind === "double_booked",
    );
    expect(double.length).toBeGreaterThan(0);
    expect(double.some((c) => c.blockUids.includes(imported!.uid))).toBe(true);
    for (const c of plan.conflicts ?? []) {
      expect(isValidConflictSpan(c)).toBe(true);
    }
  });

  it("reports a suspected duplicate and keeps BOTH events exactly as sent", () => {
    // Different foreign uids, so `externalEventAnchors` has no authority to
    // merge them; two calendars, similar titles, same hour. Pendi asks.
    const events = [
      event({
        id: "src-1:a",
        sourceId: "src-1",
        uid: "work-copy",
        title: "Weekly design review",
        start: `${DATE}T14:00`,
        end: `${DATE}T15:00`,
      }),
      event({
        id: "src-2:b",
        sourceId: "src-2",
        uid: "personal-copy",
        title: "weekly design review",
        start: `${DATE}T14:00`,
        end: `${DATE}T15:00`,
      }),
    ];
    const plan = expandSchedule(
      workingSchedule,
      working,
      DATE,
      undefined,
      externalEventOverrides(events, {
        sourceNames: new Map([
          ["src-1", "Work"],
          ["src-2", "Family"],
        ]),
      }),
    );

    const importedBlocks = plan.blocks.filter((b) => isExternalEventUid(b.uid));
    // TWO blocks: Pendi never merges on a guess, so nothing was dropped.
    expect(importedBlocks).toHaveLength(2);
    for (const b of importedBlocks) {
      expect(spanOf(b)).toEqual([14 * 60, 15 * 60]);
    }

    const dupes = (plan.conflicts ?? []).filter(
      (c) => c.kind === "suspected_duplicate",
    );
    expect(dupes).toHaveLength(1);
    expect(dupes[0].blockUids).toEqual(
      [...importedBlocks.map((b) => b.uid)].sort(),
    );
    expect(dupes[0].overlapStartMin).toBe(14 * 60);
    expect(dupes[0].overlapEndMin).toBe(15 * 60);
  });

  it("keeps an event that runs to midnight a full hour long", () => {
    // The end used to be clamped to 23:59, which shaved a minute off the user's
    // real calendar — small, silent, and exactly the thing Pendi promises never
    // to do to a block it does not own.
    const plan = expandSchedule(
      schedule,
      withGoals,
      DATE,
      undefined,
      externalEventOverrides([
        event({
          title: "Late call",
          start: `${DATE}T23:00`,
          end: "2026-06-10T00:00",
        }),
      ]),
    );
    const imported = plan.blocks.find((b) => isExternalEventUid(b.uid));
    expect(imported).toBeDefined();
    expect(minutesOf(imported!.start)).toBe(23 * 60);
    expect(imported!.end).toBe(`${DATE}T00:00:00Z`); // midnight, not 23:59
  });

  it("holds a midnight-ending event's whole hour, even for a 00:00 riser", () => {
    // `unfold` only lifts an end of "00:00" into tomorrow when the person wakes
    // AFTER midnight. A wake of exactly 00:00 makes it the identity, and the
    // span used to collapse to the 5-minute floor — handing the last 55 minutes
    // of somebody's real meeting back to the placer as free time.
    const nightOwl: OnboardingProfile = {
      ...profile,
      wake: "00:00",
      sleep: "08:00",
    };
    const imported = {
      id: `${DATE}-extcal-x`,
      uid: "extcal-x",
      recurring: false,
      title: "Late call",
      start: `${DATE}T23:00:00Z`,
      end: `${DATE}T00:00:00Z`,
      kind: "personal",
      energy: "medium",
      recommendation: "",
      activityType: "other",
      energyRequirement: 0.3,
      expectedEnergyDelta: 0,
      value: 0.5,
    } as const;
    const mobile = {
      ...imported,
      id: `${DATE}-goal-piano`,
      uid: "goal-piano",
      recurring: true,
      title: "Piano",
      start: `${DATE}T23:30:00Z`,
      end: `${DATE}T23:50:00Z`,
    };
    const resolved = resolveDayConflicts(
      [imported, mobile],
      nightOwl,
      DATE,
      new Array(48).fill(0.5),
    );
    const piano = resolved.blocks.find((b) => b.uid === "goal-piano");
    // Either moved clear of the call or dropped for the day — never left
    // sitting inside minutes the calendar already owns.
    if (piano) {
      expect(overlaps(spanOf(piano), [23 * 60, 24 * 60])).toBe(false);
    }
    // ...and the imported block itself is untouched, as always.
    const call = resolved.blocks.find((b) => b.uid === "extcal-x");
    expect(call?.start).toBe(imported.start);
    expect(call?.end).toBe(imported.end);
  });

  it("reports nothing on a day with nothing to report", () => {
    const plan = expandSchedule(schedule, withGoals, DATE, undefined, []);
    // Empty, not absent: the pass ran and found nothing, which is a different
    // statement from a plan built before the pass existed.
    expect(plan.conflicts).toEqual([]);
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

describe("merged pairs fold into one anchor", () => {
  // The user answered "these are the same event". Suppressing the question
  // without folding leaves the day showing two blocks after they said there was
  // one — the answer would change nothing they can see, which is the opposite
  // of what they were told would happen.
  const twoBridges = (): ExternalEvent[] => [
    {
      id: "a",
      sourceId: "work",
      uid: "abc@corp",
      title: "Sprint review",
      start: "2026-07-20T14:00:00.000Z",
      end: "2026-07-20T15:00:00.000Z",
      date: "2026-07-20",
      allDay: false,
    },
    {
      id: "b",
      sourceId: "personal",
      // A bridge rewrote the UID, so foreign-uid reconciliation cannot see it.
      uid: "xyz@bridge",
      title: "Sprint review",
      start: "2026-07-20T14:00:00.000Z",
      end: "2026-07-20T15:00:00.000Z",
      date: "2026-07-20",
      allDay: false,
    },
  ];

  const names = new Map([
    ["work", "Work"],
    ["personal", "Personal"],
  ]);

  it("stays two anchors until the user says otherwise", () => {
    const { overrides } = externalEventAnchors(twoBridges(), {
      sourceNames: names,
    });
    expect(overrides).toHaveLength(2);
  });

  it("folds to one anchor carrying BOTH calendars once merged", () => {
    const events = twoBridges();
    const uids = events.map((e) => externalEventUid(e)).sort();
    const key = planConflictId("suspected_duplicate", uids);

    const { overrides } = externalEventAnchors(events, {
      sourceNames: names,
      mergedPairs: new Set([key]),
    });

    expect(overrides).toHaveLength(1);
    const sources = overrides[0]?.patch?.origin?.sources ?? [];
    expect(sources.map((s) => s.name).sort()).toEqual(["Personal", "Work"]);
    // The surviving uid is deterministic, so the exclude overrides written
    // against it keep matching tomorrow.
    expect(overrides[0]?.uid).toBe(uids[0]);
  });

  /** Two occurrences that genuinely differ in time — the case the old guard
   *  could not see, because both its events were 14:00–15:00. */
  const disagreeing = (): ExternalEvent[] => [
    {
      id: "a",
      sourceId: "work",
      uid: "abc@corp",
      title: "Sprint review",
      start: "2026-07-20T10:00:00.000Z",
      end: "2026-07-20T11:00:00.000Z",
      date: "2026-07-20",
      allDay: false,
    },
    {
      id: "b",
      sourceId: "personal",
      uid: "xyz@bridge",
      title: "Sprint review",
      start: "2026-07-20T10:30:00.000Z",
      end: "2026-07-20T11:30:00.000Z",
      date: "2026-07-20",
      allDay: false,
    },
  ];

  it("spans the UNION when the two calendars disagree — no busy minute lost", () => {
    const events = disagreeing();
    const uids = events.map((e) => externalEventUid(e)).sort();
    const { overrides } = externalEventAnchors(events, {
      sourceNames: names,
      mergedPairs: new Set([planConflictId("suspected_duplicate", uids)]),
    });
    expect(overrides).toHaveLength(1);
    // 10:00 → 11:30, not 10:00 → 11:00. Taking the first member's span would
    // show, and notify, a meeting the other calendar says runs half an hour
    // longer — Pendi shrinking an imported event.
    expect(overrides[0]?.patch?.startLocal).toBe("10:00");
    expect(overrides[0]?.patch?.durationMin).toBe(90);
  });

  it("does NOT fold occurrences that do not overlap today", () => {
    // The decision is permanent and not date-scoped. On a day where the two
    // series land hours apart they are different sittings, and folding would
    // silently delete a real commitment.
    const apart = disagreeing();
    apart[1] = {
      ...(apart[1] as ExternalEvent),
      start: "2026-07-20T15:00:00.000Z",
      end: "2026-07-20T16:00:00.000Z",
    };
    const uids = apart.map((e) => externalEventUid(e)).sort();
    const { overrides } = externalEventAnchors(apart, {
      sourceNames: names,
      mergedPairs: new Set([planConflictId("suspected_duplicate", uids)]),
    });
    expect(overrides).toHaveLength(2);
    expect(overrides.map((o) => o.patch?.startLocal).sort()).toEqual([
      "10:00",
      "15:00",
    ]);
  });

  it("keeps the meeting's real time — a fold is not a reschedule", () => {
    const events = twoBridges();
    const uids = events.map((e) => externalEventUid(e)).sort();
    const before = externalEventAnchors(events, {
      sourceNames: names,
    }).overrides.map((o) => [o.patch?.startLocal, o.patch?.durationMin]);
    const { overrides } = externalEventAnchors(events, {
      sourceNames: names,
      mergedPairs: new Set([planConflictId("suspected_duplicate", uids)]),
    });
    expect([
      overrides[0]?.patch?.startLocal,
      overrides[0]?.patch?.durationMin,
    ]).toEqual(before[0]);
  });

  it("ignores a merged key that names a pair not on this day", () => {
    const { overrides } = externalEventAnchors(twoBridges(), {
      sourceNames: names,
      mergedPairs: new Set([
        planConflictId("suspected_duplicate", ["extcal-zzz", "extcal-yyy"]),
      ]),
    });
    expect(overrides).toHaveLength(2);
  });
});

describe("a full-day import is not zero minutes", () => {
  // `isoAt` folds 1440 to "00:00", so a block starting at midnight and running
  // the whole day would render start === end and `durationMin` would read the
  // wrap as ZERO — the balance counts nothing, the conflict pass skips it, the
  // busy map is empty, and the placer treats a completely booked day as free.
  it("keeps a 00:00 full-day block measurable", () => {
    const { overrides } = externalEventAnchors([
      {
        id: "fd",
        sourceId: "work",
        uid: "offsite@corp",
        title: "Offsite",
        start: "2026-08-03T00:00:00.000Z",
        end: "2026-08-05T18:00:00.000Z",
        date: "2026-08-03",
        allDay: false,
      },
    ]);
    expect(overrides).toHaveLength(1);
    expect(overrides[0]?.patch?.startLocal).toBe("00:00");
    expect(overrides[0]?.patch?.durationMin).toBe(1440);
  });
});
