import { describe, it, expect } from "vitest";
import type {
  OnboardingProfile,
  Pursuit,
  PursuitLogEntry,
  Commitment,
  DayBalance,
} from "@pendi/types";
import { Pursuit as PursuitSchema } from "@pendi/types";
import {
  applyProgressLog,
  applyProgressLogWithMedia,
  kindForNatures,
  buildBaseSchedule,
  classifyGameHeuristic,
  composeFinishPush,
  expandSchedule,
  goalDistanceOf,
  inCompletionCooldown,
  needMinFor,
  paceNeededMinPerWeek,
  projectedFinishDate,
  pursuitCurrentFromWatched,
  pursuitFinishTotal,
  pursuitPushUid,
  pursuitRemainingMin,
  pursuitSuggestUid,
  isComfortGame,
  recentPaceMinPerWeek,
  sortPursuits,
  syncPursuitFromMedia,
  quotaReportFor,
  PURSUIT_TUNING,
  QUOTA_TUNING,
} from "./index.js";

const workCommitment: Commitment = {
  id: "c-work",
  type: "work",
  label: "Work",
  days: ["MO", "TU", "WE", "TH", "FR"],
  start: "09:00",
  end: "17:00",
  commuteMin: 0,
};

const profile: OnboardingProfile = {
  name: "Sam",
  age: 30,
  sex: "female",
  wake: "07:00",
  sleep: "23:00",
  amenities: [],
  commitments: [workCommitment],
  goals: [],
  location: { label: "Berlin" },
  essentials: {},
};

const rdr2 = (over: Partial<Pursuit> = {}): Pursuit => ({
  id: "p1",
  title: "Red Dead Redemption 2",
  kind: "finish-game",
  nature: ["personal", "leisure"],
  progress: { unit: "hours", current: 40, total: 50 },
  status: "active",
  log: [],
  createdAt: "2026-06-01T10:00:00Z",
  ...over,
});

const entry = (
  delta: number,
  at = "2026-06-10T20:00:00Z",
): PursuitLogEntry => ({
  at,
  delta,
  source: "user",
});

// A Monday, so the work commitment occurs.
const DATE = "2026-06-08";

describe("goal distance & remaining effort", () => {
  it("d_t is proportional distance, clamped to [0,1]", () => {
    expect(goalDistanceOf(rdr2())).toBeCloseTo(0.2);
    expect(
      goalDistanceOf(
        rdr2({ progress: { unit: "hours", current: 0, total: 50 } }),
      ),
    ).toBe(1);
    expect(
      goalDistanceOf(
        rdr2({ progress: { unit: "hours", current: 60, total: 50 } }),
      ),
    ).toBe(0);
    expect(
      goalDistanceOf(rdr2({ progress: { unit: "hours", current: 1 } })),
    ).toBeNull();
  });

  it("remaining minutes use minPerUnit (hours default to 60)", () => {
    expect(pursuitRemainingMin(rdr2())).toBe(600);
    const show = rdr2({
      kind: "finish-show",
      progress: { unit: "episodes", current: 20, total: 24, minPerUnit: 24 },
    });
    expect(pursuitRemainingMin(show)).toBe(96);
    const vague = rdr2({
      progress: { unit: "sessions", current: 2, total: 10 },
    });
    expect(pursuitRemainingMin(vague)).toBeNull();
  });

  it("pace: needed follows the target date, observed follows the log", () => {
    const p = rdr2({
      targetDate: "2026-06-22", // 14 days out → 600 min / 2 weeks
      log: [entry(2, "2026-06-03T20:00:00Z"), entry(2, "2026-06-06T20:00:00Z")],
    });
    expect(paceNeededMinPerWeek(p, DATE)).toBe(300);
    expect(recentPaceMinPerWeek(p, DATE)).toBe(120); // 4h in 14d → 2h/wk
    expect(projectedFinishDate(p, DATE)).toBe("2026-07-13"); // 600/120 → 5 wks
    expect(projectedFinishDate(rdr2(), DATE)).toBeNull(); // no logs → no pace
  });
});

const show = (over: Partial<Pursuit> = {}): Pursuit => ({
  id: "s1",
  title: "Frieren",
  kind: "finish-show",
  nature: ["personal", "leisure"],
  progress: { unit: "episodes", current: 20, total: 28, minPerUnit: 24 },
  status: "active",
  log: [],
  createdAt: "2026-06-01T10:00:00Z",
  ...over,
});

describe("applyProgressLog", () => {
  it("structural units (episodes…) clamp to the total and auto-complete", () => {
    const done = applyProgressLog(show(), entry(15));
    expect(done.progress.current).toBe(28);
    expect(done.status).toBe("done");
    expect(done.completedAt).toBe("2026-06-10T20:00:00Z");
  });

  it("negative corrections re-open a structurally-done pursuit", () => {
    const done = applyProgressLog(show(), entry(10));
    expect(done.status).toBe("done");
    const reopened = applyProgressLog(done, entry(-3, "2026-06-11T09:00:00Z"));
    expect(reopened.progress.current).toBe(25);
    expect(reopened.status).toBe("active");
    expect(reopened.completedAt).toBeUndefined();
  });

  it("growth never reopens a pursuit closed early", () => {
    // Closed at 20 with no finish line (an open-run show, or a shelved-done
    // choice): logging MORE of it is not a correction and must not quietly
    // reactivate the card.
    const closedEarly = show({
      status: "done",
      completedAt: "2026-06-09T21:00:00Z",
      progress: { unit: "episodes", current: 20, minPerUnit: 24 },
    });
    const next = applyProgressLog(closedEarly, entry(1));
    expect(next.progress.current).toBe(21);
    expect(next.status).toBe("done");
    expect(next.completedAt).toBe("2026-06-09T21:00:00Z");
  });

  it("hours are an ESTIMATE: no clamp, no auto-complete — finishing a game is explicit", () => {
    // 40/50h + 15h → 55h logged, still active (HLTB said ~50; runs differ).
    const over = applyProgressLog(rdr2(), entry(15));
    expect(over.progress.current).toBe(55);
    expect(over.status).toBe("active");
    expect(over.completedAt).toBeUndefined();
    // And a manually-finished hours pursuit is NOT reopened by a correction.
    const manual = rdr2({
      status: "done",
      completedAt: "2026-06-09T21:00:00Z",
      progress: { unit: "hours", current: 55, total: 50 },
    });
    const corrected = applyProgressLog(manual, entry(-2));
    expect(corrected.status).toBe("done");
    expect(corrected.completedAt).toBe("2026-06-09T21:00:00Z");
  });

  it("never drops below zero and caps the stored log tail", () => {
    let p = rdr2({ progress: { unit: "hours", current: 1, total: 50 } });
    p = applyProgressLog(p, entry(-5));
    expect(p.progress.current).toBe(0);
    for (let i = 0; i < PURSUIT_TUNING.logCap + 20; i++) {
      p = applyProgressLog(
        p,
        entry(0.1, `2026-06-10T20:${String(i % 60).padStart(2, "0")}:00Z`),
      );
    }
    expect(p.log.length).toBe(PURSUIT_TUNING.logCap);
  });
});

describe("pursuitCurrentFromWatched", () => {
  const AT = "2026-06-10T20:00:00Z";
  const open = (over: Partial<Pursuit> = {}): Pursuit =>
    show({
      progress: { unit: "episodes", current: 3, minPerUnit: 24 },
      mediaId: "m1",
      ...over,
    });

  it("aims the finish line at a finished run's count and completes there", () => {
    const done = pursuitCurrentFromWatched(open(), 12, AT, {
      episodes: 12,
      releaseStatus: "finished",
    });
    expect(done?.progress.total).toBe(12);
    expect(done?.status).toBe("done");
    expect(done?.completedAt).toBe(AT);
  });

  it("keeps the finish line open while the run is still airing", () => {
    // Catching up to everything listed so far is not finishing the show.
    const caughtUp = pursuitCurrentFromWatched(open(), 12, AT, {
      episodes: 12,
      releaseStatus: "ongoing",
    });
    expect(caughtUp?.progress.total).toBeUndefined();
    expect(caughtUp?.progress.current).toBe(12);
    expect(caughtUp?.status).toBe("active");
    expect(caughtUp?.completedAt).toBeUndefined();
  });

  it("a status-less count keeps its long-standing auto-complete", () => {
    const done = pursuitCurrentFromWatched(open(), 12, AT, { episodes: 12 });
    expect(done?.progress.total).toBe(12);
    expect(done?.status).toBe("done");
  });

  it("still honors a user-set total regardless of run status", () => {
    // A catch-up target the user chose IS a finish line; reaching it counts.
    const target = open({
      progress: { unit: "episodes", current: 3, total: 12, minPerUnit: 24 },
    });
    const done = pursuitCurrentFromWatched(target, 12, AT, {
      episodes: 24,
      releaseStatus: "ongoing",
    });
    expect(done?.status).toBe("done");
  });

  it("a stored total mirroring an open run's count is machine-aimed: caught up, not done", () => {
    // Legacy promote wrote total = the cour count before the run status
    // existed. Catching up to it must not complete the pursuit, and the
    // stored total survives untouched (it may be a target the user set).
    const legacy = open({
      progress: { unit: "episodes", current: 3, total: 12, minPerUnit: 24 },
    });
    const caughtUp = pursuitCurrentFromWatched(legacy, 12, AT, {
      episodes: 12,
      releaseStatus: "ongoing",
    });
    expect(caughtUp?.progress.current).toBe(12);
    expect(caughtUp?.progress.total).toBe(12);
    expect(caughtUp?.status).toBe("active");
    expect(caughtUp?.completedAt).toBeUndefined();
  });
});

describe("pursuitFinishTotal", () => {
  const p = (total?: number) =>
    show({ progress: { unit: "episodes", current: 3, total, minPerUnit: 24 } });

  it("stands aside only for an open-run total equal to the listed count", () => {
    const openRun = { episodes: 12, releaseStatus: "ongoing" as const };
    expect(pursuitFinishTotal(p(12), openRun)).toBeUndefined();
    expect(pursuitFinishTotal(p(20), openRun)).toBe(20); // user's own target
    expect(
      pursuitFinishTotal(p(12), { episodes: 12, releaseStatus: "finished" }),
    ).toBe(12);
    expect(pursuitFinishTotal(p(12), undefined)).toBe(12); // unlinked/legacy
    expect(pursuitFinishTotal(p(undefined), openRun)).toBeUndefined();
  });
});

describe("applyProgressLogWithMedia", () => {
  const AT = "2026-06-10T20:00:00Z";

  it("logs against the honest finish line and restores the stored total", () => {
    const legacy = show({
      mediaId: "m1",
      progress: { unit: "episodes", current: 11, total: 12, minPerUnit: 24 },
    });
    const next = applyProgressLogWithMedia(legacy, entry(1, AT), {
      episodes: 12,
      releaseStatus: "ongoing",
    });
    expect(next.progress.current).toBe(12);
    expect(next.progress.total).toBe(12); // restored, never silently dropped
    expect(next.status).toBe("active");
    expect(next.completedAt).toBeUndefined();
  });

  it("behaves exactly like applyProgressLog when the total is honest", () => {
    const settled = show({
      progress: { unit: "episodes", current: 27, total: 28, minPerUnit: 24 },
    });
    const next = applyProgressLogWithMedia(settled, entry(1, AT), {
      episodes: 28,
      releaseStatus: "finished",
    });
    expect(next.status).toBe("done");
    expect(next.completedAt).toBe(AT);
  });
});

describe("syncPursuitFromMedia", () => {
  const AT = "2026-06-10T20:00:00Z";
  const mediaRow = (over: {
    watched?: number[];
    completedAt?: string;
    episodes?: number;
  }) => ({
    watchedEpisodes: over.watched ?? [],
    completedAt: over.completedAt,
    meta: over.episodes ? { episodes: over.episodes } : undefined,
  });

  it("closes the linked pursuit when the title was completed with no new marks", () => {
    // Explicit "mark as completed" moves no episode count (delta 0), yet the
    // pursuit must not stay stranded as an active card.
    const p = show({
      mediaId: "m1",
      progress: { unit: "episodes", current: 5, minPerUnit: 24 },
    });
    const closed = syncPursuitFromMedia(
      p,
      mediaRow({
        watched: [1, 2, 3, 4, 5],
        completedAt: "2026-06-09T00:00:00Z",
        episodes: 12,
      }),
      AT,
    );
    expect(closed?.status).toBe("done");
    expect(closed?.completedAt).toBe("2026-06-09T00:00:00Z");
  });

  it("credits deltas as before, and answers null when nothing changed", () => {
    const p = show({
      mediaId: "m1",
      progress: { unit: "episodes", current: 5, minPerUnit: 24 },
    });
    const synced = syncPursuitFromMedia(
      p,
      mediaRow({ watched: [1, 2, 3, 4, 5, 6] }),
      AT,
    );
    expect(synced?.progress.current).toBe(6);
    expect(
      syncPursuitFromMedia(p, mediaRow({ watched: [1, 2, 3, 4, 5] }), AT),
    ).toBeNull();
  });

  it("an explicit reopen reactivates the linked done pursuit — and only then", () => {
    const done = show({
      mediaId: "m1",
      status: "done",
      completedAt: "2026-06-09T00:00:00Z",
      progress: { unit: "episodes", current: 5, minPerUnit: 24 },
    });
    const row = mediaRow({ watched: [1, 2, 3, 4, 5], episodes: 12 });
    const reopened = syncPursuitFromMedia(done, row, AT, {
      explicitReopen: true,
    });
    expect(reopened?.status).toBe("active");
    expect(reopened?.completedAt).toBeUndefined();
    // Without the caller's word, a done pursuit beside an un-completed row is
    // legitimate (a reached catch-up target) — never inferred, never undone.
    expect(syncPursuitFromMedia(done, row, AT)).toBeNull();
  });
});

describe("comfort games", () => {
  it("flags a game played well past its estimate without finishing", () => {
    // 200h into a ~120h game: a place to return to, not a road to an ending.
    const eldenRing = rdr2({
      title: "Elden Ring",
      progress: { unit: "hours", current: 200, total: 120 },
    });
    expect(isComfortGame(eldenRing)).toBe(true);
    // Under the ratio, or finished, or not a game → not a comfort game.
    expect(isComfortGame(rdr2())).toBe(false);
    expect(isComfortGame(rdr2({ status: "done" }))).toBe(false);
    expect(
      isComfortGame(
        show({ progress: { unit: "episodes", current: 60, total: 28 } }),
      ),
    ).toBe(false);
  });

  it("never earns the evening suggestion (its clamped d_t of 0 would top the list)", () => {
    const comfort = rdr2({
      title: "Elden Ring",
      progress: { unit: "hours", current: 200, total: 120 },
    });
    const plan = expandSchedule(
      buildBaseSchedule(profile),
      profile,
      DATE,
      undefined,
      [],
      { pursuits: [comfort] },
    );
    expect(
      plan.blocks.find((b) => b.uid.startsWith("pursuit-")),
    ).toBeUndefined();
  });
});

describe("completion cooldown", () => {
  it("holds for cooldownDays after a finish, then lifts", () => {
    const done = rdr2({ status: "done", completedAt: "2026-06-08T22:00:00Z" });
    expect(inCompletionCooldown([done], "2026-06-08")).toBe(true);
    expect(inCompletionCooldown([done], "2026-06-10")).toBe(true);
    expect(inCompletionCooldown([done], "2026-06-11")).toBe(false);
    expect(inCompletionCooldown([rdr2()], "2026-06-08")).toBe(false);
  });
});

describe("classifyGameHeuristic — the amenity/pursuit/either trichotomy", () => {
  it("flags open-ended setups as amenities, defers on stories", () => {
    expect(classifyGameHeuristic("Gran Turismo 7").disposition).toBe("amenity");
    expect(classifyGameHeuristic("Beat Saber").tags).toContain("cardio");
    expect(classifyGameHeuristic("Fortnite").disposition).toBe("amenity");
    // Narrative games are never auto-declared pursuits — the LLM/user decides.
    expect(classifyGameHeuristic("Hollow Knight: Silksong").disposition).toBe(
      "either",
    );
  });

  // An amenity is a RESOURCE the day draws on — it serves a recurring role.
  // The tags name that role, so the AI can link it to the right practice.
  it("Beat Saber is an amenity that serves cardio", () => {
    const r = classifyGameHeuristic("Beat Saber");
    expect(r.disposition).toBe("amenity");
    expect(r.tags).toContain("cardio");
  });

  it("Minecraft is an amenity that serves a creative sandbox", () => {
    const r = classifyGameHeuristic("Minecraft");
    expect(r.disposition).toBe("amenity");
    expect(r.tags).toContain("sandbox");
  });

  // The heuristic NEVER declares a game a pursuit on its own: anything without
  // a role hint is `either` — a genuine question mark the user must resolve
  // (Elden Ring is a pursuit for one player, a comfort-loop for another; a
  // finite platformer like Astro Bot could still be a replay/speedrun amenity).
  it("Elden Ring is `either` — personal, the user decides", () => {
    expect(classifyGameHeuristic("Elden Ring").disposition).toBe("either");
  });

  it("Astro Bot is `either`, never auto-filed as an amenity", () => {
    expect(classifyGameHeuristic("Astro Bot").disposition).toBe("either");
  });
});

describe("quotas", () => {
  it("sleep target prefers the quota over the age band", () => {
    expect(needMinFor(profile)).toBe(480);
    expect(
      needMinFor({ ...profile, quotas: { sleepMin: 540, weekAnchor: "MO" } }),
    ).toBe(540);
  });

  it("you-time is solo time: free + personal − meals − social, with tone-bearing states", () => {
    const social: OnboardingProfile = {
      ...profile,
      goals: [
        {
          label: "coffee with friends",
          category: "social",
          cadencePerWeek: 7,
          durationMin: 60,
          preferredWindow: "evening",
          commuteMin: 0,
        },
      ],
    };
    const plan = expandSchedule(buildBaseSchedule(social), social, DATE);
    expect(plan.quota).toBeDefined();
    const q = plan.quota!;
    expect(q.sleep.targetMin).toBe(480);
    const durOf = (b: { start: string; end: string }) =>
      (Date.parse(b.end) - Date.parse(b.start)) / 60_000;
    const mealMin = plan.blocks
      .filter((b) => b.kind === "break")
      .reduce((n, b) => n + durOf(b), 0);
    // Social is its own category — carved OUT of you-time, reported beside it.
    expect(plan.balance!.connectionMin).toBeGreaterThanOrEqual(60);
    expect(q.social.plannedMin).toBe(plan.balance!.connectionMin);
    expect(q.social.targetMin).toBe(60); // suggested default, 1h
    expect(q.social.state).toBe("ok");
    expect(q.youTime.plannedMin).toBe(
      Math.max(
        0,
        plan.balance!.freeMin +
          plan.balance!.personalMin -
          mealMin -
          plan.balance!.connectionMin!,
      ),
    );
    // Obligations always get a ceiling: suggested from the day's arithmetic
    // (waking 16h − you-time 3.5h − maintenance 3h = 9.5h) until the user
    // sets their own, which is canonical.
    expect(q.obligated).toBeDefined();
    expect(q.obligated!.maxMin).toBe(570);
    expect(q.obligated!.state).toBe("ok"); // 8h work fits under 9.5h
    expect(q.obligated!.loaded).toBe(true); // a loaded day, per THEIR schedule
    // A day with nothing obligated is a free day — defined by the user's
    // own commitments, never the calendar (a Sunday means nothing here).
    const free = expandSchedule(
      buildBaseSchedule(social),
      social,
      "2026-06-07",
    );
    expect(free.quota!.obligated!.loaded).toBe(false);
    const withCeiling = expandSchedule(
      buildBaseSchedule(profile),
      { ...profile, quotas: { obligatedMaxMin: 360, weekAnchor: "MO" } },
      DATE,
    );
    expect(withCeiling.quota!.obligated!.maxMin).toBe(360); // the user's wins
    expect(withCeiling.quota!.obligated!.state).toBe("over"); // 8h work > 6h ceiling
  });

  it("quota notes only appear once the user set quotas — and never for high you-time", () => {
    const silent = expandSchedule(buildBaseSchedule(profile), profile, DATE);
    expect(silent.conflictNotes.join(" ")).not.toMatch(
      /you-time|sleep target|ceiling/,
    );
    const sunday = "2026-06-07"; // no work — you-time will be high, still no note
    const vocal = expandSchedule(
      buildBaseSchedule(profile),
      { ...profile, quotas: { youTimeMin: 240, weekAnchor: "MO" } },
      sunday,
    );
    expect(vocal.quota!.youTime.state).toBe("high");
    expect(vocal.conflictNotes.join(" ")).not.toMatch(/you-time/);
  });
});

describe("suggested pursuit session", () => {
  const near = rdr2({ progress: { unit: "hours", current: 45, total: 50 } });

  it("places one evening session for a near-finish pursuit", () => {
    const plan = expandSchedule(
      buildBaseSchedule(profile),
      profile,
      DATE,
      undefined,
      [],
      {
        pursuits: [near],
      },
    );
    const block = plan.blocks.find((b) => b.uid === pursuitSuggestUid(near.id));
    expect(block).toBeDefined();
    expect(block!.activityType).toBe("leisure");
    expect(block!.category).toBe("play");
    // Evening placement: after 55% of the waking day (07:00 + ~8.8h ≈ 15:48).
    expect(block!.start.slice(11, 16) >= "15:48").toBe(true);
    expect(block!.recommendation).toMatch(/Only if it sounds fun/);
  });

  it("never places the session before now on the current day (nowMin floor)", () => {
    const plan = expandSchedule(
      buildBaseSchedule(profile),
      profile,
      DATE,
      undefined,
      [],
      { pursuits: [near], nowMin: 20 * 60 }, // it's 20:00 — later than the usual evening start
    );
    const block = plan.blocks.find((b) => b.uid === pursuitSuggestUid(near.id));
    expect(block).toBeDefined();
    expect(block!.start.slice(11, 16) >= "20:00").toBe(true);
  });

  it("a pre-wake nowMin (day not started) applies no floor", () => {
    const plan = expandSchedule(
      buildBaseSchedule(profile),
      profile,
      DATE,
      undefined,
      [],
      { pursuits: [near], nowMin: 5 * 60 }, // 05:00, before the 07:00 wake
    );
    const block = plan.blocks.find((b) => b.uid === pursuitSuggestUid(near.id));
    expect(block).toBeDefined();
    expect(block!.start.slice(11, 16) >= "15:48").toBe(true);
  });

  it("respects the per-day exclude override (dismissal sticks)", () => {
    const plan = expandSchedule(
      buildBaseSchedule(profile),
      profile,
      DATE,
      undefined,
      [
        {
          id: "o1",
          date: DATE,
          uid: pursuitSuggestUid(near.id),
          op: "exclude",
          source: "user",
          createdAt: "2026-06-08T08:00:00Z",
        },
      ],
      { pursuits: [near] },
    );
    expect(
      plan.blocks.find((b) => b.uid === pursuitSuggestUid(near.id)),
    ).toBeUndefined();
  });

  it("stays quiet far from the finish line and during the cooldown", () => {
    const far = rdr2({ progress: { unit: "hours", current: 10, total: 50 } });
    const farPlan = expandSchedule(
      buildBaseSchedule(profile),
      profile,
      DATE,
      undefined,
      [],
      {
        pursuits: [far],
      },
    );
    expect(
      farPlan.blocks.find((b) => b.uid.startsWith("pursuit-")),
    ).toBeUndefined();

    const justDone = rdr2({
      id: "p2",
      status: "done",
      completedAt: "2026-06-07T22:00:00Z",
    });
    const coolPlan = expandSchedule(
      buildBaseSchedule(profile),
      profile,
      DATE,
      undefined,
      [],
      {
        pursuits: [near, justDone],
      },
    );
    expect(
      coolPlan.blocks.find((b) => b.uid.startsWith("pursuit-")),
    ).toBeUndefined();
  });
});

describe("composeFinishPush", () => {
  const hobbies = (): OnboardingProfile => ({
    ...profile,
    goals: [
      {
        label: "guitar",
        category: "practice",
        cadencePerWeek: 7,
        durationMin: 45,
        preferredWindow: "evening",
        commuteMin: 0,
      },
      {
        label: "board games",
        category: "play",
        cadencePerWeek: 7,
        durationMin: 60,
        preferredWindow: "evening",
        commuteMin: 0,
      },
      {
        label: "evening run",
        category: "exercise",
        cadencePerWeek: 7,
        durationMin: 45,
        preferredWindow: "evening",
        commuteMin: 0,
      },
    ],
  });

  it("books a recurring evening block sized to the remaining effort", () => {
    const near = rdr2({ progress: { unit: "hours", current: 44, total: 50 } }); // 6h left
    const base = buildBaseSchedule(profile);
    const push = composeFinishPush(base, profile, near, {
      from: "2026-06-08",
      to: "2026-06-14", // 7 days → 360/7 ≈ 52 min/day
    });
    expect(push.perDayMin).toBeGreaterThanOrEqual(
      PURSUIT_TUNING.pushDailyMinMin,
    );
    expect(push.perDayMin).toBeLessThanOrEqual(PURSUIT_TUNING.pushDailyMaxMin);
    const pushBlocks = push.blocks.filter((b) =>
      b.uid.startsWith(pursuitPushUid(near.id)),
    );
    expect(pushBlocks.length).toBeGreaterThan(0);
    expect(push.days.length).toBe(7);
    expect(push.pausedUids).toEqual([]);
    // Anchors all survive.
    for (const uid of ["wind-down", "break-breakfast", "break-dinner"]) {
      expect(push.blocks.some((b) => b.uid === uid)).toBe(true);
    }
  });

  it("pauses only discretionary leisure — play before read/create, never exercise or anchors", () => {
    const p = hobbies();
    const base = buildBaseSchedule(p);
    const near = rdr2({ progress: { unit: "hours", current: 38, total: 50 } }); // 12h left
    const push = composeFinishPush(
      base,
      p,
      near,
      { from: "2026-06-08", to: "2026-06-14" },
      { dailyMin: 120 },
    );
    if (push.pausedUids.length > 0) {
      expect(push.pausedUids[0]).toBe("goal-board-games"); // play pauses first
    }
    expect(push.pausedUids).not.toContain("goal-evening-run"); // exercise never pauses
    expect(push.blocks.some((b) => b.uid === "goal-evening-run")).toBe(true);
    expect(push.blocks.some((b) => b.uid === "wind-down")).toBe(true);
    // Paused blocks are genuinely absent from the version (they return after it).
    for (const uid of push.pausedUids) {
      expect(push.blocks.some((b) => b.uid === uid)).toBe(false);
    }
  });

  it("clamps the range and the daily minutes to harmonious bounds", () => {
    const near = rdr2({ progress: { unit: "hours", current: 10, total: 50 } }); // 40h left
    const push = composeFinishPush(
      buildBaseSchedule(profile),
      profile,
      near,
      { from: "2026-06-08", to: "2026-09-08" }, // absurd range → capped
      { dailyMin: 240 }, // absurd ask → capped
    );
    expect(push.perDayMin).toBe(PURSUIT_TUNING.pushDailyMaxMin);
    expect(push.days.length).toBeLessThanOrEqual(
      PURSUIT_TUNING.pushMaxRangeDays,
    );
  });
});

describe("eternal pursuits — no finish line, ever", () => {
  const piano = (over: Partial<Pursuit> = {}): Pursuit =>
    rdr2({
      id: "piano",
      title: "Perfect the piano",
      kind: "eternal",
      progress: { unit: "hours", current: 240 },
      ...over,
    });

  it("has no goal distance even when a total sneaks on", () => {
    expect(goalDistanceOf(piano())).toBeNull();
    expect(
      goalDistanceOf(
        piano({ progress: { unit: "hours", current: 9, total: 10 } }),
      ),
    ).toBeNull();
  });

  it("accumulates without clamping or auto-completing", () => {
    const withTotal = piano({
      progress: { unit: "sessions", current: 95, total: 100 },
    });
    const next = applyProgressLog(withTotal, entry(20));
    expect(next.progress.current).toBe(115); // structural clamp skipped
    expect(next.status).toBe("active"); // never flips to done on its own
    expect(next.completedAt).toBeUndefined();
  });

  it("never gets a suggested session block (no distance, no gradient)", () => {
    const plan = expandSchedule(
      buildBaseSchedule(profile),
      profile,
      DATE,
      undefined,
      [],
      { pursuits: [piano()] },
    );
    expect(plan.blocks.some((b) => b.uid?.startsWith("pursuit-"))).toBe(false);
  });

  it("a rusty eternal practice earns a review session; a fresh one does not", () => {
    const planFor = (over: Partial<Pursuit>) =>
      expandSchedule(buildBaseSchedule(profile), profile, DATE, undefined, [], {
        pursuits: [piano(over)],
      });

    // Last practiced ~5 weeks ago → recall has slipped → a review block appears.
    const review = planFor({
      log: [entry(2, "2026-05-01T10:00:00Z")],
    }).blocks.find((b) => b.uid === "practice-piano");
    expect(review).toBeDefined();
    expect(review!.activityType).toBe("focus");
    expect(review!.category).toBe("practice");

    // Practiced steadily into the last few days → still fresh → no nudge.
    const fresh = planFor({
      log: [
        entry(2, "2026-05-29T10:00:00Z"),
        entry(2, "2026-06-01T10:00:00Z"),
        entry(2, "2026-06-04T10:00:00Z"),
        entry(2, "2026-06-07T10:00:00Z"),
      ],
    });
    expect(fresh.blocks.some((b) => b.uid === "practice-piano")).toBe(false);

    // Dismissable like any suggestion — an `exclude` override keeps it away.
    const dismissed = expandSchedule(
      buildBaseSchedule(profile),
      profile,
      DATE,
      undefined,
      [
        {
          id: "ov-1",
          date: DATE,
          uid: "practice-piano",
          op: "exclude",
          source: "user",
          createdAt: "2026-06-08T00:00:00Z",
        },
      ],
      { pursuits: [piano({ log: [entry(2, "2026-05-01T10:00:00Z")] })] },
    );
    expect(dismissed.blocks.some((b) => b.uid === "practice-piano")).toBe(
      false,
    );
  });

  it("a review re-placed on the current day never lands before now", () => {
    const plan = expandSchedule(
      buildBaseSchedule(profile),
      profile,
      DATE,
      undefined,
      [],
      {
        pursuits: [piano({ log: [entry(2, "2026-05-01T10:00:00Z")] })],
        nowMin: 19 * 60 + 40, // 19:40 — the reported repro's clock
      },
    );
    const review = plan.blocks.find((b) => b.uid === "practice-piano");
    expect(review).toBeDefined();
    expect(review!.start.slice(11, 16) >= "19:40").toBe(true);
  });
});

describe("pursuit nature — quota-matched placement", () => {
  const base = () => buildBaseSchedule(profile);
  const place = (pursuits: Pursuit[], date = DATE) =>
    expandSchedule(base(), profile, date, undefined, [], { pursuits });

  it("an obligation pursuit with a near deadline takes a daytime WORK block", () => {
    const cat = rdr2({
      id: "cat",
      title: "CAT",
      kind: "milestone",
      nature: ["obligation"],
      progress: { unit: "sessions", current: 4 },
      targetDate: "2026-07-15",
    });
    const plan = place([cat]);
    const block = plan.blocks.find((b) => b.uid === "pursuit-cat");
    expect(block).toBeDefined();
    expect(block!.kind).toBe("work"); // counts toward the obligated budget
    expect(block!.activityType).toBe("focus");
  });

  it("a you-time-starved day hands the slot to a near-finish leisure pursuit over a deadline", () => {
    const cat = rdr2({
      id: "cat",
      title: "CAT",
      kind: "milestone",
      nature: ["obligation"],
      progress: { unit: "sessions", current: 4 },
      targetDate: "2026-07-15",
    });
    const nearDone = rdr2({ id: "solo" }); // 40/50 h → d = 0.2, personal+leisure
    const both = [cat, nearDone];

    // Logged you-time of 0 → you-time reads `under` (reality over allotment), so
    // the near-finish leisure pursuit takes the single slot from the deadline.
    const starved = expandSchedule(base(), profile, DATE, undefined, [], {
      pursuits: both,
      actuals: { date: DATE, youTimeMin: 0 },
    });
    expect(starved.blocks.find((b) => b.uid?.startsWith("pursuit-"))?.uid).toBe(
      "pursuit-solo",
    );

    // Logged plenty of you-time → not starved, the deadline keeps the slot.
    const fine = expandSchedule(base(), profile, DATE, undefined, [], {
      pursuits: both,
      actuals: { date: DATE, youTimeMin: 400 },
    });
    expect(fine.blocks.find((b) => b.uid?.startsWith("pursuit-"))?.uid).toBe(
      "pursuit-cat",
    );
  });

  it("a social pursuit lands as connection time and outranks a personal one when social runs under", () => {
    const social = rdr2({
      id: "campaign",
      title: "The Sunday campaign",
      kind: "milestone",
      nature: ["social", "leisure"],
      progress: { unit: "sessions", current: 8, total: 10 },
    });
    const personal = rdr2({ id: "solo" }); // 40/50 h, d = 0.2 — closer to done
    const plan = place([social, personal]);
    const block = plan.blocks.find((b) => b.uid?.startsWith("pursuit-"));
    expect(block).toBeDefined();
    // Social budget runs far under target on a plain workday → the social
    // pursuit wins the slot even though the personal one is nearer its end.
    expect(block!.uid).toBe("pursuit-campaign");
    expect(block!.kind).toBe("connection");
  });

  it("a day already carrying the standing practice block is left alone", () => {
    const cat = rdr2({
      id: "cat",
      title: "CAT",
      kind: "milestone",
      nature: ["obligation"],
      progress: { unit: "sessions", current: 4 },
      targetDate: "2026-07-15",
    });
    const withStudy = [
      ...base(),
      {
        uid: "pursuit-study-cat",
        title: "CAT practice",
        kind: "work" as const,
        activityType: "focus" as const,
        rrule: "FREQ=DAILY",
        startLocal: "09:00",
        durationMin: 90,
        energyRequirement: 0.6,
        value: 0.7,
        recommendation: "",
      },
    ];
    const plan = expandSchedule(withStudy, profile, DATE, undefined, [], {
      pursuits: [cat],
    });
    expect(plan.blocks.some((b) => b.uid === "pursuit-cat")).toBe(false);
  });

  it("an obligation pursuit past the deadline horizon stays off the day", () => {
    const someday = rdr2({
      id: "gre",
      title: "GRE",
      kind: "milestone",
      nature: ["obligation"],
      progress: { unit: "sessions", current: 0 },
      targetDate: "2027-06-01", // ~a year out — no urgency yet
    });
    const plan = place([someday]);
    expect(plan.blocks.some((b) => b.uid === "pursuit-gre")).toBe(false);
  });
});

describe("nature tag sets — combinable, across the system", () => {
  it("legacy single-string nature still parses (→ one-tag array)", () => {
    const parsed = PursuitSchema.parse({
      ...rdr2(),
      nature: "obligation",
    });
    expect(parsed.nature).toEqual(["obligation"]);
  });

  it("kindForNatures: obligation pins the budget even when social (funeral)", () => {
    expect(kindForNatures(["social", "obligation"])).toBe("work");
    expect(kindForNatures(["social", "leisure"])).toBe("connection");
    expect(kindForNatures(["personal", "leisure"])).toBe("personal");
    expect(kindForNatures(["leisure"], "personal")).toBe("personal");
  });

  it("a social+obligation commitment counts toward BOTH obligated and connection", () => {
    const funeralProfile: OnboardingProfile = {
      ...profile,
      commitments: [
        {
          id: "c-service",
          type: "other",
          label: "Community service",
          days: ["MO"],
          start: "10:00",
          end: "12:00",
          commuteMin: 0,
          natures: ["obligation", "social"],
        },
      ],
    };
    const plan = expandSchedule(
      buildBaseSchedule(funeralProfile),
      funeralProfile,
      DATE,
      undefined,
      [],
      {},
    );
    const svc = plan.blocks.find((b) => b.uid.startsWith("commit-community"));
    expect(svc?.kind).toBe("work"); // owed time, under the ceiling
    expect(svc?.natures).toContain("social");
    // …and the balance lens counts it as connection too.
    expect(plan.balance!.connectionMin ?? 0).toBeGreaterThanOrEqual(120);
  });

  it("the leisure lens sums leisure-character minutes across budgets", () => {
    const meetupProfile: OnboardingProfile = {
      ...profile,
      commitments: [
        {
          ...workCommitment,
          id: "c-meetup",
          label: "Team meetup",
          days: ["MO"],
          start: "18:00",
          end: "20:00",
          natures: ["obligation", "social", "leisure"],
        },
      ],
    };
    const plan = expandSchedule(
      buildBaseSchedule(meetupProfile),
      meetupProfile,
      DATE,
      undefined,
      [],
      {},
    );
    expect(plan.quota?.leisure).toBeDefined();
    // The 2h leisure work meetup counts into the lens.
    expect(plan.quota!.leisure!.plannedMin).toBeGreaterThanOrEqual(120);
  });

  it("practice is measured PER STREAM, never the workday, never aggregated", () => {
    // A full work Monday with no practice: no streams — the workday's
    // thinking lives in obligations (Ericsson's envelope is per skill,
    // about deliberate practice, never a cap on thinking).
    const plainDay = expandSchedule(
      buildBaseSchedule(profile),
      profile,
      DATE,
      undefined,
      [],
      {},
    );
    expect(plainDay.balance!.practice ?? []).toEqual([]);

    // Two practices on one day stay two independent streams — 3h piano +
    // 2h drawing is two healthy envelopes, not a five-hour breach.
    const practicing: OnboardingProfile = {
      ...profile,
      commitments: [], // a free day with room for both
      goals: [
        {
          label: "piano drills",
          category: "practice",
          cadencePerWeek: 7,
          durationMin: 180,
          preferredWindow: "morning",
          commuteMin: 0,
        },
        {
          label: "figure drawing",
          category: "practice",
          cadencePerWeek: 7,
          durationMin: 120,
          preferredWindow: "afternoon",
          commuteMin: 0,
        },
      ],
    };
    const day = expandSchedule(
      buildBaseSchedule(practicing),
      practicing,
      DATE,
      undefined,
      [],
      {},
    );
    const streams = day.balance!.practice ?? [];
    const piano = streams.find((s) => s.label === "piano drills");
    const drawing = streams.find((s) => s.label === "figure drawing");
    expect(piano?.minutes).toBe(180);
    expect(drawing?.minutes).toBe(120);
    // Each within its own envelope; no aggregate band exists anymore.
    expect(streams.length).toBe(2);
  });

  it("a pro gamer's non-leisure gaming hobby becomes focus, not leisure", () => {
    const pro: OnboardingProfile = {
      ...profile,
      goals: [
        {
          label: "ranked grind",
          category: "play",
          cadencePerWeek: 5,
          durationMin: 60,
          preferredWindow: "evening",
          commuteMin: 0,
          natures: ["personal"], // explicitly NOT leisure — their job-shaped play
        },
      ],
    };
    const base = buildBaseSchedule(pro);
    const block = base.find((b) => b.uid === "goal-ranked-grind");
    expect(block?.activityType).toBe("focus");
    expect(block?.natures).toEqual(["personal"]);
  });
});

describe("sortPursuits — the canonical shelf order", () => {
  it("ranks active before shelved before done", () => {
    const sorted = sortPursuits([
      rdr2({ id: "d", status: "done", completedAt: "2026-06-01T10:00:00Z" }),
      rdr2({ id: "s", status: "shelved" }),
      rdr2({ id: "a" }),
    ]);
    expect(sorted.map((p) => p.id)).toEqual(["a", "s", "d"]);
  });

  it("user drag order wins within a status; unordered cards sink", () => {
    const sorted = sortPursuits([
      rdr2({ id: "later", sortOrder: 2 }),
      rdr2({ id: "unset", targetDate: "2026-01-01" }),
      rdr2({ id: "first", sortOrder: 0 }),
    ]);
    // An urgent target date never outranks an explicit position.
    expect(sorted.map((p) => p.id)).toEqual(["first", "later", "unset"]);
  });

  it("target date breaks ties among unordered cards", () => {
    const sorted = sortPursuits([
      rdr2({ id: "someday" }),
      rdr2({ id: "soon", targetDate: "2026-07-01" }),
    ]);
    expect(sorted.map((p) => p.id)).toEqual(["soon", "someday"]);
  });

  it("finished pursuits read newest-first and input is untouched", () => {
    const input = [
      rdr2({ id: "old", status: "done", completedAt: "2026-05-01T10:00:00Z" }),
      rdr2({ id: "new", status: "done", completedAt: "2026-06-01T10:00:00Z" }),
    ];
    const sorted = sortPursuits(input);
    expect(sorted.map((p) => p.id)).toEqual(["new", "old"]);
    expect(input.map((p) => p.id)).toEqual(["old", "new"]);
  });
});

describe("quota tuning sanity", () => {
  it("encodes the Sharif band (2–5h, 3.5h midpoint)", () => {
    expect(QUOTA_TUNING.youTimeFloorMin).toBe(120);
    expect(QUOTA_TUNING.youTimeCeilMin).toBe(300);
    expect(QUOTA_TUNING.youTimeDefaultMin).toBe(210);
  });
});

describe("quotaReportFor — logged actuals (reality over allotment)", () => {
  // A loaded day with no connection block: plan-only, you-time is thin and
  // social is absent, so both read as `under`.
  const loadedBalance: DayBalance = {
    sleepMin: 480,
    obligatedMin: 600,
    personalMin: 30,
    freeMin: 0,
    connectionMin: 0,
  };

  it("plan-only: thin you-time and no connection read as under", () => {
    const q = quotaReportFor(profile, loadedBalance, []);
    expect(q.youTime.state).toBe("under");
    expect(q.social.state).toBe("under");
  });

  it("a logged cycle overrides the plan for unmet-need detection", () => {
    const q = quotaReportFor(profile, loadedBalance, [], {
      date: DATE,
      youTimeMin: 250,
      socialMin: 120,
    });
    expect(q.youTime.plannedMin).toBe(250);
    expect(q.youTime.state).toBe("ok");
    expect(q.social.plannedMin).toBe(120);
    expect(q.social.state).toBe("ok");
  });

  it("each actual is independent — logging social alone leaves you-time on the plan", () => {
    const q = quotaReportFor(profile, loadedBalance, [], {
      date: DATE,
      socialMin: 120,
    });
    expect(q.social.plannedMin).toBe(120);
    expect(q.social.state).toBe("ok");
    expect(q.youTime.state).toBe("under"); // still plan-derived
  });
});
