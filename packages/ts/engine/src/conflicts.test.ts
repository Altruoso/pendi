import { describe, it, expect } from "vitest";
import type { PlanBlock } from "@pendi/types";
import { isValidConflictSpan, planConflictId } from "@pendi/types";
import { detectPlanConflicts, titlesLookAlike } from "./conflicts.js";
import { isExternalEventUid } from "./schedule.js";

const DATE = "2026-06-09";

/** The waking frame of a 07:00 riser — the one every case below uses, so a
 *  past-midnight block unfolds past 1440 instead of wrapping to the morning. */
const unfold = (m: number): number => (m < 420 ? m + 1440 : m);

const at = (hhmm: string) => `${DATE}T${hhmm}:00Z`;

let seq = 0;
const block = (over: Partial<PlanBlock> & { uid: string }): PlanBlock => ({
  id: `${DATE}-${over.uid}-${seq++}`,
  recurring: false,
  title: "Something",
  start: at("10:00"),
  end: at("11:00"),
  kind: "personal",
  energy: "medium",
  recommendation: "",
  activityType: "other",
  energyRequirement: 0.3,
  expectedEnergyDelta: 0,
  value: 0.5,
  ...over,
});

/** An imported block, with the provenance the duplicate check needs. */
const imported = (
  uid: string,
  sourceId: string,
  over: Partial<PlanBlock> = {},
): PlanBlock =>
  block({
    uid: `extcal-${uid}`,
    origin: { sources: [{ id: sourceId, name: sourceId }] },
    ...over,
  });

const detect = (blocks: PlanBlock[], pinned: string[] = []) =>
  detectPlanConflicts(blocks, {
    unfold,
    pinnedUids: new Set(pinned),
    isExternal: isExternalEventUid,
  });

describe("double_booked", () => {
  it("flags two immovable blocks on genuinely shared minutes", () => {
    const conflicts = detect([
      block({ uid: "commit-work-0-0", kind: "work", recurring: true }),
      block({ uid: "extcal-dentist", start: at("10:30"), end: at("11:30") }),
    ]);
    expect(conflicts).toHaveLength(1);
    const [c] = conflicts;
    expect(c.kind).toBe("double_booked");
    expect(c.blockUids).toEqual(["commit-work-0-0", "extcal-dentist"]);
    expect(c.id).toBe(
      planConflictId("double_booked", ["commit-work-0-0", "extcal-dentist"]),
    );
    // 10:30 → 11:00, in the waking frame.
    expect(c.overlapStartMin).toBe(630);
    expect(c.overlapEndMin).toBe(660);
  });

  it("says nothing about a mobile block sitting under a meeting", () => {
    // A recurring, unpinned, non-work block is one Pendi owns — `resolve-day`
    // is free to move it, so there is no decision to hand the user.
    expect(
      detect([
        block({ uid: "extcal-standup", start: at("09:00"), end: at("10:00") }),
        block({
          uid: "goal-piano",
          recurring: true,
          start: at("09:15"),
          end: at("09:45"),
        }),
      ]),
    ).toEqual([]);
  });

  it("says nothing about a session nested in the commitment it declares", () => {
    expect(
      detect([
        block({
          uid: "commit-work-0-0",
          kind: "work",
          recurring: true,
          start: at("09:00"),
          end: at("17:00"),
        }),
        block({
          uid: "project-p1-s1",
          parentUid: "commit-work-0-0",
          start: at("10:00"),
          end: at("11:00"),
        }),
      ]),
    ).toEqual([]);
  });

  it("says nothing about a session merely enclosed by one, parentUid or not", () => {
    // `parentUid` is a hint the placer cannot always supply (a commitment split
    // around lunch encloses nothing), so containment is also read off the times.
    expect(
      detect([
        block({
          uid: "commit-work-0-0",
          kind: "work",
          recurring: true,
          start: at("09:00"),
          end: at("17:00"),
        }),
        block({ uid: "project-p1-s1", start: at("10:00"), end: at("11:00") }),
      ]),
    ).toEqual([]);
  });

  it("still flags two immovable blocks that share a span exactly", () => {
    // Identical spans are not container-and-contents. Two meetings booked for
    // the same hour is the clearest double-booking there is.
    const conflicts = detect([
      block({ uid: "extcal-a", start: at("14:00"), end: at("15:00") }),
      block({ uid: "extcal-b", start: at("14:00"), end: at("15:00") }),
    ]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].kind).toBe("double_booked");
  });

  it("says nothing about blocks that only touch at a boundary", () => {
    expect(
      detect([
        block({ uid: "extcal-a", start: at("09:00"), end: at("10:00") }),
        block({ uid: "extcal-b", start: at("10:00"), end: at("11:00") }),
      ]),
    ).toEqual([]);
  });

  it("says nothing about a zero-length block", () => {
    expect(
      detect([
        block({ uid: "extcal-a", start: at("09:00"), end: at("11:00") }),
        block({ uid: "extcal-b", start: at("10:00"), end: at("10:00") }),
      ]),
    ).toEqual([]);
  });

  it("ignores a block with no uid — a conflict id has to point somewhere", () => {
    expect(
      detect([
        block({ uid: "extcal-a", start: at("09:00"), end: at("11:00") }),
        block({ uid: "", start: at("09:30"), end: at("10:30") }),
      ]),
    ).toEqual([]);
  });

  it("counts a user-pinned block as immovable", () => {
    const blocks = [
      block({ uid: "extcal-a", start: at("09:00"), end: at("11:00") }),
      block({
        uid: "goal-piano",
        recurring: true,
        start: at("10:30"),
        end: at("11:30"),
      }),
    ];
    expect(detect(blocks)).toEqual([]);
    expect(detect(blocks, ["goal-piano"])).toHaveLength(1);
  });

  it("reports a past-midnight overlap in the unfolded frame", () => {
    // THE case folding back to clock minutes cannot express: [1425, 1470] folds
    // to a start of 1425 and an end of 30, a range ending before it begins.
    const conflicts = detect([
      block({ uid: "extcal-late", start: at("23:00"), end: at("00:30") }),
      block({ uid: "extcal-later", start: at("23:45"), end: at("01:00") }),
    ]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].overlapStartMin).toBe(1425);
    expect(conflicts[0].overlapEndMin).toBe(1470);
    expect(isValidConflictSpan(conflicts[0])).toBe(true);
  });

  it("orders findings by when they start", () => {
    const conflicts = detect([
      block({ uid: "extcal-pm-a", start: at("15:00"), end: at("16:00") }),
      block({ uid: "extcal-pm-b", start: at("15:30"), end: at("16:30") }),
      block({ uid: "extcal-am-a", start: at("09:00"), end: at("10:00") }),
      block({ uid: "extcal-am-b", start: at("09:30"), end: at("10:30") }),
    ]);
    expect(conflicts.map((c) => c.overlapStartMin)).toEqual([570, 930]);
  });
});

describe("suspected_duplicate", () => {
  const sameHour = { start: at("14:00"), end: at("15:00") };

  it("flags the same meeting arriving from two calendars under two uids", () => {
    const conflicts = detect([
      imported("a", "src-1", { title: "Weekly design review", ...sameHour }),
      imported("b", "src-2", { title: "weekly design review", ...sameHour }),
    ]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].kind).toBe("suspected_duplicate");
    expect(conflicts[0].blockUids).toEqual(["extcal-a", "extcal-b"]);
  });

  it("asks once, not twice — it does not also report the pair as double-booked", () => {
    // Both are imported and immovable, so the double-booking rule matches too.
    // One pair, one question: answering "are these the same meeting?" settles it.
    const conflicts = detect([
      imported("a", "src-1", { title: "Weekly design review", ...sameHour }),
      imported("b", "src-2", { title: "Weekly design review", ...sameHour }),
    ]);
    expect(conflicts.map((c) => c.kind)).toEqual(["suspected_duplicate"]);
  });

  it("does not second-guess one calendar's own two rows", () => {
    const conflicts = detect([
      imported("a", "src-1", { title: "Weekly design review", ...sameHour }),
      imported("b", "src-1", { title: "Weekly design review", ...sameHour }),
    ]);
    expect(conflicts.map((c) => c.kind)).toEqual(["double_booked"]);
  });

  it("leaves differently-named meetings alone", () => {
    const conflicts = detect([
      imported("a", "src-1", { title: "Design review", ...sameHour }),
      imported("b", "src-2", { title: "Design sync", ...sameHour }),
    ]);
    expect(conflicts.map((c) => c.kind)).toEqual(["double_booked"]);
  });

  it("leaves alike-but-barely-overlapping meetings alone", () => {
    const conflicts = detect([
      imported("a", "src-1", {
        title: "Weekly design review",
        start: at("14:00"),
        end: at("15:00"),
      }),
      imported("b", "src-2", {
        title: "Weekly design review",
        start: at("14:55"),
        end: at("16:00"),
      }),
    ]);
    expect(conflicts.map((c) => c.kind)).toEqual(["double_booked"]);
  });

  it("stays quiet when a block carries no provenance to compare", () => {
    const conflicts = detect([
      block({ uid: "extcal-a", title: "Weekly design review", ...sameHour }),
      block({ uid: "extcal-b", title: "Weekly design review", ...sameHour }),
    ]);
    expect(conflicts.map((c) => c.kind)).toEqual(["double_booked"]);
  });

  it("never looks at Pendi's own blocks", () => {
    const conflicts = detectPlanConflicts(
      [
        imported("a", "src-1", { title: "Weekly design review", ...sameHour }),
        imported("b", "src-2", { title: "Weekly design review", ...sameHour }),
      ],
      { unfold },
    );
    // With no `isExternal` predicate nothing counts as imported at all.
    expect(conflicts.map((c) => c.kind)).toEqual(["double_booked"]);
  });
});

describe("titlesLookAlike", () => {
  it("ignores case, accents and punctuation", () => {
    expect(titlesLookAlike("Café sync", "CAFE  SYNC!")).toBe(true);
  });

  it("tolerates one extra word in a longer title", () => {
    expect(
      titlesLookAlike("Weekly design review", "Weekly design review sync"),
    ).toBe(true);
  });

  it("refuses a single differing word in a short title", () => {
    expect(titlesLookAlike("Design review", "Design sync")).toBe(false);
    expect(titlesLookAlike("Daily standup", "Standup")).toBe(false);
  });

  it("refuses titles sharing only a filler word", () => {
    expect(titlesLookAlike("in", "in")).toBe(false);
  });

  it("refuses titles that normalize to nothing", () => {
    expect(titlesLookAlike("!!!", "???")).toBe(false);
  });
});

describe("everything it emits is a coherent span", () => {
  it("holds isValidConflictSpan across a messy day", () => {
    const blocks = [
      block({
        uid: "commit-work-0-0",
        kind: "work",
        recurring: true,
        start: at("09:00"),
        end: at("17:00"),
      }),
      block({ uid: "extcal-a", start: at("08:30"), end: at("09:30") }),
      block({ uid: "extcal-b", start: at("16:30"), end: at("18:00") }),
      block({ uid: "extcal-c", start: at("23:30"), end: at("00:45") }),
      block({ uid: "extcal-d", start: at("00:00"), end: at("02:00") }),
      block({
        uid: "goal-piano",
        recurring: true,
        start: at("12:00"),
        end: at("13:00"),
      }),
    ];
    const conflicts = detect(blocks);
    expect(conflicts.length).toBeGreaterThan(0);
    for (const c of conflicts) {
      expect(isValidConflictSpan(c)).toBe(true);
      expect(c.overlapStartMin).toBeGreaterThanOrEqual(0);
      expect(c.overlapEndMin).toBeLessThanOrEqual(2879);
      expect(c.blockUids).toHaveLength(2);
      expect([...c.blockUids].sort()).toEqual(c.blockUids);
      expect(c.id).toBe(planConflictId(c.kind, c.blockUids));
    }
    // Ids are unique — a repeated id would mean one stored decision answering
    // two different clashes.
    expect(new Set(conflicts.map((c) => c.id)).size).toBe(conflicts.length);
  });
});

describe("a settled duplicate must not keep hiding a real double-booking", () => {
  // The duplicate question SUPPRESSES the double-booking for its pair, which is
  // right while it is open — two questions about one observation reads as
  // broken. But once answered `distinct`, the service filters the duplicate
  // away and the double-booking was never emitted, so Pendi goes quiet about two
  // genuinely different meetings on the same minutes. That is new information
  // the user has never been shown.
  const imported = (
    uid: string,
    src: string,
    title: string,
    s: string,
    e: string,
  ) => ({
    id: `d-${uid}`,
    uid,
    title,
    start: `2026-07-20T${s}:00.000Z`,
    end: `2026-07-20T${e}:00.000Z`,
    kind: "personal" as const,
    recurring: false,
    origin: { sources: [{ id: src, name: src }] },
  });

  const pair = () => [
    imported("extcal-aaa", "work", "Sprint review", "10:00", "11:00"),
    imported("extcal-bbb", "personal", "Sprint review", "10:00", "11:00"),
  ];

  const run = (distinctPairs?: ReadonlySet<string>) =>
    detectPlanConflicts(pair() as never, {
      unfold: (m) => m,
      isExternal: (uid) => uid.startsWith("extcal-"),
      ...(distinctPairs ? { distinctPairs } : {}),
    });

  it("asks the duplicate question first, and only that one", () => {
    const found = run();
    expect(found.map((c) => c.kind)).toEqual(["suspected_duplicate"]);
  });

  it("reports the double-booking once the duplicate is answered `distinct`", () => {
    const key = planConflictId("suspected_duplicate", [
      "extcal-aaa",
      "extcal-bbb",
    ]);
    const found = run(new Set([key]));
    // The settled question is gone AND the real clash is now visible — the
    // whole point. Before this, both were silent.
    expect(found.map((c) => c.kind)).toEqual(["double_booked"]);
  });
});
